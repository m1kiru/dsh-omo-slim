// preset/roles.js — one role-bound delegation tool per omo-slim specialist.
//
// The role rows themselves come from engine/compile.js (see preset/config.js):
// a row carries `config.definition` with the role id, the compiled persona and
// the compiled route policy, plus the flat knobs (`tools`, `deny`, `mcps`,
// `reasoningEffort`, `temperature`, `maxTokens`) that engine/compile.js
// validated. This module turns one such row into a mounted host tool.
//
// Why a wrapper instead of the stock plugin alone: the stock
// @deepseek-ai/dsh-tool-subagent registers one model-facing description for
// every instance, so the role tools would be indistinguishable. The wrapper
// reads `config.definition`, composes the role persona (with the machine-
// readable role marker the rest of the preset keys on), and delegates the
// lifecycle to the host's own `apply` through a patched context. The role's
// persona and tool surface are applied to the child scope by
// role-composition.js (0.2.1 rejects them in the tool config).

import { hostImport } from './bridge.js';
import { patchRoleTool, patchRoleSection } from './role-wording.js';
import { loadConfig, bindProfileContext, bundledCustomRoles } from './config.js';
import { PERSONAS } from './personas.js';
import { ROLE_IDS as FIXED_ROLE_IDS } from './role-ids.js';

/** Cordis plugin name. */
export const name = 'omds-role-subagent';
/** Services this wrapper needs; the rest belong to the stock implementation. */
export const inject = ['loader', 'tools', 'subagents', 'systemPrompt', 'sessionProjections'];

/** Prefix of the machine-readable role marker carried inside every role persona. */
export const ROLE_MARKER_PREFIX = 'dsh-omo-slim-role:';

/** Keys the host tool's own Config may accept; everything else stays local. */
const STOCK_KEYS = new Set([
  'provider', 'backgroundMode', 'maxDepth', 'maxConcurrent', 'timeoutMs',
  'agentOptions', 'toolName', 'enableRunInBackground',
]);

/** The role table: the preset's product surface, one entry per delegation tool. */
export const ROLE_TABLE = Object.freeze({
  explorer: Object.freeze({
    roleId: 'explorer',
    toolName: 'subagent_explorer',
    title: 'explorer',
    description: "Fast codebase search and pattern matching. Use for finding files, locating code patterns, and answering 'where is X?' questions.",
  }),
  oracle: Object.freeze({
    roleId: 'oracle',
    toolName: 'subagent_oracle',
    title: 'oracle',
    description: 'Strategic technical advisor. Use for architecture decisions, complex debugging, code review, simplification, and engineering guidance.',
  }),
  designer: Object.freeze({
    roleId: 'designer',
    toolName: 'subagent_designer',
    title: 'designer',
    description: 'UI/UX design, review, and implementation. Use for styling, responsive design, component architecture and visual polish.',
  }),
  fixer: Object.freeze({
    roleId: 'fixer',
    toolName: 'subagent_fixer',
    title: 'fixer',
    description: 'Fast implementation specialist. Receives complete context and task spec, executes code changes efficiently.',
  }),
  observer: Object.freeze({
    roleId: 'observer',
    toolName: 'subagent_observer',
    title: 'observer',
    description: 'Visual analysis. Use for interpreting images, screenshots, and diagrams - extracts structured observations without loading raw files into main context. Requires a vision-capable model.',
  }),
  'councillor-alpha': Object.freeze({
    roleId: 'councillor-alpha',
    toolName: 'subagent_councillor_alpha',
    title: 'councillor-alpha',
    seatName: 'alpha',
    // Permission ceiling: the user may narrow this list but never widen it.
    fixedAllow: Object.freeze(['read', 'glob', 'grep']),
    description: 'Read-only council seat alpha. Independently analyses the same question for a multi-model council; cannot write files, run shell commands, browse the network, or delegate.',
  }),
  'councillor-beta': Object.freeze({
    roleId: 'councillor-beta',
    toolName: 'subagent_councillor_beta',
    title: 'councillor-beta',
    seatName: 'beta',
    fixedAllow: Object.freeze(['read', 'glob', 'grep']),
    description: 'Read-only council seat beta. Independently analyses the same question for a multi-model council; cannot write files, run shell commands, browse the network, or delegate.',
  }),
  'councillor-gamma': Object.freeze({
    roleId: 'councillor-gamma',
    toolName: 'subagent_councillor_gamma',
    title: 'councillor-gamma',
    seatName: 'gamma',
    fixedAllow: Object.freeze(['read', 'glob', 'grep']),
    description: 'Read-only council seat gamma. Independently analyses the same question for a multi-model council; cannot write files, run shell commands, browse the network, or delegate.',
  }),
  'councillor-delta': Object.freeze({
    roleId: 'councillor-delta',
    toolName: 'subagent_councillor_delta',
    title: 'councillor-delta',
    seatName: 'delta',
    fixedAllow: Object.freeze(['read', 'glob', 'grep']),
    description: 'Read-only council seat delta. Independently analyses the same question for a multi-model council; cannot write files, run shell commands, browse the network, or delegate.',
  }),
  council: Object.freeze({
    roleId: 'council',
    toolName: 'subagent_council',
    title: 'council',
    seatName: 'council',
    // Tool-less by construction: any user tools/deny configuration is ignored.
    synthesisOnly: true,
    description: 'Council synthesizer. Receives the original question and the raw councillor replies and produces one structured council report. It has no tools and does not dispatch councillors.',
  }),
});

function isFixedRoleId(roleId) {
  return FIXED_ROLE_IDS.includes(roleId) || roleId === 'orchestrator' || roleId === 'councillor';
}

function roleDefinitionFromConfig(roleId, ctx) {
  if (typeof roleId !== 'string') return undefined;
  try {
    const loaded = loadConfig(ctx);
    const role = loaded.roles[roleId];
    const compiled = loaded.rows.find((entry) => entry.id === roleId)?.config?.definition;
    if (role && compiled?.custom === true) {
      return Object.freeze({
        roleId,
        toolName: compiled.toolName,
        title: roleId,
        description: compiled.description ?? roleId,
      });
    }
  } catch {
    // Fall through: the static shell still serves a bundled custom role when
    // the selected user document does not include it.
  }
  const bundled = bundledCustomRoles().find((entry) => entry.roleId === roleId);
  return bundled === undefined ? undefined : Object.freeze({
    roleId,
    toolName: bundled.toolName,
    title: roleId,
    description: bundled.description,
  });
}

/** Dynamic role facts from the effective package/user document. */
export function roleDefinition(roleId, ctx) {
  if (typeof roleId !== 'string') return undefined;
  return isFixedRoleId(roleId) ? ROLE_TABLE[roleId] : roleDefinitionFromConfig(roleId, ctx);
}

function customRoleIds(ctx) {
  let loadedIds = [];
  try {
    const loaded = loadConfig(ctx);
    loadedIds = loaded.rows.filter((row) => row.config?.definition?.custom === true).map((row) => row.id);
  } catch {
    // Static shells remain available if a live user document is temporarily
    // unreadable; the next request can still use the bundled role definition.
  }
  return [...new Set([...bundledCustomRoles().map((entry) => entry.roleId), ...loadedIds])];
}

/** Every role id, including config-defined agents, in mount order. */
export function roleIds(ctx) {
  const custom = customRoleIds(ctx);
  return [...Object.keys(ROLE_TABLE).filter((id) => !custom.includes(id)), ...custom];
}

/**
 * One line per mounted role, used by the startup notice and the settings report.
 */
export function advertisedRoles() {
  return roleIds().map((roleId) => {
    const row = roleDefinition(roleId);
    let resolved;
    try {
      resolved = loadConfig().roles[roleId] ?? {};
    } catch {
      resolved = {};
    }
    const flag = resolved.enabled === false ? ' (disabled)' : '';
    return row.toolName + ' <- ' + row.title + flag;
  }).join('; ');
}

/**
 * The static persona body for a role: the live one from the effective config,
 * else a shipped roster persona, else the bundled custom-agent prompt. A
 * config-defined agent mounted as a static shell has no roster persona, and an
 * active user document without that agent still has to produce a usable child.
 * @param roleId
 * @param roleConfig - one role entry from the merged configuration.
 * @returns the body text, or undefined when the role has none.
 */
export function rolePersonaBody(roleId, roleConfig = {}) {
  if (text(roleConfig.persona)) return roleConfig.persona;
  if (text(PERSONAS[roleId])) return PERSONAS[roleId];
  return bundledCustomRoles().find((entry) => entry.roleId === roleId)?.persona;
}

function text(value) {
  return typeof value === 'string' && value.length > 0;
}

function joinSections(parts) {
  return parts.filter((part) => text(part)).join('\n\n');
}

/**
 * The one tool filter every path must use: `resolveRole` for the delegation
 * request and role-composition.js for the child's scope.
 *
 * Precedence: a synthesis-only role is always `{ allow: [] }`; a role with a
 * `fixedAllow` ceiling can only be narrowed by the user's `tools` list and the
 * row `definition.allow` (intersection), never widened; other roles keep the
 * historical behavior. `deny` is the union of row and user lists and wins.
 */
export function effectiveRoleFilter(roleId, roleConfig = {}, definition = {}) {
  const row = roleDefinition(roleId) ?? {};
  if (row.synthesisOnly === true) return { allow: [] };
  const arrayOf = (value) => (Array.isArray(value) && value.length > 0 ? value : undefined);
  const userAllow = arrayOf(roleConfig.tools);
  const rowAllow = arrayOf(definition.allow);
  let allow;
  if (Array.isArray(row.fixedAllow)) {
    allow = row.fixedAllow.filter((entry) =>
      (userAllow === undefined || userAllow.includes(entry)) && (rowAllow === undefined || rowAllow.includes(entry)));
  } else {
    allow = userAllow ?? rowAllow;
  }
  const deny = [...new Set([
    ...(Array.isArray(definition.deny) ? definition.deny : []),
    ...(Array.isArray(roleConfig.deny) ? roleConfig.deny : []),
  ])];
  if (allow === undefined && deny.length === 0) return undefined;
  return {
    ...(allow === undefined ? {} : { allow: [...allow] }),
    ...(deny.length === 0 ? {} : { deny }),
  };
}

/**
 * Whether the plugin shape is a constructor-based Cordis plugin (class).
 */
function isClass(value) {
  return typeof value === 'function' && /^class[\s{]/.test(Function.prototype.toString.call(value));
}

/** Human line for one role, used in diagnostics. */
export function describeRole(row, roleConfig) {
  const model = roleConfig?.model ?? 'inherited';
  const effort = roleConfig?.effort ?? 'adapter default';
  return row.title + ' -> ' + row.toolName + ' [' + model + ' / ' + effort + ']';
}

/**
 * Compose the child persona: the role marker first (so it survives any later
 * truncation), then the role body, then the user's append and the row persona.
 */
export function composeRolePersona(roleId, body, personaAppend, rowPersona) {
  return joinSections([
    'Internal role id: ' + ROLE_MARKER_PREFIX + roleId + '.',
    body,
    personaAppend,
    rowPersona,
  ]);
}

/** Separator between the role id and the model-authored task description. */
export const ROLE_LABEL_SEPARATOR = ' · ';

/**
 * The role id carried by a delegation label, or undefined.
 */
export function roleIdFromLabel(label) {
  if (!text(label)) return undefined;
  const at = label.indexOf(ROLE_LABEL_SEPARATOR);
  if (at <= 0) return undefined;
  const candidate = label.slice(0, at);
  return roleDefinition(candidate) === undefined ? undefined : candidate;
}

/**
 * Read a `subagent/descriptor` event out of a session event list and return the
 * role id it carries, or undefined.
 */
export function roleIdFromEvents(events) {
  if (!Array.isArray(events)) return undefined;
  for (const event of events) {
    if (!event || event.type !== 'subagent/descriptor') continue;
    const fromLabel = roleIdFromLabel(event.data?.label);
    if (fromLabel !== undefined) return fromLabel;
    const persona = event.data?.persona;
    if (!text(persona)) continue;
    const at = persona.indexOf(ROLE_MARKER_PREFIX);
    if (at < 0) continue;
    const tail = persona.slice(at + ROLE_MARKER_PREFIX.length);
    const match = /^[a-z][a-z0-9_-]*/.exec(tail);
    if (match !== null && roleDefinition(match[0]) !== undefined) return match[0];
  }
  return undefined;
}

/**
 * The role a running session belongs to, or undefined for the orchestrator.
 */
export function roleIdForAgent(agent) {
  const options = agent?.options;
  if (options !== null && options !== undefined && typeof options === 'object') {
    const declared = options.dshRoleId;
    if (text(declared) && roleDefinition(declared) !== undefined) return declared;
  }
  const session = agent?.session;
  const events = typeof session?.ownEvents === 'function' ? session.ownEvents()
    : typeof session?.snapshotEvents === 'function' ? session.snapshotEvents(session.inheritedEventCount ?? 0)
    : session?.events;
  return roleIdFromEvents(events);
}

/**
 * True when a live agent is a delegated child rather than the orchestrator.
 */
export function isSubagent(agent) {
  const header = agent?.session?.header;
  if (header !== null && header !== undefined) {
    if (header.origin === 'subagent') return true;
    if (typeof header.delegationDepth === 'number' && header.delegationDepth > 0) return true;
  }
  const options = agent?.options;
  if (options !== null && options !== undefined && typeof options === 'object') {
    if (typeof options.subagentDepth === 'number') return true;
    if (typeof options.dshRoleId === 'string') return true;
  }
  return false;
}

/**
 * The stock-shaped config handed to the host's own tool-subagent `apply`.
 *
 * Compiled rows carry both host keys (`provider`, `backgroundMode`, `maxDepth`)
 * and role facts (`model`, `tools`, `mcps`, `persona`, `definition`). Only the
 * host keys and the derived `agentOptions` cross the boundary; the role facts
 * are applied by this module and role-composition.js.
 *
 * @returns the config for the host implementation.
 */
export function stockConfig(config, context) {
  const source = config ?? {};
  const stock = {};
  for (const key of Object.keys(source)) {
    if (STOCK_KEYS.has(key)) stock[key] = source[key];
  }
  stock.toolName = context.toolName;
  const agentOptions = Object.keys(context.agentOptions ?? {}).length > 0
    ? context.agentOptions
    : stock.agentOptions;
  if (agentOptions !== undefined) stock.agentOptions = agentOptions;
  return stock;
}

/**
 * The resolved per-role request shape, derived from the compiled row.
 * @param config - the raw row config (`config` of a compiled row).
 */
export function resolveRole(config, ctx) {
  if (config === null || config === undefined || typeof config !== 'object') {
    throw new Error('dsh-omo-slim: a role row needs a config object with a `definition`');
  }
  const definition = config.definition ?? {};
  const row = roleDefinition(definition.roleId, ctx);
  if (row === undefined) {
    throw new Error('dsh-omo-slim: unknown role "' + String(definition.roleId) + '"; known roles: ' + roleIds(ctx).join(', '));
  }
  let live = {};
  try {
    live = loadConfig(ctx).roles[row.roleId] ?? {};
  } catch {
    live = {};
  }

  // A route is provider AND model, or neither. `definition.route` is the
  // compiled route; a role resolved from the effective config alone (the card,
  // the settings report, tests) has the route on its live role entry. A half
  // route is dropped in both directions: pairing the host's other half would
  // cross providers. `inheritModelFrom: 'session'` compiles to no route, so the
  // child follows the delegating session and subagent-roles re-reads it.
  const inherited = definition.inheritModelFrom;
  let route = definition.route;
  if (route === undefined && text(live.provider) && text(live.model)) {
    route = { provider: live.provider, model: live.model };
  }
  if (inherited === 'session' || route === undefined || !text(route.provider) || !text(route.model)) {
    route = undefined;
  }
  const agentOptions = {};
  if (route !== undefined && inherited !== 'session') {
    agentOptions.provider = route.provider;
    agentOptions.model = route.model;
  }
  // On an inherited route the effort is applied per request by
  // subagent-roles: forwarding it at spawn would make a new main model without
  // that level reject the delegation before the fallback can run.
  if (agentOptions.model !== undefined) {
    const effort = config.reasoningEffort ?? live.effort;
    if (text(effort) && effort !== 'none') agentOptions.reasoningEffort = effort;
    const maxTokens = config.maxTokens ?? live.maxTokens;
    if (typeof maxTokens === 'number') agentOptions.maxTokens = maxTokens;
  }

  const persona = composeRolePersona(
    row.roleId,
    // A statically mounted custom role carries the bundled body as a mount-time
    // snapshot, so a live prompt override must win over it; a compiled roster
    // row's definition persona already IS the live value.
    rolePersonaBody(row.roleId, {
      persona: definition.custom === true
        ? (live.persona ?? definition.persona)
        : (definition.persona ?? live.persona),
    }),
    live.personaAppend ?? config.personaAppend,
    undefined,
  );
  // Row-level settings are the definition's, but a caller that passes only a
  // definition (tests, previews) must keep the shipped role settings: an
  // explicit `undefined` would clobber the effective config's deny/tools list.
  const roleConfig = {
    ...live,
    ...(config.tools === undefined ? {} : { tools: config.tools }),
    ...(config.deny === undefined ? {} : { deny: config.deny }),
    ...(config.mcps === undefined ? {} : { mcps: config.mcps }),
  };
  const toolFilter = effectiveRoleFilter(row.roleId, roleConfig, definition);
  return {
    row,
    roleId: row.roleId,
    toolName: row.toolName,
    description: row.description,
    enabled: live.enabled !== false,
    persona,
    agentOptions,
    toolFilter,
    mcps: Array.isArray(config.mcps) ? config.mcps : [],
    stock: stockConfig(config, { agentOptions, persona, toolFilter, toolName: row.toolName }),
    config,
  };
}

/** Narrow a filter to names the child scope can restrict. */
export function fitFilterToKnown(filter, known) {
  if (filter === undefined || known === undefined) return filter;
  const names = new Set(known);
  return { ...(filter.allow === undefined ? {} : { allow: filter.allow.filter(name => names.has(name)) }), ...(filter.deny === undefined ? {} : { deny: filter.deny.filter(name => names.has(name)) }) };
}

export function patchedContext(ctx, seen, wanted, agents = new WeakMap()) {
  const wrapAgent = (agent) => {
    if (!agent || typeof agent !== 'object') return agent;
    if (!agents.has(agent)) agents.set(agent, new Proxy(agent, {
      get(target, property, receiver) {
        return property === 'ctx' ? patchedContext(target.ctx, seen, wanted, agents) : Reflect.get(target, property, receiver);
      },
    }));
    return agents.get(agent);
  };
  const runtime = typeof ctx.get === 'function' ? ctx.get('tools') : ctx.tools;
  if (runtime === undefined || runtime === null) return ctx;
  const wordingOptions = () => {
    const config = wanted.stock ?? wanted.config ?? {};
    const subagents = config.provider === undefined ? undefined : (typeof ctx.get === 'function' ? ctx.get('subagents') : ctx.subagents);
    return { ...config, toolName: wanted.toolName, description: wanted.description,
      mcps: wanted.mcps ?? [],
      schedulable: seen.schedulable,
      inheritsParentContext: subagents?.getProvider?.(config.provider)?.inheritsParentContext === true,
    };
  };
  const promptProxy = service => !service || typeof service !== 'object' ? service : new Proxy(service, {
    get(target, property) {
      if (property === 'section') return section => target.section(patchRoleSection(section, wordingOptions()));
      const value = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const wrapper = {
    get(target, property, receiver) {
      if (property !== 'register') {
        const value = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return (definition) => {
        const tool = definition;
        if (tool === null || tool === undefined || typeof tool !== 'object' || tool.name !== wanted.toolName) {
          return Reflect.apply(target.register, target, [definition]);
        }
        seen.patched = true;
        // Shape fact used by the wording: 0.2.0 exposes run_in_background,
        // 0.2.1 does not. No version branch is needed anywhere else.
        seen.schedulable = Boolean(tool.parameters && 'run_in_background' in tool.parameters);
        const patched = patchRoleTool(tool, wordingOptions());
        // The role id must survive into `subagent/descriptor.label`: it is the
        // single identity signal that works for a live child and a cold resume
        // alike (agent/created reads the descriptor before the first request).
        const withRoleLabel = (args) => {
          if (!args || typeof args !== 'object' || typeof args.description !== 'string' || !text(wanted.roleId)) return args;
          const prefix = wanted.roleId + ROLE_LABEL_SEPARATOR;
          return args.description.startsWith(prefix) ? args : { ...args, description: prefix + args.description };
        };
        return Reflect.apply(target.register, target, [{ ...patched,
          execute: (args, exec) => tool.execute(withRoleLabel(args), exec),
        }]);
      };
    },
  };
  return new Proxy(ctx, {
    get(target, property, receiver) {
      if (property === 'tools') return new Proxy(runtime, wrapper);
      if (property === 'systemPrompt') return promptProxy(target.get?.('systemPrompt') ?? target.systemPrompt);
      if (property === 'inject') return (dependencies, callback) => target.inject(dependencies,
        (scope, config) => callback(patchedContext(scope, seen, wanted, agents), config));
      if (property === 'get') return (serviceName, ...args) => {
        const service = target.get(serviceName, ...args);
        if (serviceName === 'systemPrompt') return promptProxy(service);
        if (serviceName === 'tools') return !service || typeof service !== 'object' ? service : new Proxy(service, wrapper);
        if (serviceName !== 'agents' || !service) return service;
        return new Proxy(service, {
          get(registry, key) {
            if (key === 'list') return (...listArgs) => registry.list(...listArgs).map(wrapAgent);
            const value = Reflect.get(registry, key);
            return typeof value === 'function' ? value.bind(registry) : value;
          },
        });
      };
      if (property === 'on') return (event, callback, ...args) => target.on(event,
        event === 'agent/created' || event === 'agent/disposed'
          ? function (payload, ...rest) { return callback.call(this, { ...payload, agent: wrapAgent(payload.agent) }, ...rest); }
          : callback, ...args);
      try {
        return Reflect.get(target, property, receiver);
      } catch (error) {
        // The stock implementation reads services this wrapper has no reason to
        // declare (llm, sessions, agents, subagentModelSelection).
        const service = typeof target.get === 'function' ? target.get(property) : undefined;
        if (service !== undefined) return service;
        throw error;
      }
    },
  });
}

/** Import the host's own tool-subagent implementation through the host loader. */
async function loadStock(ctx) {
  const host = await hostImport(ctx, '@deepseek-ai/dsh-tool-subagent');
  if (host === null || host === undefined || typeof host.apply !== 'function') {
    throw new Error('dsh-omo-slim: the host does not expose @deepseek-ai/dsh-tool-subagent/apply; this DSH build is not supported by preset roles');
  }
  return host;
}

/**
 * The Cordis plugin returned by this module for one role row.
 */
export function createRolePlugin(rawConfig) {
  return {
    name,
    inject,
    async apply(ctx) {
      bindProfileContext(ctx, rawConfig.profileId);
      const role = resolveRole(rawConfig, ctx);
      if (!role.enabled) {
        ctx.logger?.info?.('dsh-omo-slim: role "' + role.roleId + '" is disabled by configuration; its tool is not mounted');
        return;
      }
      const stock = await loadStock(ctx);
      const seen = { patched: false };
      await ctx.plugin({
        name: stock.name,
        inject: stock.inject,
        apply(stockCtx) {
          const scoped = patchedContext(stockCtx, seen, role);
          if (isClass(stock)) return new stock(scoped, role.stock);
          return stock.apply(scoped, role.stock, undefined);
        },
      });
      if (!seen.patched) {
        // Fail closed. The label prefix this wrapper writes before delegating is
        // the ONLY runtime signal role-composition has to identify a child; a
        // tool that registered through a path the wrapper could not intercept
        // would create children with no label.
        throw new Error('dsh-omo-slim: the host did not register "' + role.toolName + '" through the intercepted path; refusing to mount an unlabelled role tool (a child created by it would bypass the role restriction)');
      }
    },
  };
}

/** Cordis entry point: the plugin object for this row's config. */
export function apply(ctx, config) {
  const plugin = createRolePlugin(config);
  return ctx.plugin(plugin, config);
}
