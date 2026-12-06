// preset/config.js — the preset's user configuration, resolved through engine/.
//
// Channels, in descending priority:
//   1. $OH_MY_DSH_SLIM_CONFIG                        (explicit file, tests/CI)
//   2. named profile                                 (omdsProfiles.read)
//   3. profile snapshot                              (profile.json)
//   4. native settings                               (configEditor ns)
//   5. $DSH_HOME/oh-my-opencode-slim.json[c] (legacy DSH filename follows)
//   6. workspace .opencode/oh-my-opencode-slim.json[c]
//   7. package-bundled config/bundled.jsonc
// OpenCode's live config directory is never consulted.
//
// The preset document keeps the 0.1.x shape (`presets.<name>` holds flat role
// objects) because the settings card and the profile registry write it. This
// module is the adapter: it folds the bundled defaults and the winning user
// document into the engine's `{presets: {<name>: {agents}}}` shape, runs
// engine/index.js, and compiles the result into Cordis rows. `loadConfig()`
// returns both the compiled rows and a role map in the vocabulary the other
// preset rows already consume, so mounting stays declarative.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readHostConfig } from '../lib/config-settings.js';
import {
  compilePatch, customAgentIds, resolveConfig as resolveEngineConfig, resolvePromptPaths, roleToolName,
  validateConfig as validateEngineConfig, parseJsonc,
} from '../engine/index.js';
import { PERSONAS } from './personas.js';
import {
  COUNCIL_ROLE_ID, COUNCILLOR_ROLE_IDS, MIN_COUNCIL_SEATS, ROLE_IDS, ROSTER, UPSTREAM_ROLE_IDS,
  isCouncilRoleId,
} from './role-ids.js';

export { COUNCIL_ROLE_ID, COUNCILLOR_ROLE_IDS, MIN_COUNCIL_SEATS, ROLE_IDS, ROSTER, UPSTREAM_ROLE_IDS, isCouncilRoleId };

const ROOT = dirname(fileURLToPath(import.meta.url));
const USER_CONFIG_NAME = 'oh-my-dsh-slim.json';
const PROFILE_SNAPSHOT_NAME = 'profile.json';

/** The documentation namespace name, kept for 0.1.x compatibility. */
export const SETTINGS_NS = 'dsh-omo-slim';

/**
 * The preset's FACTORY effort vocabulary: what defaults.json ships and what the
 * documentation uses. Deliberately not a validation gate — effort ids are
 * adapter-owned, so gating on a fixed list is what rejected a valid `xhigh`
 * in the 0.1.x line. Writers check shape; whether a model accepts a level is
 * checked at runtime against that model's declared efforts.
 */
export const EFFORT_LEVELS = ['none', 'off', 'low', 'medium', 'high', 'max'];
/** Shape rule for an effort token: a short identifier, not a vocabulary claim. */
export const EFFORT_TOKEN_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
export function isEffortToken(value) {
  return typeof value === 'string' && EFFORT_TOKEN_PATTERN.test(value);
}

// Per-role runtime knobs that are not part of the shipped preset document.
// `temperature` is a role trait (the personas assume it). `maxTokens` is
// deliberately absent: an output cap is a property of the model, not of the
// role, and a role-specific default silently broke whenever the session or a
// pinned model had a smaller limit.
const RUNTIME_DEFAULTS = {
  orchestrator: { temperature: 0.1 },
  oracle: { temperature: 0.1 },
  designer: { temperature: 0.7 },
  fixer: { temperature: 0.2 },
  explorer: { temperature: 0.1 },
  observer: { temperature: 0.1 },
  councillor: { temperature: 0.1 },
  'councillor-alpha': { temperature: 0.1 },
  'councillor-beta': { temperature: 0.1 },
  'councillor-gamma': { temperature: 0.1 },
  'councillor-delta': { temperature: 0.1 },
  council: { temperature: 0.1 },
};

/** MCP server name pattern accepted by role-mcp.js. */
const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

const profileContexts = new WeakMap();
export function bindProfileContext(ctx, profileId) {
  if (profileId !== undefined) profileContexts.set(ctx, profileId);
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error('dsh-omo-slim: invalid JSON configuration at ' + path + ': ' + error.message);
  }
}

let cachedDefaults;
function readDefaults() {
  // The DSH defaults remain the base. The bundled OMO Slim document is the
  // lowest-priority user layer, not a replacement for DSH-native defaults.
  cachedDefaults ??= readJson(join(ROOT, 'defaults.json'));
  return cachedDefaults;
}

function userConfigPath() {
  if (process.env.OH_MY_DSH_SLIM_CONFIG) return process.env.OH_MY_DSH_SLIM_CONFIG;
  if (process.env.DSH_HOME) return join(process.env.DSH_HOME, USER_CONFIG_NAME);
  return undefined;
}

/** The package root; `ROOT` is `preset/`, bundled assets sit beside it. */
const PACKAGE_ROOT = dirname(ROOT);
/** Bundled user document, shipped with the package (never a live OpenCode file). */
export const BUNDLED_CONFIG_PATH = join(PACKAGE_ROOT, 'config', 'bundled.jsonc');
/** Bundled prompt directory, the last prompt-file candidate. */
export const BUNDLED_PROMPT_DIR = join(PACKAGE_ROOT, 'prompts');

/** Read a JSONC document, with the path named in the failure. */
function readJsonc(path) {
  try {
    return parseJsonc(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error('dsh-omo-slim: invalid JSON configuration at ' + path + ': ' + error.message);
  }
}

const UPSTREAM_ROLE_KEYS = new Set([
  'model', 'provider', 'variant', 'effort', 'reasoningEffort', 'maxTokens',
  'temperature', 'mcps', 'tools', 'deny', 'enabled', 'personaAppend',
  'skills', 'description', 'permission',
]);

/** Translate one OpenCode route/model entry to the existing DSH compact shape. */
function translateUpstreamRole(input, warnings, path) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    warnings.push({ path, message: 'expected role object; skipping it' });
    return null;
  }
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (!UPSTREAM_ROLE_KEYS.has(key)) {
      warnings.push({ path: path + '.' + key, message: 'unknown role key "' + key + '" is ignored' });
      continue;
    }
    if (key !== 'model') out[key] = value;
  }
  const rawModel = input.model;
  const model = Array.isArray(rawModel) ? rawModel[0] : rawModel;
  if (typeof model === 'string') {
    const slash = model.indexOf('/');
    if (slash > 0) {
      out.provider = model.slice(0, slash);
      out.model = model.slice(slash + 1);
    } else {
      warnings.push({ path: path + '.model', message: 'model route must use provider/model; skipping route' });
    }
  } else if (model && typeof model === 'object' && typeof model.id === 'string') {
    const slash = model.id.indexOf('/');
    if (slash > 0) {
      out.provider = model.id.slice(0, slash);
      out.model = model.id.slice(slash + 1);
      if (typeof model.variant === 'string') out.variant = model.variant;
    } else {
      warnings.push({ path: path + '.model', message: 'model id must use provider/model; skipping route' });
    }
  } else if (rawModel !== undefined) {
    warnings.push({ path: path + '.model', message: 'unsupported model value; skipping route' });
  }
  if (typeof input.provider === 'string' && typeof input.model === 'string') {
    out.provider = input.provider;
    out.model = input.model;
  }
  return out;
}

/** Read a JSONC candidate and translate the upstream OMO vocabulary. */
function readOpenCodeCandidate(path) {
  const warnings = [];
  const doc = translateOpenCodeDocument(readJsonc(path), warnings);
  return { doc, warnings };
}

export function translateOpenCodeDocument(document, warnings = []) {
  const source = document && typeof document === 'object' && !Array.isArray(document) ? document : {};
  // Preserve all source fields outside the role entries translated below.
  const translated = { ...source };
  const presets = {};
  for (const [presetName, preset] of Object.entries(source.presets ?? {})) {
    if (!preset || typeof preset !== 'object' || Array.isArray(preset)) {
      presets[presetName] = preset;
      continue;
    }
    const roles = {};
    for (const [roleId, entry] of Object.entries(preset)) {
      if (['extends', 'description', 'marketplace', 'agents'].includes(roleId)) continue;
      const role = translateUpstreamRole(entry, warnings, 'presets.' + presetName + '.' + roleId);
      if (role !== null) roles[roleId] = role;
    }
    presets[presetName] = roles;
  }
  if (Object.keys(presets).length > 0) translated.presets = presets;
  translated.roles = { ...(source.roles ?? {}) };
  // Agents and top-level controls are retained byte-for-byte; the current DSH
  // adapter can warn/skip unknown agents while preserving all inert fields.
  return translated;
}

/** The home directory an env object describes. */
function homeFrom(env, fallback = homedir()) {
  const home = env?.HOME;
  return typeof home === 'string' && home.length > 0 ? home : fallback;
}

/** `oh-my-opencode-slim.json[c]`, then the legacy `oh-my-dsh-slim.json`, in DSH_HOME. */
export function dshConfigCandidates(env = process.env, home = homeFrom(env)) {
  const dshHome = typeof env.DSH_HOME === 'string' && env.DSH_HOME.length > 0 ? env.DSH_HOME : join(home, '.dsh');
  return [
    join(dshHome, 'oh-my-opencode-slim.jsonc'),
    join(dshHome, 'oh-my-opencode-slim.json'),
    join(dshHome, USER_CONFIG_NAME),
  ];
}

/** Workspace-local config candidates under `.opencode/`. */
export function workspaceConfigCandidates(cwd = process.cwd()) {
  if (typeof cwd !== 'string' || cwd.length === 0) return [];
  return [
    join(cwd, '.opencode', 'oh-my-opencode-slim.jsonc'),
    join(cwd, '.opencode', 'oh-my-opencode-slim.json'),
  ];
}

/** Maximum size of a prompt file; larger files are ignored with a warning. */
export const PROMPT_FILE_MAX_BYTES = 64 * 1024;

/**
 * Where prompt files are looked up: the workspace-local directory first, then
 * the user-level one under DSH_HOME, then the package-bundled prompts/.
 * @param {string} [cwd]
 * @param {Record<string, string|undefined>} [env]
 * @returns {string[]}
 */
export function promptCandidateDirs(cwd = process.cwd(), env = process.env) {
  const dirs = [];
  const home = homeFrom(env);
  if (typeof cwd === 'string' && cwd.length > 0) dirs.push(join(cwd, '.opencode', 'oh-my-opencode-slim'));
  const dshHome = typeof env.DSH_HOME === 'string' && env.DSH_HOME.length > 0 ? env.DSH_HOME : join(home, '.dsh');
  dirs.push(join(dshHome, 'oh-my-opencode-slim'));
  dirs.push(BUNDLED_PROMPT_DIR);
  return dirs;
}

/**
 * Read one prompt file, or undefined when it is unreadable or too large. A
 * missing or broken prompt must never fail the configuration, so every failure
 * is a warning and the static persona stays in place.
 * @param {string} path
 * @param {string} roleId
 * @param {'replace'|'append'} kind
 * @param {(roleId: string, kind: string, path: string, reason: string) => void} [onProblem]
 * @returns {string|undefined}
 */
function readPromptFile(path, roleId, kind, onProblem) {
  try {
    const bytes = readFileSync(path);
    if (bytes.length > PROMPT_FILE_MAX_BYTES) {
      onProblem?.(roleId, kind, path, 'exceeds ' + PROMPT_FILE_MAX_BYTES + ' bytes');
      return undefined;
    }
    const text = bytes.toString('utf8').trim();
    if (text.length === 0) {
      onProblem?.(roleId, kind, path, 'is empty');
      return undefined;
    }
    return text;
  } catch (error) {
    onProblem?.(roleId, kind, path, error?.message ?? String(error));
    return undefined;
  }
}

/**
 * Compose the persona for every effective agent from prompt files, falling back
 * to the static personas. A `replace` file wins over the static body; an
 * `append` file is added after it.
 * @param {Record<string, Record<string, unknown>>} effectiveAgents
 * @param {string} presetName
 * @param {string[]} candidateDirs
 * @param {(warning: {path: string, message: string}) => void} [warn]
 * @returns {{personas: Record<string, string>, loaded: string[]}}
 */
export function promptPersonas(effectiveAgents, presetName, candidateDirs, warn) {
  const personas = { ...PERSONAS };
  const loaded = [];
  const onProblem = (roleId, kind, path, reason) => {
    warn?.({ path: 'prompts.' + roleId + '.' + kind, message: 'prompt file ' + path + ' ' + reason + '; using the built-in persona' });
  };
  for (const agentId of Object.keys(effectiveAgents ?? {})) {
    const paths = resolvePromptPaths(agentId, presetName, candidateDirs);
    const replace = paths.replace === null ? undefined : readPromptFile(paths.replace, agentId, 'replace', onProblem);
    const append = paths.append === null ? undefined : readPromptFile(paths.append, agentId, 'append', onProblem);
    // A council seat has no persona of its own: compile.js builds it from the
    // shared `councillor` body, so an append-only seat file must extend that
    // body rather than replace it with the appended text alone.
    const baseId = agentId.startsWith('councillor-') ? 'councillor' : agentId;
    const parts = [replace ?? PERSONAS[baseId], append]
      .filter((part) => typeof part === 'string' && part.length > 0);
    if (parts.length === 0) continue;
    personas[agentId] = parts.join('\n\n');
    if (replace !== undefined || append !== undefined) loaded.push(agentId);
  }
  return { personas, loaded };
}

function profileSnapshotPath() {
  const directory = process.env.OH_MY_DSH_SLIM_PROFILE_DIR;
  return join(directory && directory.trim() !== '' ? directory : ROOT, PROFILE_SNAPSHOT_NAME);
}

function readProfileSnapshot() {
  const path = profileSnapshotPath();
  if (!existsSync(path)) return undefined;
  return readJson(path);
}

/**
 * The winning user document and where it came from. `doc` is `{}` when only
 * the bundled defaults apply.
 * @returns {{doc: Record<string, unknown>, source: string, profileId?: string}}
 */
function collectDocument(ctx) {
  const envPath = process.env.OH_MY_DSH_SLIM_CONFIG;
  if (envPath !== undefined) {
    return { doc: existsSync(envPath) ? readJson(envPath) : {}, source: envPath };
  }
  const namedId = ctx && profileContexts.get(ctx);
  if (namedId !== undefined) {
    const named = typeof ctx?.get === 'function' ? ctx.get('omdsProfiles')?.read(namedId) : undefined;
    if (named === undefined) throw new Error('dsh-omo-slim: named profile unavailable: ' + namedId);
    return { doc: named, source: 'named profile: ' + namedId, profileId: namedId };
  }
  const snapshot = readProfileSnapshot();
  if (snapshot !== undefined) return { doc: snapshot, source: 'profile snapshot: ' + profileSnapshotPath() };
  const native = readHostConfig(ctx);
  if (native !== undefined) return { doc: native, source: 'DSH plugin settings: ' + SETTINGS_NS };
  const path = userConfigPath();
  if (path !== undefined && existsSync(path)) return { doc: readJson(path), source: path };
  // Lowest-priority user config overrides: DSH_HOME, then workspace. The
  // package-bundled document is last. A live OpenCode config directory is
  // never read.
  for (const candidate of [...dshConfigCandidates(), ...workspaceConfigCandidates()]) {
    if (candidate === path) continue;
    if (!existsSync(candidate)) continue;
    // `oh-my-opencode-slim.*` files keep the upstream OMO vocabulary; the
    // legacy `oh-my-dsh-slim.json` is already DSH-shaped.
    if (/oh-my-opencode-slim\.jsonc?$/.test(candidate)) {
      const translated = readOpenCodeCandidate(candidate);
      return { doc: translated.doc, source: candidate, adapterWarnings: translated.warnings };
    }
    return { doc: readJson(candidate), source: candidate };
  }
  const warnings = [];
  const doc = translateOpenCodeDocument(readJsonc(BUNDLED_CONFIG_PATH), warnings);
  return { doc, source: BUNDLED_CONFIG_PATH, adapterWarnings: warnings };
}

/**
 * One role: the user's keys over the shipped ones. A user route replaces the
 * shipped route as a whole, variant included.
 */
function layerRole(base, overlay) {
  if (!isRecord(base) || !isRecord(overlay)) return overlay ?? base;
  const inherited = { ...base };
  if (overlay.provider !== undefined || overlay.model !== undefined) {
    delete inherited.provider;
    delete inherited.model;
    delete inherited.variant;
  }
  return { ...inherited, ...overlay };
}

/**
 * The shipped presets in the settings card's vocabulary, with the enabled state
 * the runtime gives an unconfigured role, so an untouched card writes nothing.
 */
export function bundledCardDefaults() {
  const bundled = translateOpenCodeDocument(readJsonc(BUNDLED_CONFIG_PATH));
  const mcpNames = new Set(Object.keys(readDefaults().mcpServers ?? {}));
  const presets = Object.fromEntries(Object.entries(bundled.presets ?? {}).map(([name, preset]) => [name,
    Object.fromEntries(['orchestrator', ...ROLE_IDS].map((roleId) => {
      for (const server of preset[roleId]?.mcps ?? []) mcpNames.add(server);
      const seat = COUNCILLOR_ROLE_IDS.includes(roleId);
      return [roleId, {
        enabled: !seat && !FORCE_DISABLED_ROLES.has(roleId),
        ...(seat || roleId === 'council' ? { mcps: [] } : {}),
        ...clone(preset[roleId]),
      }];
    }))]));
  return { presets, mcpNames: [...mcpNames] };
}

/**
 * The shipped orchestrator permissions (opencode-config `agents.orchestrator`):
 * no direct edits, shell or media generation; reading stays allowed.
 * `agents.orchestrator.permission` in a document replaces it.
 */
const ORCHESTRATOR_PERMISSION = {
  orchestrator: {
    edit: 'deny', shell: 'deny', image_generate_advanced: 'deny', video_generate: 'deny',
    ast_grep_replace: 'deny', read: 'allow', grep: 'allow', glob: 'allow',
  },
};

/** One upstream model value (string, {id, variant} or a list) as route entries. */
function modelEntries(value) {
  return (Array.isArray(value) ? value : [value]).map((item) => {
    const id = typeof item === 'string' ? item : item?.id;
    const slash = typeof id === 'string' ? id.indexOf('/') : -1;
    if (slash <= 0) return undefined;
    return {
      provider: id.slice(0, slash),
      model: id.slice(slash + 1),
      ...(typeof item?.variant === 'string' ? { variant: item.variant } : {}),
    };
  }).filter(Boolean);
}

/**
 * Upstream describes the council as named seats (`council.presets`) plus a
 * synthesizer under `agents.council`. DSH mounts fixed seat tools, so each
 * named seat takes one of them (by name when it is a seat id, else in order)
 * and the synthesizer takes the root agent route. Layered beneath `entries`.
 */
function councilRoleEntries(council, rootCouncil, entries, warnings) {
  const named = council?.presets?.[council?.default_preset ?? 'default'];
  const out = { ...entries };
  const seats = isRecord(named) ? Object.entries(named) : [];
  const taken = new Set(seats.map(([name]) => 'councillor-' + name).filter((id) => COUNCILLOR_ROLE_IDS.includes(id)));
  const free = COUNCILLOR_ROLE_IDS.filter((id) => !taken.has(id));
  for (const [name, seat] of seats) {
    const roleId = COUNCILLOR_ROLE_IDS.includes('councillor-' + name) ? 'councillor-' + name : free.shift();
    if (roleId === undefined) {
      warnings.push({ path: 'council.presets', message: 'council preset seat "' + name + '" exceeds the DSH seat roster; skipping it' });
      continue;
    }
    const route = translateUpstreamRole({ enabled: true, ...(isRecord(seat) && seat.model !== undefined ? { model: seat.model } : {}) }, warnings, 'council.presets.' + name);
    out[roleId] = layerRole(route, entries[roleId]);
  }
  if (rootCouncil?.model !== undefined) {
    const route = translateUpstreamRole({ model: rootCouncil.model }, warnings, 'agents.council');
    out.council = layerRole(route, entries.council);
  }
  return out;
}

/**
 * Model chains per role for fallback. A chain applies only while its head is
 * the role's effective route: a user who picked another model gets no chain.
 */
function roleChains(documents, presetName, roles, orchestrator, council) {
  const chains = {};
  const named = council?.presets?.[council?.default_preset ?? 'default'];
  const councilValues = Object.values(isRecord(named) ? named : {}).map((seat) => seat?.model);
  for (const [roleId, role] of Object.entries({ ...roles, orchestrator })) {
    const candidates = documents.flatMap((document) => [
      document?.presets?.[presetName]?.[roleId]?.model,
      document?.agents?.[roleId]?.model,
    ]);
    if (COUNCILLOR_ROLE_IDS.includes(roleId)) candidates.push(...councilValues);
    const match = candidates.filter(Array.isArray).map(modelEntries).find((chain) => chain.length > 0
      && chain[0].provider === role?.provider && chain[0].model === role?.model);
    if (match) chains[roleId] = match;
  }
  return chains;
}

/**
 * Layer the winning document over the bundled one. Named presets merge role by
 * role. The remaining bundled blocks (custom agents, council, disabled lists)
 * apply only while a bundled preset is selected, so other presets keep their
 * own behavior.
 */
function layerOverBundle(bundled, doc, presetName, warnings = []) {
  const bundledPresets = bundled.presets ?? {};
  const docPresets = doc.presets ?? {};
  const presets = {};
  for (const name of new Set([...Object.keys(bundledPresets), ...Object.keys(docPresets)])) {
    const base = bundledPresets[name];
    const overlay = docPresets[name];
    if (!isRecord(base) || !isRecord(overlay)) {
      presets[name] = overlay ?? base;
      continue;
    }
    presets[name] = Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(overlay)])]
      .map((roleId) => [roleId, layerRole(base[roleId], overlay[roleId])]));
  }
  const bundledActive = bundledPresets[presetName] !== undefined;
  if (!bundledActive) return { effectiveDocument: { ...doc, presets }, bundledActive };
  const { presets: _presets, preset: _preset, roles: _roles, $schema: _schema, ...shipped } = bundled;
  const authored = Object.fromEntries(Object.entries(doc).filter(([, value]) => value !== undefined));
  const agents = { ...(shipped.agents ?? {}), ...(authored.agents ?? {}) };
  const effectiveDocument = { ...shipped, ...authored, presets, ...(Object.keys(agents).length > 0 ? { agents } : {}) };
  const council = effectiveDocument.council;
  presets[presetName] = councilRoleEntries(council, agents.council, presets[presetName] ?? {}, warnings);
  if (isRecord(council)) {
    const { presets: _seats, default_preset: _default, ...rest } = council;
    effectiveDocument.council = rest;
  }
  return { effectiveDocument, bundledActive, council };
}

function selectPresetName(defaults, user) {
  const name = typeof user.preset === 'string' && user.preset.length > 0 ? user.preset : defaults.preset;
  if (typeof user.preset === 'string' && user.preset.length > 0
    && defaults.presets?.[name] === undefined && user.presets?.[name] === undefined) {
    throw new Error('dsh-omo-slim: unknown preset "' + name + '"');
  }
  return name;
}

/** Flat role map of the selected preset from one document. */
function presetRoles(doc, presetName, { fallbackToDefault = false } = {}) {
  const selected = doc.presets?.[presetName]
    ?? (fallbackToDefault ? doc.presets?.[doc.preset] : undefined);
  const flat = selected && typeof selected === 'object' && !Array.isArray(selected)
    ? Object.fromEntries(Object.entries(selected).filter(([key]) => !['agents', 'extends', 'marketplace', 'description'].includes(key)))
    : {};
  // Compact roles replace legacy preset entries wholesale, matching the
  // upstream adapter and the profile/settings writers.
  const layered = { ...flat, ...(doc.roles ?? {}) };
  if (layered.orchestrator === undefined && doc.orchestrator !== undefined) layered.orchestrator = doc.orchestrator;
  return layered;
}

function mergeEntry(base, override) {
  if (base === undefined) return clone(override) ?? {};
  if (override === undefined) return clone(base);
  return { ...clone(base), ...clone(override) };
}

/** Roles force-disabled in this preset version, mirroring upstream. */
const FORCE_DISABLED_ROLES = new Set(['observer']);

/** Half-route notices already reported (loadConfig runs per delegated request). */
const halfRouteWarnings = new Set();

function warnHalfRoute(roleId, hasProvider) {
  if (halfRouteWarnings.has(roleId)) return;
  halfRouteWarnings.add(roleId);
  process.stderr.write(
    'dsh-omo-slim: role "' + roleId + '" configures only ' + (hasProvider ? 'provider' : 'model') +
    '; a model route needs both halves — inheriting the session model instead' + String.fromCharCode(10),
  );
}

/**
 * Fold one role's layers the way upstream does: runtime knobs, then the shipped
 * default, then the selected user entry, then `advanced.roles`. `deny` unions
 * across every layer so a later layer can only add restrictions; `mcps` falls
 * back to the shipped list unless a layer names its own. A half route is dropped
 * (a route is provider AND model, or neither) and the role inherits the session
 * model. `observer` is force-disabled in this version.
 * @param {string} roleId
 * @param {Record<string, unknown>|undefined} base
 * @param {Record<string, unknown>|undefined} override
 * @param {Record<string, unknown>|undefined} advanced
 * @returns {Record<string, unknown>}
 */
function foldRole(roleId, base, override, advanced) {
  const deny = [...new Set([
    ...(base?.deny ?? []),
    ...(override?.deny ?? []),
    ...(advanced?.deny ?? []),
  ])];
  const merged = {
    ...clone(RUNTIME_DEFAULTS[roleId]),
    ...clone(base),
    ...(clone(override) ?? {}),
    ...(clone(advanced) ?? {}),
    ...(override?.mcps === undefined && advanced?.mcps === undefined && base?.mcps !== undefined ? { mcps: [...base.mcps] } : {}),
    ...(deny.length > 0 ? { deny } : {}),
  };
  // An empty tools list means the same as "not configured" (deny-only); an
  // allow list is exhaustive once present, so an accidental [] must not become
  // "allow nothing".
  if (Array.isArray(merged.tools) && merged.tools.length === 0) delete merged.tools;
  const structuredModel = Array.isArray(merged.model)
    || (merged.model !== null && typeof merged.model === 'object' && !Array.isArray(merged.model));
  if (structuredModel) {
    // An OpenCode document may express a route as a model list with variants.
    // The engine resolves it entry by entry, so it is passed through untouched;
    // a flat provider prefix would compete with the list.
    delete merged.provider;
  } else {
    const routeProvider = typeof merged.provider === 'string' && merged.provider !== '';
    const routeModel = typeof merged.model === 'string' && merged.model !== '';
    if (routeProvider !== routeModel) warnHalfRoute(roleId, routeProvider);
    if (!routeProvider || !routeModel) {
      delete merged.provider;
      delete merged.model;
    }
  }
  if (merged.enabled === undefined) merged.enabled = true;
  if (FORCE_DISABLED_ROLES.has(roleId)) {
    if (merged.enabled === true) {
      process.stderr.write(
        'dsh-omo-slim: role "' + roleId + '" is force-disabled in this preset version (message attachments cannot be forwarded to subagents yet); ignoring enabled:true' + String.fromCharCode(10),
      );
    }
    merged.enabled = false;
  }
  return merged;
}

/**
 * Fold the bundled defaults and the winning document into the engine's shape.
 * Arrays replace whole, like the engine's own merge.
 */
function toEngineConfig(defaults, user, warnings = []) {
  const presetName = selectPresetName(defaults, user);
  // A named preset that neither the bundle nor the document defines is a typo,
  // not a request to fall back: upstream rejects it and the settings card
  // surfaces the same error, so the adapter does too.
  if (typeof user.preset === 'string' && user.preset.length > 0
    && defaults.presets?.[user.preset] === undefined && user.presets?.[user.preset] === undefined) {
    throw new Error('dsh-omo-slim: unknown preset "' + user.preset + '"');
  }
  const defaultRoles = presetRoles(defaults, presetName, { fallbackToDefault: true });
  const userRoles = presetRoles(user, presetName);
  const advancedRoles = user.advanced?.roles ?? {};
  const userAgents = user.agents && typeof user.agents === 'object' && !Array.isArray(user.agents)
    ? user.agents
    : {};
  const userCustomAgentIds = customAgentIds(userAgents);
  const knownAgentIds = new Set([...ROSTER, ...COUNCILLOR_ROLE_IDS, ...userCustomAgentIds]);
  for (const roleId of Object.keys(userAgents).filter((id) => !knownAgentIds.has(id))) {
    warnings.push({
      path: 'agents.' + roleId,
      message: 'agent "' + roleId + '" has no definition and is not available in the DSH roster; skipping it',
    });
  }
  const ignoredPresetRoleIds = Object.keys(userRoles).filter((roleId) => !knownAgentIds.has(roleId));
  for (const roleId of ignoredPresetRoleIds) {
    warnings.push({
      path: 'presets.' + presetName + '.' + roleId,
      message: 'role "' + roleId + '" has no agent definition and is not available in the DSH roster; skipping it',
    });
  }
  const rawUserCouncilPresets = user.council?.presets;
  const userCouncilPresets = rawUserCouncilPresets && typeof rawUserCouncilPresets === 'object' && !Array.isArray(rawUserCouncilPresets)
    ? rawUserCouncilPresets
    : {};
  const knownSeatNames = new Set(COUNCILLOR_ROLE_IDS.map((roleId) => roleId.replace(/^councillor-/, '')));
  const knownCouncilPresetIds = [];
  const unknownCouncilPresetIds = new Set();
  for (const preset of Object.values(userCouncilPresets)) {
    if (!preset || typeof preset !== 'object' || Array.isArray(preset)) continue;
    for (const seatName of Object.keys(preset)) {
      if (knownSeatNames.has(seatName)) knownCouncilPresetIds.push(seatName);
      else unknownCouncilPresetIds.add(seatName);
    }
  }
  for (const seatName of unknownCouncilPresetIds) {
    warnings.push({
      path: 'council.presets',
      message: 'council preset seat "' + seatName + '" is not available in the DSH roster; skipping it',
    });
  }
  // Seat selection and the synthesizer are derived: a bundled `enabled: false`
  // is a display default, not a user decision, so it must not beat
  // council.seats / seat overrides. Only an explicit user entry keeps it.
  const derivedRoles = new Set(COUNCILLOR_ROLE_IDS);

  const mcpServers = { ...(defaults.mcpServers ?? {}), ...(user.mcpServers ?? {}) };
  for (const [name, server] of Object.entries(mcpServers)) validateServer(name, server);

  /** @type {Record<string, Record<string, unknown>>} */
  const agents = {};
  /** @type {Record<string, Record<string, unknown>>} */
  const rawAgents = {};
  for (const roleId of ROSTER) {
    const entry = foldRole(roleId, defaultRoles[roleId], userRoles[roleId], advancedRoles[roleId]);
    if (roleId === 'orchestrator' && entry.mcps === undefined) entry.mcps = [];
    validateRole(roleId, entry);
    if (derivedRoles.has(roleId) && userRoles[roleId]?.enabled === undefined) delete entry.enabled;
    if (Object.keys(entry).length === 0) continue;
    rawAgents[roleId] = entry;
    agents[roleId] = toAgent(entry);
  }
  // A single councillor entry is the upstream shape; seats inherit it unless
  // the document configures a seat directly.
  const councillor = rawAgents.councillor;
  for (const seatRoleId of COUNCILLOR_ROLE_IDS) {
    const seatEntry = userRoles[seatRoleId] ?? defaultRoles[seatRoleId];
    const advancedSeat = advancedRoles[seatRoleId];
    const entry = foldRole(seatRoleId, councillor ?? RUNTIME_DEFAULTS[seatRoleId], seatEntry, advancedSeat);
    entry.mcps ??= [];
    validateRole(seatRoleId, entry);
    if (userRoles[seatRoleId]?.enabled === undefined && seatEntry?.enabled === undefined) delete entry.enabled;
    agents[seatRoleId] = toAgent(entry);
  }

  // Config-defined agents are role definitions, not edits to the fixed roster.
  // The selected preset supplies model/skills/MCP fields; the root agent owns
  // prompt, description, permissions and other agent-level traits.
  for (const roleId of userCustomAgentIds) {
    const root = userAgents[roleId];
    const presetEntry = userRoles[roleId];
    const advanced = advancedRoles[roleId];
    const entry = foldRole(roleId, root, presetEntry, advanced);
    validateRole(roleId, entry);
    rawAgents[roleId] = entry;
    agents[roleId] = toAgent(entry);
  }

  /** @type {Record<string, unknown>} */
  const council = {};
  const userCouncil = user.council ?? defaults.council ?? {};
  const seatInputs = COUNCILLOR_ROLE_IDS
    .filter((roleId) => userRoles[roleId]?.enabled === true)
    .map((roleId) => {
      // The engine takes a seat's route from its `council.seats` entry.
      const { provider, model, variant } = userRoles[roleId];
      return {
        id: roleId.replace(/^councillor-/, ''),
        ...(typeof provider === 'string' && typeof model === 'string' ? { provider, model } : {}),
        ...(typeof variant === 'string' ? { variant } : {}),
      };
    });
  if (Array.isArray(userCouncil.seats)) {
    council.seats = clone(userCouncil.seats);
  } else if (seatInputs.length > 0) {
    council.seats = seatInputs;
  } else if (knownCouncilPresetIds.length > 0) {
    council.seats = [...new Set(knownCouncilPresetIds)]
      .slice(0, COUNCILLOR_ROLE_IDS.length)
      .map((id) => ({ id }));
  }

  const disabledAgents = Array.isArray(user.disabled_agents)
    ? user.disabled_agents.filter((entry) => typeof entry === 'string')
    : [];
  const topLevelOverrides = {};
  // Only fields the DSH compiler consumes are folded in. The remaining
  // top-level keys stay in the user layer: forwarding them would suggest a
  // runtime effect the compiler does not implement.
  for (const key of ['disabled_mcps', 'disabled_tools', 'disabled_skills']) {
    if (user[key] !== undefined) topLevelOverrides[key] = clone(user[key]);
  }

  return {
    ...topLevelOverrides,
    preset: presetName,
    presets: { [presetName]: { agents } },
    mcpServers: clone(mcpServers),
    ...(Array.isArray(user.disabled_hooks) ? { disabled_hooks: [...user.disabled_hooks] } : {}),
    ...(Object.keys(council).length > 0 ? { council } : {}),
    ...(disabledAgents.length > 0 ? { disabled_agents: disabledAgents } : {}),
  };
}

/** Convert one flat role entry into the engine's agent vocabulary. */
function toAgent(entry) {
  const agent = { ...entry };
  if (typeof agent.provider === 'string' && typeof agent.model === 'string') {
    agent.model = `${agent.provider}/${agent.model}`;
  }
  delete agent.provider;
  return agent;
}

/** Engine validation reused by the settings form. */
function assertValidConfig(config) {
  const validation = validateEngineConfig(config);
  if (!validation.valid) {
    const detail = validation.errors.map((issue) => `${issue.path || '<root>'}: ${issue.message}`).join('; ');
    throw new Error('dsh-omo-slim: invalid configuration: ' + detail);
  }
  return validation;
}

function validateRole(roleId, role) {
  if (!role || typeof role !== 'object' || Array.isArray(role)) {
    throw new Error('dsh-omo-slim: role "' + roleId + '" must be an object');
  }
  if (isCouncilRoleId(roleId) && Array.isArray(role.mcps) && role.mcps.length > 0) {
    throw new Error('dsh-omo-slim: ' + roleId + '.mcps is not supported: council roles cannot mount MCP tools');
  }
  if (role.personaAppend !== undefined && typeof role.personaAppend !== 'string') {
    throw new Error('dsh-omo-slim: ' + roleId + '.personaAppend must be a string');
  }
  if (typeof role.personaAppend === 'string') {
    if (role.personaAppend.length > 8000) {
      throw new Error('dsh-omo-slim: ' + roleId + '.personaAppend must be at most 8000 characters');
    }
    if (role.personaAppend.includes('{{')) {
      throw new Error('dsh-omo-slim: ' + roleId + '.personaAppend must not contain {{...}}: role persona text is rendered literally');
    }
  }
  if (role.mcps !== undefined && !Array.isArray(role.mcps)) {
    throw new Error('dsh-omo-slim: ' + roleId + '.mcps must be an array');
  }
  // `mcpServers` describes connection shapes, not which servers the host has:
  // a profile may declare them as its own dsh-mcp-client rows. Names are kept.
  if (Array.isArray(role.mcps)) {
    role.mcps = role.mcps.filter((name) => typeof name === 'string');
  }
}

function validateServer(name, server) {
  if (!SERVER_NAME_PATTERN.test(name)) throw new Error('dsh-omo-slim: invalid MCP server name "' + name + '"');
  if (!server || typeof server !== 'object' || !['stdio', 'streamable-http'].includes(server.transport)) {
    throw new Error('dsh-omo-slim: MCP server "' + name + '" must declare transport stdio or streamable-http');
  }
  if (server.transport === 'streamable-http' && typeof server.url !== 'string') {
    throw new Error('dsh-omo-slim: MCP server "' + name + '" requires a string url');
  }
  if (server.transport === 'stdio' && (typeof server.command !== 'string' || !Array.isArray(server.args ?? []))) {
    throw new Error('dsh-omo-slim: stdio MCP server "' + name + '" requires command and args');
  }
}

/** Run the engine pipeline and compile rows for one engine document. */
function compileDocument(engineConfig, options = {}, adapterWarnings = []) {
  const resolved = resolveEngineConfig(engineConfig);
  if (!resolved.valid) {
    const detail = resolved.errors.map((issue) => `${issue.path || '<root>'}: ${issue.message}`).join('; ');
    throw new Error('dsh-omo-slim: invalid configuration: ' + detail);
  }
  const activeSeatIds = COUNCILLOR_ROLE_IDS
    .filter((roleId) => resolved.effectiveAgents[roleId]?.enabled === true)
    .map((roleId) => roleId.replace(/^councillor-/, ''));
  const compileConfig = activeSeatIds.length >= MIN_COUNCIL_SEATS
    ? {
      ...resolved.resolvedConfig,
      council: {
        seats: activeSeatIds.map((id) => resolved.resolvedConfig.council?.seats?.find((seat) => seat?.id === id) ?? { id }),
      },
    }
    : resolved.resolvedConfig;
  const promptWarnings = [];
  const { personas } = promptPersonas(
    resolved.effectiveAgents,
    engineConfig.preset,
    options.promptDirs ?? promptCandidateDirs(),
    (warning) => promptWarnings.push(warning),
  );
  const rows = compilePatch(compileConfig, {
    effectiveAgents: {
      ...resolved.effectiveAgents,
      ...(activeSeatIds.length >= MIN_COUNCIL_SEATS ? {
        council: { ...(resolved.effectiveAgents.council ?? {}), enabled: true },
      } : {}),
    },
    personas,
    presetId: 'my-dsh-normal',
    presetName: 'OMO Slim',
    rolePluginName: options.rolePluginName,
    modelMaxTokens: options.modelMaxTokens,
  });
  return {
    config: resolved.resolvedConfig,
    effectiveAgents: resolved.effectiveAgents,
    warnings: [...adapterWarnings, ...resolved.warnings, ...promptWarnings, ...rows.warnings],
    rows: [...rows],
    definition: rows.definition,
    personas: rows.personas,
  };
}

/** The role map in the vocabulary the other preset rows consume. */
function rolesFromRows(rows, rawAgents = {}) {
  /** @type {Record<string, Record<string, unknown>>} */
  const roles = {};
  /** @type {Record<string, Record<string, unknown>>} */
  const seats = {};
  for (const row of rows) {
    const cfg = row.config ?? {};
    const [provider, ...modelParts] = typeof cfg.model === 'string' ? cfg.model.split('/') : [];
    const model = modelParts.join('/');
    const raw = rawAgents[row.id] ?? {};
    const role = {
      enabled: row.disabled !== true,
      ...(typeof raw.personaAppend === 'string' ? { personaAppend: raw.personaAppend } : {}),
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      ...(typeof cfg.variant === 'string' ? { variant: cfg.variant } : {}),
      ...(typeof cfg.reasoningEffort === 'string' ? { effort: cfg.reasoningEffort } : {}),
      ...(typeof cfg.temperature === 'number' ? { temperature: cfg.temperature } : {}),
      ...(typeof cfg.maxTokens === 'number' ? { maxTokens: cfg.maxTokens } : {}),
      ...(Array.isArray(cfg.tools) ? { tools: [...cfg.tools] } : {}),
      ...(Array.isArray(cfg.deny) ? { deny: [...cfg.deny] } : {}),
      ...(Array.isArray(cfg.mcps) ? { mcps: [...cfg.mcps] } : Array.isArray(raw.mcps) ? { mcps: [...raw.mcps] } : {}),
      ...(Array.isArray(cfg.skills) ? { skills: [...cfg.skills] } : {}),
    };
    Object.defineProperties(role, {
      persona: { value: typeof cfg.persona === 'string' ? cfg.persona : null, enumerable: false },
      definition: { value: cfg.definition, enumerable: false },
    });
    roles[row.id] = role;
    if (COUNCILLOR_ROLE_IDS.includes(row.id)) seats[row.id] = role;
  }
  // The engine compiles the `councillor` family into one row per seat. The
  // adapter keeps those concrete keys (the seat tools and the council section
  // read them) and adds the single roster-level `councillor` entry the eight
  // roles are described by, with the seats it stands for.
  const activeSeat = COUNCILLOR_ROLE_IDS.find((roleId) => seats[roleId] !== undefined);
  if (activeSeat !== undefined) {
    roles.councillor = {
      ...seats[activeSeat],
      enabled: COUNCILLOR_ROLE_IDS.some((roleId) => seats[roleId]?.enabled === true),
      seats: { ...seats },
    };
  }
  if (!roles.council) {
    const rawCouncil = rawAgents.council ?? {};
    roles.council = {
      enabled: false,
      ...(Array.isArray(rawCouncil.mcps) ? { mcps: [...rawCouncil.mcps] } : {}),
      ...(typeof rawCouncil.personaAppend === 'string' ? { personaAppend: rawCouncil.personaAppend } : {}),
    };
  }
  return roles;
}

/**
 * Resolve a raw configuration document through the engine.
 * @param {string|object} rawText JSONC text or an already-parsed document.
 * @returns {{config: Record<string, unknown>, effectiveAgents: Record<string, Record<string, unknown>>, warnings: Array<{path: string, message: string}>}}
 */
export function resolveConfig(rawText) {
  const parsed = typeof rawText === 'string' ? parseJsonc(rawText) : rawText;
  const resolved = resolveEngineConfig(parsed);
  return {
    config: resolved.resolvedConfig,
    effectiveAgents: resolved.effectiveAgents,
    warnings: [...resolved.warnings],
  };
}

let cachedBundledCustomRoles;
/**
 * Config-defined agent definitions the package document ships. They are
 * statically registered with the role tools, while their selected route and
 * other live settings are read later from loadConfig() for each request.
 * @returns {Array<{roleId: string, toolName: string, description: string, persona: string}>}
 */
export function bundledCustomRoles() {
  if (cachedBundledCustomRoles !== undefined) return cachedBundledCustomRoles;
  const bundled = readJsonc(BUNDLED_CONFIG_PATH);
  const agents = isRecord(bundled.agents) ? bundled.agents : {};
  cachedBundledCustomRoles = customAgentIds(agents).map((roleId) => {
    const agent = agents[roleId];
    const description = typeof agent.description === 'string' && agent.description.length > 0
      ? agent.description
      : roleId;
    const persona = typeof agent.prompt === 'string' && agent.prompt.length > 0
      ? agent.prompt
      : description;
    return { roleId, toolName: roleToolName(roleId), description, persona };
  });
  return cachedBundledCustomRoles;
}

/**
 * Rows to mount for every profile. Council seats are forced active so the
 * seat and synthesizer tools exist regardless of the profile's current seat
 * selection; role-mcp and roles.js gate them at runtime from the live config.
 * `disabled` flags are stripped for the same reason. Bundled custom agents
 * mount as route-free shells: the live route is resolved per request so a
 * profile edit is never shadowed by the mount-time snapshot. Bundled custom agents
 * mount as route-free shells: the live route is resolved per request so a
 * profile edit is never shadowed by the mount-time snapshot.
 */
export function mountRoleRows(options = {}) {
  const defaults = readDefaults();
  const engineConfig = toEngineConfig(defaults, { preset: defaults.preset });
  engineConfig.council = {
    seats: COUNCILLOR_ROLE_IDS.map((roleId) => ({ id: roleId.replace(/^councillor-/, '') })),
  };
  const compiled = compileDocument(engineConfig, options);
  const rows = compiled.rows.filter((row) => row.id !== 'orchestrator');
  const rolePluginName = rows.find((row) => row.id === 'explorer')?.name ?? 'dsh-omo-slim/roles';
  for (const role of bundledCustomRoles()) {
    rows.push({
      id: role.roleId,
      name: rolePluginName,
      config: {
        provider: 'spawn',
        backgroundMode: 'continuable',
        maxDepth: 1,
        definition: {
          roleId: role.roleId,
          toolName: role.toolName,
          custom: true,
          description: role.description,
          persona: role.persona,
        },
      },
    });
  }
  return rows.map(({ disabled, ...row }) => row);
}

/**
 * Load and validate the effective configuration.
 * @returns a frozen document: { source, preset, config, effectiveAgents,
 *   warnings, servers, rows, roles, orchestrator }.
 */
export function loadConfig(ctx) {
  const defaults = readDefaults();
  const { doc, source, profileId, adapterWarnings: sourceWarnings = [] } = collectDocument(ctx);
  // The bundled document is the base layer for the omo-slim presets it ships,
  // and the winning user document is the overlay, so those presets stay
  // selectable and a partial entry never discards the shipped route and grants.
  const adapterWarnings = [...sourceWarnings];
  const rawBundled = readJsonc(BUNDLED_CONFIG_PATH);
  const bundledDocument = translateOpenCodeDocument(rawBundled, adapterWarnings);
  const { effectiveDocument, bundledActive, council } = layerOverBundle(
    bundledDocument, doc, typeof doc.preset === 'string' && doc.preset !== '' ? doc.preset : defaults.preset,
    adapterWarnings);
  const presetNames = [...new Set([
    ...Object.keys(defaults.presets ?? {}),
    ...Object.keys(effectiveDocument.presets ?? {}),
  ])];
  const engineConfig = toEngineConfig(defaults, effectiveDocument, adapterWarnings);
  const compiled = compileDocument(engineConfig, {}, adapterWarnings);
  const roles = rolesFromRows(compiled.rows, compiled.config?.presets?.[engineConfig.preset]?.agents);
  // The orchestrator is not a mounted role row; its effective document is the
  // shipped preset entry overlaid by the user's entry, exactly like upstream.
  // Deriving it from the compiled row would leak engine-only defaults
  // (`skills: ["*"]`, the runtime temperature floor) into the public shape.
  const orchestrator = {
    ...clone(presetRoles(defaults, engineConfig.preset, { fallbackToDefault: true }).orchestrator ?? {}),
    ...clone(presetRoles(effectiveDocument, engineConfig.preset).orchestrator ?? {}),
  };
  // A shipped variant is this preset's effort; the baseline's effort must not shadow it.
  const ownOrchestrator = presetRoles(effectiveDocument, engineConfig.preset).orchestrator ?? {};
  if (typeof ownOrchestrator.variant === 'string' && ownOrchestrator.effort === undefined
    && ownOrchestrator.reasoningEffort === undefined) delete orchestrator.effort;
  const orchestratorRoute = modelEntries(orchestrator.model)[0];
  const routedOrchestrator = typeof orchestrator.provider === 'string'
    ? orchestrator
    : { ...orchestrator, ...orchestratorRoute };
  const chains = roleChains([doc, ...(bundledActive ? [rawBundled] : [])], engineConfig.preset,
    roles, routedOrchestrator, bundledActive ? council : undefined);
  const permissions = Object.fromEntries(Object.entries({
    ...(bundledActive ? ORCHESTRATOR_PERMISSION : {}),
    ...Object.fromEntries(Object.entries(effectiveDocument.agents ?? {})
      .filter(([, agent]) => isRecord(agent?.permission))
      .map(([roleId, agent]) => [roleId, { ...agent.permission }])),
  }));
  const document = {
    source,
    preset: engineConfig.preset,
    profileId,
    servers: clone(compiled.config.mcpServers ?? {}),
    roles,
    orchestrator: routedOrchestrator,
  };
  // Detailed compiler diagnostics and row data remain available to the preset
  // internals without changing the historical public config shape.
  Object.defineProperties(document, {
    presetNames: { value: presetNames, enumerable: false },
    // Per-role MCP grants are enforced for the omo-slim presets only.
    mcpGrants: { value: bundledActive, enumerable: false },
    chains: { value: chains, enumerable: false },
    permissions: { value: permissions, enumerable: false },
    fallback: { value: effectiveDocument.fallback, enumerable: false },
    stripOrchestratorModel: { value: effectiveDocument.stripOrchestratorModel === true, enumerable: false },
    disabledMcps: { value: [...(effectiveDocument.disabled_mcps ?? [])], enumerable: false },
    config: { value: compiled.config, enumerable: false },
    effectiveAgents: { value: compiled.effectiveAgents, enumerable: false },
    warnings: { value: compiled.warnings, enumerable: false },
    rows: { value: compiled.rows, enumerable: false },
  });
  return freeze(document);
}

/**
 * The council seats enabled in a role map, in seat order.
 * @param roles - the effective roles map (`loadConfig().roles`).
 */
export function councilSeats(roles) {
  return COUNCILLOR_ROLE_IDS.filter((roleId) => roles?.[roleId]?.enabled === true);
}

/**
 * Whether the council is active: MIN_COUNCIL_SEATS seats are enabled. One seat
 * is an ordinary read-only delegation, not a council; the synthesizer mounts
 * only when this returns true.
 */
export function councilActive(roles) {
  return councilSeats(roles).length >= MIN_COUNCIL_SEATS;
}

// ------------------------------------------------------------ hook gating
/**
 * Hook name -> how this port carries it.
 *   `row`     mounts a preset module (a `disabled_hooks` entry drops the row);
 *   `section` lives inside a row another name also owns (`council-inject`
 *             only silences the council section);
 *   `config`  is a capability the preset turns on at a host row
 *             (`apply-patch` is `applyPatch: true` on `tool-fs`), so disabling
 *             it strips that value rather than unmounting the row;
 *   `inert`   has no DSH 0.2.3 equivalent: warn once per name, mount nothing.
 */
export const HOOK_SUPPORT = Object.freeze({
  'phase-reminder': { kind: 'row', row: 'phase-reminder' },
  'tool-loop-guard': { kind: 'row', row: 'tool-loop-guard' },
  'search-path-guard': { kind: 'row', row: 'search-path-guard' },
  'absolute-path-rescue': { kind: 'row', row: 'absolute-path-rescue' },
  'cache-monitor': { kind: 'row', row: 'cache-monitor' },
  'deepwork-goal': { kind: 'row', row: 'deepwork-goal' },
  'council-inject': { kind: 'section' },
  'output-retention': { kind: 'row', row: 'output-retention' },
  'cache-lifecycle': { kind: 'row', row: 'cache-lifecycle' },
  'quota-probe': { kind: 'row', row: 'quota-probe' },
  'apply-patch': { kind: 'config' },
  'chat-headers': { kind: 'inert' },
  'foreground-fallback': { kind: 'inert' },
});

/** Hooks that mount a preset row (a `disabled_hooks` entry drops it). */
export const IMPLEMENTED_HOOKS = Object.freeze(
  Object.keys(HOOK_SUPPORT).filter((hook) => HOOK_SUPPORT[hook].kind === 'row'),
);

/** Hook name -> the preset row that carries it. */
export const HOOK_ROWS = Object.freeze(Object.fromEntries(
  IMPLEMENTED_HOOKS.map((hook) => [hook, HOOK_SUPPORT[hook].row]),
));

/**
 * Resolve `disabled_hooks` into what the mounting layer must change. Pure.
 * `council-inject` keeps the council rows and suppresses only the section.
 * @param {Record<string, unknown>} [document]
 * @returns {{disabledRows: Set<string>, councilDisabled: boolean, disabledConfig: Set<string>, inert: string[], unknown: string[]}}
 */
export function hookGating(document) {
  const disabled = [...new Set(
    (Array.isArray(document?.disabled_hooks) ? document.disabled_hooks : [])
      .filter((entry) => typeof entry === 'string'),
  )];
  const set = new Set(disabled);
  return {
    disabledRows: new Set(IMPLEMENTED_HOOKS.filter((hook) => set.has(hook)).map((hook) => HOOK_ROWS[hook])),
    councilDisabled: set.has('council-inject'),
    disabledConfig: new Set(disabled.filter((hook) => HOOK_SUPPORT[hook]?.kind === 'config')),
    inert: disabled.filter((hook) => HOOK_SUPPORT[hook]?.kind === 'inert'),
    unknown: disabled.filter((hook) => HOOK_SUPPORT[hook] === undefined),
  };
}

/** One-time notices already printed (mount runs per composition). */
const hookWarned = new Set();

/** Reset the one-time notice ledger (tests). */
export function resetHookWarningsForTests() {
  hookWarned.clear();
}

/**
 * Gating for the configuration `ctx` resolves to. A broken configuration never
 * blocks mounting here: the rows that read the config report the error.
 * @param {object} [ctx]
 * @param {Record<string, unknown>} [document] - explicit document (a named
 *   profile) instead of the one `ctx` resolves to.
 * @returns {ReturnType<typeof hookGating>}
 */
export function hookGatingFor(ctx, document) {
  let gating;
  try {
    const collected = document === undefined && ctx !== undefined ? collectDocument(ctx) : undefined;
    const doc = document !== undefined ? document : (collected?.doc ?? {});
    for (const warning of collected?.adapterWarnings ?? []) {
      ctx?.logger?.warn?.('dsh-omo-slim: ' + warning.path + ': ' + warning.message);
    }
    gating = hookGating(doc);
  } catch {
    return hookGating({});
  }
  const warnOnce = (hook, message) => {
    const key = hook + '\u0000' + message;
    if (hookWarned.has(key)) return;
    hookWarned.add(key);
    ctx?.logger?.warn?.('dsh-omo-slim: ' + message);
  };
  for (const hook of gating.inert) warnOnce(hook, hook + ': not supported on this DSH line');
  for (const hook of gating.unknown) warnOnce(hook, 'hook ' + hook + ' not implemented in DSH port v1');
  return gating;
}

/**
 * Drop the rows a disabled hook owns, strip the config a `config` hook turned
 * on, and tell council-mode to stay silent for `council-inject`. Group children
 * are filtered too.
 * @param {ReadonlyArray<Record<string, unknown>>} rows
 * @param {ReturnType<typeof hookGating>} gating
 * @returns {Array<Record<string, unknown>>}
 */
export function applyHookGating(rows, gating) {
  const out = [];
  for (const row of rows ?? []) {
    if (row === null || typeof row !== 'object') {
      out.push(row);
      continue;
    }
    // A hook that owns a whole row drops it.
    if (gating.disabledRows.has(row.id)) continue;
    let next = row;
    if (row.id === 'tool-fs' && gating.disabledConfig.has('apply-patch') && row.config?.applyPatch === true) {
      const rest = { ...row.config };
      delete rest.applyPatch;
      if (Object.keys(rest).length === 0) {
        next = { ...next };
        delete next.config;
      } else {
        next = { ...next, config: rest };
      }
    }
    // `council-inject` owns only the section: keep this module mounted for its
    // role rows and pass the specific opt-out to it.
    if (next.id === 'council-mode' && gating.councilDisabled) {
      next = { ...next, config: { ...(next.config ?? {}), disabledHooks: ['council-inject'] } };
    }
    if (next.group && Array.isArray(next.config)) next = { ...next, config: applyHookGating(next.config, gating) };
    out.push(next);
  }
  return out;
}

/** Validate one configuration document before it is written (used by the card). */
export function validateConfigDocument(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new TypeError('profile config must be a JSON object');
  const defaults = readDefaults();
  const adapterWarnings = [];
  const engineConfig = toEngineConfig(defaults, doc, adapterWarnings);
  assertValidConfig(engineConfig);
}

export function resetConfigForTests() {
  cachedDefaults = undefined;
  cachedBundledCustomRoles = undefined;
}

export { PROFILE_SNAPSHOT_NAME, RUNTIME_DEFAULTS };

/**
 * The effective defaults for one role: the compiled row that carries it.
 * @param roleId - one of ROLE_IDS.
 * @returns the compiled role document, or undefined for an unknown role.
 */
export function roleDefaults(roleId) {
  if (!ROSTER.includes(roleId)) return undefined;
  return loadConfig().roles[roleId];
}

/** One-line summary used by the seeder's startup notice. */
export function describeConfig(config) {
  const enabled = ROSTER.filter((roleId) => {
    const role = config.roles[roleId];
    return role !== undefined && role.enabled !== false;
  });
  return 'preset=' + config.preset + ' roles=' + enabled.join(',') + ' source=' + config.source;
}
