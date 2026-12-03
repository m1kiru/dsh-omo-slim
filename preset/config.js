// preset/config.js — the preset's user configuration, resolved through engine/.
//
// Channels, in descending priority:
//   1. $OH_MY_DSH_SLIM_CONFIG                        (explicit file, tests/CI)
//   2. named profile                                 (omdsProfiles.read)
//   3. native settings                               (configEditor ns)
//   4. $DSH_HOME/oh-my-dsh-slim.json                  (the documented user file)
//   5. defaults.json bundled with the preset
//
// The preset document keeps the 0.1.x shape (`presets.<name>` holds flat role
// objects) because the settings card and the profile registry write it. This
// module is the adapter: it folds the bundled defaults and the winning user
// document into the engine's `{presets: {<name>: {agents}}}` shape, runs
// engine/index.js, and compiles the result into Cordis rows. `loadConfig()`
// returns both the compiled rows and a role map in the vocabulary the other
// preset rows already consume, so mounting stays declarative.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readHostConfig } from '../lib/config-settings.js';
import { compilePatch, resolveConfig as resolveEngineConfig, validateConfig as validateEngineConfig, parseJsonc } from '../engine/index.js';
import { PERSONAS } from './personas.js';
import {
  COUNCIL_ROLE_ID, COUNCILLOR_ROLE_IDS, MIN_COUNCIL_SEATS, ROLE_IDS, ROSTER,
  isCouncilRoleId,
} from './role-ids.js';

export { COUNCIL_ROLE_ID, COUNCILLOR_ROLE_IDS, MIN_COUNCIL_SEATS, ROLE_IDS, ROSTER, isCouncilRoleId };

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
  // defaults.json ships beside this module (preset/), not at the package root.
  cachedDefaults ??= readJson(join(ROOT, 'defaults.json'));
  return cachedDefaults;
}

function userConfigPath() {
  if (process.env.OH_MY_DSH_SLIM_CONFIG) return process.env.OH_MY_DSH_SLIM_CONFIG;
  if (process.env.DSH_HOME) return join(process.env.DSH_HOME, USER_CONFIG_NAME);
  return undefined;
}

function readProfileSnapshot() {
  const path = join(ROOT, PROFILE_SNAPSHOT_NAME);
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
  const native = readHostConfig(ctx);
  if (native !== undefined) return { doc: native, source: 'DSH plugin settings: ' + SETTINGS_NS };
  const path = userConfigPath();
  const snapshot = path === undefined ? readProfileSnapshot() : undefined;
  if (snapshot !== undefined) return { doc: snapshot, source: 'profile snapshot: ' + join(ROOT, PROFILE_SNAPSHOT_NAME) };
  if (path !== undefined && existsSync(path)) return { doc: readJson(path), source: path };
  return { doc: {}, source: path ?? 'bundled defaults.json' };
}

/** Flat role map of the selected preset from one document. */
function presetRoles(doc, presetName) {
  const selected = doc.presets?.[presetName];
  const nested = selected?.agents;
  const layered = {
    ...(selected && typeof selected === 'object' && !Array.isArray(selected)
      ? Object.fromEntries(Object.entries(selected).filter(([key]) => !['agents', 'extends', 'marketplace', 'description'].includes(key)))
      : {}),
    ...(nested && typeof nested === 'object' && !Array.isArray(nested) ? nested : {}),
    ...(doc.roles ?? {}),
  };
  if (layered.orchestrator === undefined && doc.orchestrator !== undefined) layered.orchestrator = doc.orchestrator;
  return layered;
}

function mergeEntry(base, override) {
  if (base === undefined) return clone(override) ?? {};
  if (override === undefined) return clone(base);
  return { ...clone(base), ...clone(override) };
}

/**
 * Fold the bundled defaults and the winning document into the engine's shape.
 * Arrays replace whole, like the engine's own merge.
 */
function toEngineConfig(defaults, user) {
  const presetName = typeof user.preset === 'string' && user.preset.length > 0
    ? user.preset
    : typeof defaults.preset === 'string' && defaults.preset.length > 0
      ? defaults.preset
      : 'omo-slim';
  const defaultRoles = presetRoles(defaults, presetName);
  const userRoles = presetRoles(user, presetName);
  // Seat selection and the synthesizer are derived: a bundled `enabled: false`
  // is a display default, not a user decision, so it must not beat
  // council.seats / seat overrides. Only an explicit user entry keeps it.
  const derivedRoles = new Set([...COUNCILLOR_ROLE_IDS, COUNCIL_ROLE_ID]);

  /** @type {Record<string, Record<string, unknown>>} */
  const agents = {};
  for (const roleId of ROSTER) {
    const base = mergeEntry(RUNTIME_DEFAULTS[roleId], defaultRoles[roleId]);
    const entry = mergeEntry(base, userRoles[roleId]);
    if (derivedRoles.has(roleId) && userRoles[roleId]?.enabled === undefined) delete entry.enabled;
    if (Object.keys(entry).length === 0) continue;
    agents[roleId] = toAgent(entry);
  }
  // A single councillor entry is the upstream shape; seats inherit it unless
  // the document configures a seat directly.
  const councillor = agents.councillor;
  if (councillor !== undefined) {
    for (const seatRoleId of COUNCILLOR_ROLE_IDS) {
      const seatEntry = userRoles[seatRoleId] ?? defaultRoles[seatRoleId];
      agents[seatRoleId] = seatEntry === undefined
        ? clone(councillor)
        : toAgent(mergeEntry(mergeEntry(RUNTIME_DEFAULTS[seatRoleId], councillor), seatEntry));
    }
  }

  /** @type {Record<string, unknown>} */
  const council = {};
  const userCouncil = user.council ?? defaults.council ?? {};
  const seatInputs = COUNCILLOR_ROLE_IDS
    .filter((roleId) => userRoles[roleId]?.enabled === true)
    .map((roleId) => ({ id: roleId.replace(/^councillor-/, '') }));
  if (Array.isArray(userCouncil.seats)) {
    council.seats = clone(userCouncil.seats);
  } else if (seatInputs.length > 0) {
    council.seats = seatInputs;
  }

  const disabledAgents = Array.isArray(user.disabled_agents)
    ? user.disabled_agents.filter((entry) => typeof entry === 'string')
    : [];

  const mcpServers = { ...(defaults.mcpServers ?? {}), ...(user.mcpServers ?? {}) };
  for (const [name, server] of Object.entries(mcpServers)) validateServer(name, server);

  return {
    preset: presetName,
    presets: { [presetName]: { agents } },
    mcpServers: clone(mcpServers),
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
function compileDocument(engineConfig, options = {}) {
  const resolved = resolveEngineConfig(engineConfig);
  if (!resolved.valid) {
    const detail = resolved.errors.map((issue) => `${issue.path || '<root>'}: ${issue.message}`).join('; ');
    throw new Error('dsh-omo-slim: invalid configuration: ' + detail);
  }
  const rows = compilePatch(resolved.resolvedConfig, {
    effectiveAgents: resolved.effectiveAgents,
    personas: PERSONAS,
    presetId: 'omo-slim',
    presetName: 'OMO Slim',
    rolePluginName: options.rolePluginName,
    modelMaxTokens: options.modelMaxTokens,
  });
  return {
    config: resolved.resolvedConfig,
    effectiveAgents: resolved.effectiveAgents,
    warnings: [...resolved.warnings, ...rows.warnings],
    rows: [...rows],
    definition: rows.definition,
    personas: rows.personas,
  };
}

/** The role map in the vocabulary the other preset rows consume. */
function rolesFromRows(rows) {
  /** @type {Record<string, Record<string, unknown>>} */
  const roles = {};
  /** @type {Record<string, Record<string, unknown>>} */
  const seats = {};
  for (const row of rows) {
    const cfg = row.config ?? {};
    const [provider, ...modelParts] = typeof cfg.model === 'string' ? cfg.model.split('/') : [];
    const model = modelParts.join('/');
    const role = {
      enabled: row.disabled !== true,
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      ...(typeof cfg.variant === 'string' ? { variant: cfg.variant } : {}),
      ...(typeof cfg.reasoningEffort === 'string' ? { effort: cfg.reasoningEffort } : {}),
      ...(typeof cfg.temperature === 'number' ? { temperature: cfg.temperature } : {}),
      ...(typeof cfg.maxTokens === 'number' ? { maxTokens: cfg.maxTokens } : {}),
      ...(Array.isArray(cfg.tools) ? { tools: [...cfg.tools] } : {}),
      ...(Array.isArray(cfg.deny) ? { deny: [...cfg.deny] } : {}),
      ...(Array.isArray(cfg.mcps) ? { mcps: [...cfg.mcps] } : {}),
      ...(Array.isArray(cfg.skills) ? { skills: [...cfg.skills] } : {}),
      ...(typeof cfg.personaAppend === 'string' ? { personaAppend: cfg.personaAppend } : {}),
      persona: typeof cfg.persona === 'string' ? cfg.persona : null,
      definition: cfg.definition,
    };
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

/**
 * Rows to mount for every profile. Council seats are forced active so the
 * seat and synthesizer tools exist regardless of the profile's current seat
 * selection; role-mcp and roles.js gate them at runtime from the live config.
 * `disabled` flags are stripped for the same reason.
 */
export function mountRoleRows(options = {}) {
  const defaults = readDefaults();
  const engineConfig = toEngineConfig(defaults, { preset: 'omo-slim' });
  engineConfig.council = {
    seats: COUNCILLOR_ROLE_IDS.map((roleId) => ({ id: roleId.replace(/^councillor-/, '') })),
  };
  const compiled = compileDocument(engineConfig, options);
  return compiled.rows
    .filter((row) => row.id !== 'orchestrator')
    .map(({ disabled, ...row }) => row);
}

/**
 * Load and validate the effective configuration.
 * @returns a frozen document: { source, preset, config, effectiveAgents,
 *   warnings, servers, rows, roles, orchestrator }.
 */
export function loadConfig(ctx) {
  const defaults = readDefaults();
  const { doc, source, profileId } = collectDocument(ctx);
  const engineConfig = toEngineConfig(defaults, doc);
  const compiled = compileDocument(engineConfig);
  const roles = rolesFromRows(compiled.rows);
  return freeze({
    source,
    preset: engineConfig.preset,
    profileId,
    config: compiled.config,
    effectiveAgents: compiled.effectiveAgents,
    warnings: compiled.warnings,
    servers: clone(compiled.config.mcpServers ?? {}),
    rows: compiled.rows,
    roles,
    orchestrator: { ...(roles.orchestrator ?? {}) },
  });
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

/** Validate one configuration document before it is written (used by the card). */
export function validateConfigDocument(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new TypeError('profile config must be a JSON object');
  const defaults = readDefaults();
  const engineConfig = toEngineConfig(defaults, doc);
  assertValidConfig(engineConfig);
}

export function resetConfigForTests() {
  cachedDefaults = undefined;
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
