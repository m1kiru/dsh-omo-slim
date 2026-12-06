// Compile a resolved oh-my-opencode-slim config into Cordis patch rows.
//
// Boundary: this module imports only engine/* and `node:` builtins. It never
// imports integration code and never touches a DSH service. A row is plain
// data; mounting it is R1c's job.
//
// compilePatch() returns an array of rows (`{id, name, config}`) and attaches
// the registry metadata to that array so both reading styles work:
//   for (const row of compilePatch(cfg)) ...
//   compilePatch(cfg).definition // {id, name, plugins: rows}

import { applyListFilter, mergeAgentOverrides } from './resolve.js';
import { DEFAULT_AGENT_DEFINITIONS, DEFAULT_DISABLED_AGENTS } from './defaults.js';

/** Delegation roles, in registration order. */
export const BASE_ROLE_IDS = Object.freeze([
  'orchestrator',
  'explorer',
  'oracle',
  'designer',
  'fixer',
  'observer',
]);

/** Council seat slots; a seat is a read-only councillor. */
export const SEAT_IDS = Object.freeze(['alpha', 'beta', 'gamma', 'delta']);
/** Council seat role ids, matching the preset's fixed roster. */
export const SEAT_ROLE_IDS = Object.freeze(SEAT_IDS.map((seat) => `councillor-${seat}`));
/** Synthesis-only council role. */
export const COUNCIL_ROLE_ID = 'council';
/** Minimum enabled seats before the synthesizer exists. */
export const MIN_COUNCIL_SEATS = 2;

/** Agents the config may never disable. */
export const PROTECTED_ROLES = Object.freeze(['orchestrator', 'councillor']);

const FIXED_ROLE_IDS = new Set([...BASE_ROLE_IDS, ...SEAT_ROLE_IDS, COUNCIL_ROLE_ID, 'councillor']);

/** Model-facing tool name for a config-defined role. */
export function roleToolName(roleId) {
  const segments = String(roleId).toLowerCase().split(/[^a-z0-9]+/).filter((part) => part.length > 0);
  return 'subagent_' + segments.join('_');
}

/** Root agent definitions outside the fixed roster. */
export function customAgentIds(agents) {
  if (!isPlainObject(agents)) return [];
  return Object.keys(agents).filter((roleId) => !FIXED_ROLE_IDS.has(roleId)
    && isPlainObject(agents[roleId]) && Object.keys(agents[roleId]).length > 0);
}

/** Plugin name every emitted row mounts. Overridable via opts.rolePluginName. */
export const DEFAULT_ROLE_PLUGIN = 'dsh-omo-slim/roles';

/**
 * @typedef {{path: string, message: string}} CompileWarning
 * @typedef {{
 *   id: string,
 *   name: string,
 *   disabled?: boolean,
 *   config: Record<string, unknown>,
 * }} PatchRow
 */

/**
 * Compile a resolved config into patch rows.
 *
 * @param {Record<string, unknown>} resolvedConfig result of resolveConfig().resolvedConfig
 * @param {{
 *   personas?: Record<string, string>,
 *   presetId?: string,
 *   presetName?: string,
 *   rolePluginName?: string,
 *   modelMaxTokens?: Record<string, number>,
 *   availableMcps?: string[],
 *   effectiveAgents?: Record<string, Record<string, unknown>>,
 * }} [opts]
 * @returns {PatchRow[] & {definition: {id: string, name: string, plugins: PatchRow[]}, warnings: CompileWarning[], personas: Record<string, string|null>}}
 */
export function compilePatch(resolvedConfig, opts = {}) {
  const config = isPlainObject(resolvedConfig) ? resolvedConfig : {};
  const agents = isPlainObject(opts.effectiveAgents)
    ? opts.effectiveAgents
    : isPlainObject(config.effectiveAgents)
      ? config.effectiveAgents
      : isPlainObject(config.agents)
        ? /** @type {Record<string, Record<string, unknown>>} */ (config.agents)
        : {};
  const rolePluginName = typeof opts.rolePluginName === 'string' && opts.rolePluginName.length > 0
    ? opts.rolePluginName
    : DEFAULT_ROLE_PLUGIN;

  /** @type {CompileWarning[]} */
  const warnings = [];
  /** @type {Record<string, string|null>} */
  const personas = {};
  /** @type {PatchRow[]} */
  const rows = [];

  const servers = isPlainObject(config.mcpServers) ? config.mcpServers : {};
  const disabledAgents = stringList(config.disabled_agents);
  const disabledMcps = stringList(config.disabled_mcps);
  const disabledTools = stringList(config.disabled_tools);
  const disabledSkills = stringList(config.disabled_skills);

  const orchestrationRoute = routeOf(agents.orchestrator, 'orchestrator', warnings);
  const councilActive = activeCouncilSeats(config, agents, warnings);

  for (const roleId of BASE_ROLE_IDS) {
    const agentConfig = /** @type {Record<string, unknown>} */ (agents[roleId] ?? {});
    const row = buildRoleRow({
      roleId,
      agentConfig,
      defaults: DEFAULT_AGENT_DEFINITIONS[roleId],
      servers,
      disabledAgents,
      disabledMcps,
      disabledTools,
      disabledSkills,
      rolePluginName,
      warnings,
      orchestratorRoute: orchestrationRoute,
      personas,
      opts,
    });
    rows.push(row);
  }

  // Per-agent council config (upstream exposes a single `councillor` entry that
  // every seat inherits).
  const councillorConfig = /** @type {Record<string, unknown>} */ (agents.councillor ?? {});
  for (const seatRoleId of SEAT_ROLE_IDS) {
    const seatActive = councilActive.has(seatRoleId);
    const row = buildRoleRow({
      roleId: seatRoleId,
      agentConfig: mergeAgentOverrides(councillorConfig, seatOverride(config, seatRoleId)),
      defaults: DEFAULT_AGENT_DEFINITIONS.councillor,
      servers,
      disabledAgents,
      disabledMcps,
      disabledTools,
      disabledSkills,
      rolePluginName,
      warnings,
      orchestratorRoute: orchestrationRoute,
      personas,
      opts,
      forcedDisabled: !seatActive,
      readOnly: true,
    });
    rows.push(row);
  }

  if (councilActive.size >= MIN_COUNCIL_SEATS) {
    const councilConfig = /** @type {Record<string, unknown>} */ (agents.council ?? {});
    rows.push(buildRoleRow({
      roleId: COUNCIL_ROLE_ID,
      agentConfig: councilConfig,
      defaults: DEFAULT_AGENT_DEFINITIONS.council,
      servers,
      disabledAgents,
      disabledMcps,
      disabledTools,
      disabledSkills,
      rolePluginName,
      warnings,
      orchestratorRoute: orchestrationRoute,
      personas,
      opts,
      synthesisOnly: true,
    }));
  } else if (disabledAgents.includes(COUNCIL_ROLE_ID)) {
    warnings.push({ path: 'disabled_agents', message: 'council is already absent: fewer than 2 seats are enabled' });
  }

  // Config-defined agents outside the fixed roster. Their effective definition
  // is already the preset entry with the root `agents.<name>` layer on top; the
  // row itself follows the same route/tokens/MCP rules as a roster role.
  for (const roleId of customAgentIds(agents)) {
    const agentConfig = /** @type {Record<string, unknown>} */ (agents[roleId]);
    rows.push(buildRoleRow({
      roleId,
      agentConfig,
      defaults: undefined,
      servers,
      disabledAgents,
      disabledMcps,
      disabledTools,
      disabledSkills,
      rolePluginName,
      warnings,
      orchestratorRoute: orchestrationRoute,
      personas,
      opts,
      custom: true,
      personaFallback: typeof agentConfig.prompt === 'string' && agentConfig.prompt.length > 0
        ? agentConfig.prompt
        : (typeof agentConfig.description === 'string' && agentConfig.description.length > 0
          ? agentConfig.description
          : null),
      descriptionFallback: typeof agentConfig.description === 'string' && agentConfig.description.length > 0
        ? agentConfig.description
        : null,
    }));
  }

  const definition = {
    id: typeof opts.presetId === 'string' && opts.presetId.length > 0 ? opts.presetId : 'omo-slim',
    name: typeof opts.presetName === 'string' && opts.presetName.length > 0
      ? opts.presetName
      : 'oh-my-opencode-slim',
    plugins: rows,
  };

  return Object.assign(rows, { definition, warnings, personas });
}

/**
 * Build one role row.
 *
 * @param {{
 *   roleId: string,
 *   agentConfig: Record<string, unknown>,
 *   defaults: Record<string, unknown>|undefined,
 *   servers: Record<string, unknown>,
 *   disabledAgents: string[],
 *   disabledMcps: string[],
 *   disabledTools: string[],
 *   disabledSkills: string[],
 *   rolePluginName: string,
 *   warnings: CompileWarning[],
 *   orchestratorRoute: {provider: string, model: string, variant?: string}|null,
 *   personas: Record<string, string|null>,
 *   opts: Record<string, unknown>,
 *   forcedDisabled?: boolean,
 *   readOnly?: boolean,
 *   synthesisOnly?: boolean,
 *   custom?: boolean,
 *   personaFallback?: string|null,
 *   descriptionFallback?: string|null,
 * }} input
 * @returns {PatchRow}
 */
function buildRoleRow(input) {
  const {
    roleId, agentConfig, defaults, servers, disabledAgents, disabledMcps,
    disabledTools, disabledSkills, rolePluginName, warnings, orchestratorRoute,
    personas, opts, forcedDisabled = false, readOnly = false, synthesisOnly = false,
    custom = false,
  } = input;

  const agentId = agentIdForRole(roleId);
  const protectedRole = PROTECTED_ROLES.includes(agentId);
  const defaultDisabled = defaults?.defaultDisabled === true;

  /** @type {Record<string, unknown>} */
  const roleConfig = {};

  const disabled = resolveDisabled({
    roleId, agentId, agentConfig, disabledAgents, defaultDisabled, protectedRole,
    forcedDisabled, synthesisOnly, warnings,
  });

  // Route. `config.provider` is the subagent provider ('spawn' below), so the
  // model route travels as one validated "provider/model" string in
  // `config.model`; a half pair never reaches the row.
  const inherit = agentConfig.inheritModelFrom;
  let route = routeOf(agentConfig, roleId, warnings);
  let inheritedFrom = null;
  if (inherit === 'session' || inherit === 'orchestrator') {
    if (inherit === 'orchestrator') {
      route = orchestratorRoute;
      inheritedFrom = 'orchestrator';
    } else {
      // Session inheritance means no route at all: the child follows the
      // model of the conversation that spawned it.
      route = null;
      inheritedFrom = 'session';
    }
  }
  if (route !== null) {
    roleConfig.model = `${route.provider}/${route.model}`;
    if (route.variant !== undefined) roleConfig.variant = route.variant;
  }

  if (typeof agentConfig.temperature === 'number') roleConfig.temperature = agentConfig.temperature;
  const effort = effortOf(agentConfig);
  if (effort !== null) roleConfig.reasoningEffort = effort;

  const maxTokens = resolveMaxTokens(agentConfig, route, opts, roleId, warnings);
  if (maxTokens !== null) roleConfig.maxTokens = maxTokens;

  if (typeof agentConfig.personaAppend === 'string') roleConfig.personaAppend = agentConfig.personaAppend;

  const persona = typeof opts.personas === 'object' && opts.personas !== null
    ? (opts.personas[roleId] ?? opts.personas[agentId] ?? input.personaFallback ?? null)
    : (input.personaFallback ?? null);
  personas[roleId] = typeof persona === 'string' ? persona : null;
  if (typeof persona === 'string') roleConfig.persona = persona;

  // Tools: council synthesizer is tool-less; seats keep a read-only ceiling.
  if (synthesisOnly) {
    roleConfig.tools = [];
    roleConfig.deny = ['*'];
  } else {
    const tools = toolsFor(agentConfig, disabledTools, readOnly, warnings, roleId);
    if (tools !== null) roleConfig.tools = tools;
    const deny = denyFor(agentConfig, disabledTools, readOnly);
    if (deny.length > 0) roleConfig.deny = deny;
  }

  // MCP grants: council roles cannot mount MCP tools.
  const mcps = mcpsFor(agentConfig, defaults, servers, disabledMcps, roleId, warnings, readOnly || synthesisOnly, opts.availableMcps);
  if (mcps.length > 0) roleConfig.mcps = mcps;

  // Skills.
  const skills = skillsFor(agentConfig, defaults, disabledSkills, readOnly || synthesisOnly);
  if (skills.length > 0) roleConfig.skills = skills;

  return {
    id: roleId,
    name: rolePluginName,
    ...(disabled ? { disabled: true } : {}),
    config: {
      provider: 'spawn',
      backgroundMode: 'continuable',
      maxDepth: 1,
      definition: {
        roleId,
        persona: typeof persona === 'string' ? persona : null,
        ...(custom ? { toolName: roleToolName(roleId), custom: true } : {}),
        ...(custom && typeof input.descriptionFallback === 'string'
          ? { description: input.descriptionFallback }
          : {}),
        ...(route !== null ? { route: { provider: route.provider, model: route.model } } : {}),
        ...(inheritedFrom !== null ? { inheritModelFrom: inheritedFrom } : {}),
      },
      ...roleConfig,
    },
  };
}

/**
 * @param {{
 *   roleId: string, agentId: string, agentConfig: Record<string, unknown>,
 *   disabledAgents: string[], defaultDisabled: boolean, protectedRole: boolean,
 *   forcedDisabled: boolean, synthesisOnly: boolean, warnings: CompileWarning[],
 * }} input
 * @returns {boolean}
 */
function resolveDisabled(input) {
  const { roleId, agentId, agentConfig, disabledAgents, defaultDisabled, protectedRole, forcedDisabled, synthesisOnly, warnings } = input;

  if (agentConfig.enabled === false) return true;
  if (forcedDisabled) return true;

  const explicitlyDisabled = disabledAgents.includes(agentId) || disabledAgents.includes(roleId);
  if (!explicitlyDisabled && !defaultDisabled) return false;

  if (protectedRole && explicitlyDisabled) {
    warnings.push({
      path: `disabled_agents.${agentId}`,
      message: `"${agentId}" is protected and cannot be disabled; ignoring`,
    });
    return false;
  }
  // A default-disabled agent (observer) is enabled by an explicit
  // `enabled: true`; only an explicit disable list entry overrides that.
  if (defaultDisabled && !explicitlyDisabled && agentConfig.enabled === true) return false;
  // The council synthesizer is meaningless with fewer than 2 seats; the caller
  // already omitted the row in that case, so a defaultDisabled flag is moot.
  if (synthesisOnly) return false;
  return true;
}

/**
 * Split a configured model into a DSH route. Accepts:
 *   "provider/model", {id: "provider/model", variant}, ["provider/model", ...]
 * A half pair (no "/") is invalid and dropped with a warning.
 *
 * @param {string} roleId
 * @param {Record<string, unknown>} [agentConfig]
 * @param {CompileWarning[]} [warnings]
 * @returns {{provider: string, model: string, variant?: string}|null}
 */
export function routeFromModel(roleId, agentConfig = {}, warnings = []) {
  const raw = agentConfig.model;
  if (raw === undefined || raw === null) return null;

  let id;
  let variant = typeof agentConfig.variant === 'string' ? agentConfig.variant : undefined;

  if (typeof raw === 'string') {
    id = raw;
  } else if (Array.isArray(raw)) {
    if (raw.length === 0) return null;
    const first = raw[0];
    if (typeof first === 'string') {
      id = first;
    } else if (isPlainObject(first) && typeof first.id === 'string') {
      id = first.id;
      if (typeof first.variant === 'string') variant = first.variant;
    } else {
      warnings.push({ path: `agents.${roleId}.model`, message: 'unsupported model entry; ignoring the route' });
      return null;
    }
  } else if (isPlainObject(raw) && typeof raw.id === 'string') {
    id = raw.id;
    if (typeof raw.variant === 'string') variant = raw.variant;
  } else {
    warnings.push({ path: `agents.${roleId}.model`, message: 'unsupported model value; ignoring the route' });
    return null;
  }

  const slash = id.indexOf('/');
  if (slash <= 0 || slash === id.length - 1) {
    warnings.push({
      path: `agents.${roleId}.model`,
      message: `"${id}" is not a provider/model pair; inheriting the session model instead`,
    });
    return null;
  }

  const route = { provider: id.slice(0, slash), model: id.slice(slash + 1) };
  if (variant !== undefined) route.variant = variant;
  return route;
}

/** @param {Record<string, unknown>|undefined} agentConfig @param {string} roleId @param {CompileWarning[]} warnings */
function routeOf(agentConfig, roleId, warnings) {
  return routeFromModel(roleId, agentConfig ?? {}, warnings);
}

/** @param {Record<string, unknown>} agentConfig @param {string} roleId @param {CompileWarning[]} warnings */
function readOnlyRoute(agentConfig, roleId, warnings) {
  const route = routeFromModel(roleId, agentConfig, warnings);
  return route;
}

/**
 * @param {Record<string, unknown>} agentConfig
 * @returns {string|null}
 */
function effortOf(agentConfig) {
  for (const key of ['effort', 'reasoningEffort', 'reasoning_effort']) {
    const value = agentConfig[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return null;
}

/**
 * @param {Record<string, unknown>} agentConfig
 * @param {{provider: string, model: string}|null} route
 * @param {Record<string, unknown>} opts
 * @param {string} roleId
 * @param {CompileWarning[]} warnings
 * @returns {number|null}
 */
function resolveMaxTokens(agentConfig, route, opts, roleId, warnings) {
  const raw = agentConfig.maxTokens;
  if (raw === undefined || raw === null) return null;
  if (!Number.isSafeInteger(raw) || raw < 1) {
    warnings.push({ path: `agents.${roleId}.maxTokens`, message: 'must be a positive integer; ignoring' });
    return null;
  }

  const limits = isPlainObject(opts.modelMaxTokens) ? opts.modelMaxTokens : {};
  const key = route !== null ? `${route.provider}/${route.model}` : undefined;
  const limit = key !== undefined && typeof limits[key] === 'number' ? limits[key] : undefined;

  if (limit !== undefined && raw > limit) {
    warnings.push({
      path: `agents.${roleId}.maxTokens`,
      message: `clamped from ${raw} to the model limit ${limit}`,
    });
    return limit;
  }
  return raw;
}

/**
 * @param {Record<string, unknown>} agentConfig
 * @param {string[]} disabledTools
 * @param {boolean} readOnly
 * @param {CompileWarning[]} warnings
 * @param {string} roleId
 * @returns {string[]|null}
 */
function toolsFor(agentConfig, disabledTools, readOnly, warnings, roleId) {
  const configured = Array.isArray(agentConfig.tools)
    ? agentConfig.tools.filter((entry) => typeof entry === 'string')
    : null;

  if (readOnly) {
    const baseline = configured ?? ['read', 'glob', 'grep'];
    const ceiling = ['read', 'glob', 'grep'];
    const narrowed = baseline.filter((name) => ceiling.includes(name));
    if (narrowed.length !== baseline.length) {
      warnings.push({
        path: `agents.${roleId}.tools`,
        message: 'council seats are read-only; entries outside read/glob/grep were dropped',
      });
    }
    return disabledTools.length === 0 ? narrowed : applyListFilter(narrowed, negate(disabledTools));
  }

  if (configured === null || configured.length === 0) return null;
  return disabledTools.length === 0 ? configured : applyListFilter(configured, negate(disabledTools));
}

/**
 * @param {Record<string, unknown>} agentConfig
 * @param {string[]} disabledTools
 * @param {boolean} readOnly
 * @returns {string[]}
 */
function denyFor(agentConfig, disabledTools, readOnly) {
  const deny = new Set(stringList(agentConfig.deny));
  for (const name of disabledTools) deny.add(name);
  if (readOnly && deny.size === 0) return [];
  return [...deny];
}

/**
 * @param {Record<string, unknown>} agentConfig
 * @param {Record<string, unknown>|undefined} defaults
 * @param {Record<string, unknown>} servers
 * @param {string[]} disabledMcps
 * @param {string} roleId
 * @param {CompileWarning[]} warnings
 * @param {boolean} mcpForbidden
 * @returns {string[]}
 */
function mcpsFor(agentConfig, defaults, servers, disabledMcps, roleId, warnings, mcpForbidden, availableMcps) {
  const filter = Array.isArray(agentConfig.mcps)
    ? agentConfig.mcps
    : Array.isArray(defaults?.mcps)
      ? defaults.mcps
      : [];

  if (mcpForbidden) {
    const requested = filter.filter((entry) => typeof entry === 'string' && !entry.startsWith('!'));
    if (requested.length > 0) {
      warnings.push({
        path: `agents.${roleId}.mcps`,
        message: 'council roles cannot mount MCP tools; dropping the mcps list',
      });
    }
    return [];
  }

  // The host registry (`mcpManager.list()`) is the authoritative roster; the
  // document's `mcpServers` only declares connection shapes and must not decide
  // which host servers exist. With no host roster the list fails open and keeps
  // the requested names: `role-mcp` narrows them against the live host before
  // mounting, which is the only phase that can know. Disabled names and council
  // boundaries apply in every case.
  const roster = Array.isArray(availableMcps) ? availableMcps : null;
  if (roster === null) {
    const requested = filter.filter((entry) => typeof entry === 'string' && !entry.startsWith('!') && entry !== '*');
    const selected = applyListFilter(requested, filter).filter((name) => !disabledMcps.includes(name));
    return [...new Set(selected)];
  }

  const selected = applyListFilter(roster, [...filter, ...negate(disabledMcps)]);

  const unknown = filter.filter((entry) => typeof entry === 'string' && !entry.startsWith('!') && entry !== '*' && !roster.includes(entry));
  for (const name of unknown) {
    warnings.push({
      path: `agents.${roleId}.mcps`,
      message: `MCP server "${name}" is not in the available roster; dropping it`,
    });
  }

  return selected.filter((name) => roster.includes(name) && !disabledMcps.includes(name));
}

/**
 * @param {Record<string, unknown>} agentConfig
 * @param {Record<string, unknown>|undefined} defaults
 * @param {string[]} disabledSkills
 * @param {boolean} skillsForbidden
 * @returns {string[]}
 */
function skillsFor(agentConfig, defaults, disabledSkills, skillsForbidden) {
  if (skillsForbidden) return [];
  const filter = Array.isArray(agentConfig.skills)
    ? agentConfig.skills
    : Array.isArray(defaults?.skills)
      ? defaults.skills
      : [];
  // Skills are names, not a roster this module owns; keep all positives and
  // apply the global disable list.
  const positives = filter.filter((entry) => typeof entry === 'string');
  const removed = new Set(disabledSkills);
  return positives.filter((entry) => entry === '*' || !removed.has(entry));
}

/**
 * The enabled council seats, derived from `council.seats` (preferred) or
 * `council.presets` (upstream shape). Returns the seat role ids.
 *
 * @param {Record<string, unknown>} config
 * @param {Record<string, Record<string, unknown>>} agents
 * @param {CompileWarning[]} warnings
 * @returns {Set<string>}
 */
function activeCouncilSeats(config, agents, warnings) {
  const council = isPlainObject(config.council) ? config.council : {};
  const enabled = new Set();

  const seats = council.seats;
  if (Array.isArray(seats)) {
    for (const seat of seats) {
      if (!isPlainObject(seat)) continue;
      const name = typeof seat.id === 'string' ? seat.id : typeof seat.name === 'string' ? seat.name : undefined;
      if (name === undefined || !SEAT_IDS.includes(name)) {
        warnings.push({ path: 'council.seats', message: `unknown council seat "${String(name)}"; ignoring` });
        continue;
      }
      if (seat.enabled === false) continue;
      enabled.add(`councillor-${name}`);
    }
    return enabled;
  }

  // Upstream shape: council.presets.<name> with per-seat model overrides.
  const presets = isPlainObject(council.presets) ? council.presets : {};
  const legacy = Object.keys(presets).filter((name) => name !== 'master');
  if (legacy.length > 0) {
    for (const name of SEAT_IDS) {
      if (presets[name] !== undefined) enabled.add(`councillor-${name}`);
    }
    if (enabled.size === 0) {
      // Presets that are not seat names describe councillor variants; the
      // roster is fixed, so every declared preset maps to one seat in order.
      legacy.slice(0, SEAT_IDS.length).forEach((name, index) => {
        enabled.add(`councillor-${SEAT_IDS[index]}`);
      });
    }
  }

  // An explicitly enabled councillor agent also counts as its seat.
  for (const seatRoleId of SEAT_ROLE_IDS) {
    const agent = agents[seatRoleId] ?? agents.councillor;
    if (isPlainObject(agent) && agent.enabled === true && !enabled.has(seatRoleId)) {
      enabled.add(seatRoleId);
    }
  }

  return enabled;
}

/**
 * Per-seat override from `council.seats[].model|variant|provider`.
 *
 * @param {Record<string, unknown>} config
 * @param {string} seatRoleId
 * @returns {Record<string, unknown>}
 */
function seatOverride(config, seatRoleId) {
  const council = isPlainObject(config.council) ? config.council : {};
  const name = seatRoleId.replace(/^councillor-/, '');
  const seats = Array.isArray(council.seats) ? council.seats : [];
  const seat = seats.find((entry) => isPlainObject(entry) && (entry.id === name || entry.name === name));
  /** @type {Record<string, unknown>} */
  const override = {};
  if (isPlainObject(seat)) {
    if (typeof seat.model === 'string') override.model = seat.model;
    if (typeof seat.provider === 'string' && typeof seat.model === 'string') {
      override.model = `${seat.provider}/${seat.model}`;
    }
    if (typeof seat.variant === 'string') override.variant = seat.variant;
    if (typeof seat.temperature === 'number') override.temperature = seat.temperature;
  }
  const presets = isPlainObject(council.presets) ? council.presets : {};
  if (presets[name] !== undefined && isPlainObject(presets[name])) {
    Object.assign(override, presets[name]);
  }
  return override;
}

/**
 * @param {string} roleId
 * @returns {string}
 */
function agentIdForRole(roleId) {
  return roleId.startsWith('councillor-') ? 'councillor' : roleId;
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function stringList(value) {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : [];
}

/**
 * @param {string[]} names
 * @returns {string[]}
 */
function negate(names) {
  return names.map((name) => `!${name}`);
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
