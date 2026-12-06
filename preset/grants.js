// grants.js - omo-slim capability lists on DSH tools: `mcps`, `skills` and
// `permission`. Dependency-free; role-composition.js installs the result on a
// child and on the top-level agent.
//
// List syntax is upstream's (config/list-filter.ts): a plain entry allows,
// "!name" denies, "*" covers every name and "!*" denies everything.

/** Whether one name passes an omo-slim allow/deny list. */
export function listAllows(list, name) {
  const items = Array.isArray(list) ? list.filter((item) => typeof item === 'string') : [];
  const deny = items.filter((item) => item.startsWith('!')).map((item) => item.slice(1));
  if (deny.includes('*') || deny.includes(name)) return false;
  return items.includes('*') || items.includes(name);
}

/** Whether the list can allow anything at all. */
export function listAllowsSomething(list) {
  const items = Array.isArray(list) ? list : [];
  return !items.includes('!*') && items.some((item) => typeof item === 'string' && !item.startsWith('!'));
}

function mcpServerOf(toolName, servers) {
  if (!toolName.startsWith('mcp__')) return undefined;
  const rest = toolName.slice('mcp__'.length);
  // Server names may contain "__", so a known name wins over the first split.
  return servers.find((server) => rest.startsWith(server + '__')) ?? rest.split('__')[0];
}

/** OpenCode permission names and the DSH tools they cover. */
const PERMISSION_TOOLS = {
  edit: ['edit', 'write', 'apply_patch'],
  shell: ['bash', 'pwsh'],
  bash: ['bash', 'pwsh'],
  webfetch: ['web_fetch'],
  websearch: ['web_search'],
  subagent: ['subagent', 'subagent_fork'],
};

/** Expand OpenCode permission keys to DSH tool names; "*" and DSH names pass through. */
export function expandPermission(permission) {
  const out = {};
  for (const [key, value] of Object.entries(permission ?? {})) {
    if (typeof value !== 'string') continue;
    for (const name of PERMISSION_TOOLS[key] ?? [key]) out[name] = value;
  }
  return out;
}

/**
 * Build the decision for one agent.
 * @param facts - { label, mcps?, disabledMcps?, skills?, permission? }; an
 *   absent list leaves that surface unrestricted.
 * @returns (toolName, args) => denial reason, or undefined when allowed.
 */
export function toolDecision({ label, mcps, disabledMcps = [], skills, permission: rawPermission }) {
  const permission = rawPermission === undefined ? undefined : expandPermission(rawPermission);
  return (toolName, args) => {
    if (permission !== undefined && (permission[toolName] ?? permission['*']) === 'deny') {
      return label + ' has no permission for the tool ' + toolName;
    }
    if (mcps !== undefined) {
      const named = [...(mcps ?? []), ...disabledMcps].filter((item) => !item.startsWith('!') && item !== '*');
      const server = mcpServerOf(toolName, named);
      if (server !== undefined && (disabledMcps.includes(server) || !listAllows(mcps, server))) {
        return label + ' is not granted the MCP tool ' + toolName;
      }
    }
    if (skills !== undefined && toolName === 'skill' && typeof args?.name === 'string' && !listAllows(skills, args.name)) {
      return label + ' is not granted the skill ' + args.name;
    }
    return undefined;
  };
}

/**
 * Enforce the decision on exactly one agent: a guard for execution, and a
 * restriction that hides denied tools from the model. MCP servers connect
 * whenever they connect, so hiding is repeated on every tool change.
 * @returns whether anything was installed.
 */
export function installGrants(agent, tools, facts, scope) {
  if (facts.mcps === undefined && facts.skills === undefined && facts.permission === undefined) return false;
  const decide = toolDecision(facts);
  tools.guard((exec) => {
    // Guards are inherited along the scope chain; these grants are one agent's.
    if (exec.agent !== undefined && exec.agent !== agent) return undefined;
    return decide(exec.name, exec.arguments);
  });
  const hidden = new Set();
  let busy = false;
  const hide = () => {
    if (busy || typeof tools.getAll !== 'function') return;
    const names = [...new Set(tools.getAll(scope).map((tool) => tool.name))]
      .filter((name) => !hidden.has(name) && name !== 'run_code' && decide(name, undefined) !== undefined);
    if (!names.length) return;
    names.forEach((name) => hidden.add(name));
    busy = true;
    try {
      tools.restrict({ deny: names });
    } finally {
      busy = false;
    }
  };
  hide();
  agent.ctx.on?.('tools/change', hide);
  return true;
}
