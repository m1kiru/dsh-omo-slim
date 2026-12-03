// Preset resolution and agent merging for oh-my-opencode-slim configs.
// Pure functions: no filesystem or host access.

/**
 * Deep-merge two plain values. Objects merge recursively; arrays and scalars
 * from `override` replace what `base` had.
 *
 * @template T
 * @param {T} base
 * @param {unknown} override
 * @returns {T}
 */
export function deepMerge(base, override) {
  if (override === undefined) return clone(base);
  if (!isPlainObject(base) || !isPlainObject(override)) return clone(override);

  /** @type {Record<string, unknown>} */
  const result = {};
  for (const key of Object.keys(base)) result[key] = clone(base[key]);
  for (const key of Object.keys(override)) {
    result[key] = key in result ? deepMerge(result[key], override[key]) : clone(override[key]);
  }
  return /** @type {T} */ (result);
}

/**
 * Merge an agent override onto a base agent definition. Same rules as
 * deepMerge: nested objects merge, top-level arrays replace whole.
 *
 * `inheritModelFrom` is an explicit inheritance policy, not a route: an
 * override that declares it clears the lower layer's model, variant and
 * provider so the inherited route cannot compete with the directive. When the
 * override pins a model while the base was inheriting, the explicit model wins
 * and the stale directive is removed.
 *
 * @param {Record<string, unknown>|undefined} base
 * @param {Record<string, unknown>|undefined} override
 * @returns {Record<string, unknown>}
 */
export function mergeAgentOverrides(base, override) {
  const left = isPlainObject(base) ? base : {};
  const right = isPlainObject(override) ? override : {};
  const merged = /** @type {Record<string, unknown>} */ (deepMerge(left, right));

  const inherit = right.inheritModelFrom;
  if (inherit === 'session' || inherit === 'orchestrator') {
    delete merged.model;
    delete merged.variant;
    delete merged.provider;
  } else if (left.inheritModelFrom !== undefined && ('model' in right || 'variant' in right)) {
    delete merged.inheritModelFrom;
  }

  return merged;
}

/**
 * list-filter semantics shared by mcps, skills and multiplexer agents:
 *   ["*"]          every item
 *   ["!x"]         every item except x
 *   ["a", "b"]     only a and b
 *   ["*", "!x"]    every item except x
 *   ["a", "!b"]    only a, minus b (removal wins)
 * An empty filter matches nothing. An exclusion-only filter starts from the
 * entire input list before removals.
 *
 * @param {ReadonlyArray<string>} items
 * @param {ReadonlyArray<string>|undefined|null} filter
 * @returns {string[]}
 */
export function applyListFilter(items, filter) {
  const source = Array.isArray(items) ? items.slice() : [];
  if (!Array.isArray(filter)) return source;

  const includes = [];
  const excludes = new Set();
  let wildcard = false;

  for (const entry of filter) {
    if (typeof entry !== 'string') continue;
    if (entry === '*') {
      wildcard = true;
      continue;
    }
    if (entry.startsWith('!')) {
      if (entry.length > 1) excludes.add(entry.slice(1));
      continue;
    }
    if (entry.length > 0) includes.push(entry);
  }

  // A filter made only of exclusions means "everything except"; a filter with
  // positive entries selects those. Both combine with the wildcard rule.
  // An empty filter is an explicit "nothing", not "everything".
  if (!wildcard && includes.length === 0 && excludes.size === 0) return [];
  const selectAll = wildcard || includes.length === 0;
  const selected = selectAll ? source : source.filter((item) => includes.includes(item));
  if (excludes.size === 0) return selected;
  return selected.filter((item) => !excludes.has(item));
}

/**
 * Normalise a preset declaration. Upstream accepts two shapes:
 *   { extends?, agents: {...}, marketplace? }
 *   { <agentName>: {...}, ... }        (legacy: the object is the agent map)
 *
 * @param {unknown} preset
 * @param {string} name
 * @returns {{extends: string[], agents: Record<string, unknown>, marketplace?: unknown}}
 */
function normalizePreset(preset, name) {
  if (!isPlainObject(preset)) {
    throw presetError('PRESET_INVALID', `preset "${name}" must be an object, got ${describeType(preset)}`);
  }

  const hasWrapperKeys = 'extends' in preset || 'agents' in preset || 'marketplace' in preset;
  if (!hasWrapperKeys) {
    return { extends: [], agents: { ...preset } };
  }

  const rawExtends = preset.extends;
  let parents = [];
  if (typeof rawExtends === 'string') {
    parents = [rawExtends];
  } else if (Array.isArray(rawExtends)) {
    parents = rawExtends.filter((entry) => typeof entry === 'string');
  } else if (rawExtends !== undefined && rawExtends !== null) {
    throw presetError(
      'PRESET_INVALID_EXTENDS',
      `preset "${name}" has an invalid extends (${describeType(rawExtends)}); expected string or string[]`,
    );
  }

  const agents = isPlainObject(preset.agents) ? preset.agents : {};
  /** @type {{extends: string[], agents: Record<string, unknown>, marketplace?: unknown}} */
  const normalized = { extends: parents, agents: /** @type {Record<string, unknown>} */ (agents) };
  if (preset.marketplace !== undefined) normalized.marketplace = preset.marketplace;
  return normalized;
}

/**
 * Resolve every preset's `extends` chain into a flat definition.
 * Missing parents and cycles throw descriptive errors.
 *
 * @param {{presets?: unknown}} config
 * @returns {Record<string, {agents: Record<string, unknown>, marketplace?: unknown}>}
 */
export function resolvePresets(config) {
  const rawPresets = isPlainObject(config) && isPlainObject(config.presets) ? config.presets : {};
  /** @type {Record<string, {agents: Record<string, unknown>, marketplace?: unknown}>} */
  const resolved = {};
  /** @type {string[]} */
  const stack = [];

  /**
   * @param {string} name
   * @returns {{agents: Record<string, unknown>, marketplace?: unknown}}
   */
  function resolveOne(name) {
    if (Object.prototype.hasOwnProperty.call(resolved, name)) return resolved[name];

    const cycleAt = stack.indexOf(name);
    if (cycleAt !== -1) {
      const cycle = [...stack.slice(cycleAt), name].join(' -> ');
      throw presetError('PRESET_CYCLE', `preset cycle detected: ${cycle}`);
    }

    if (!Object.prototype.hasOwnProperty.call(rawPresets, name)) {
      throw presetError('PRESET_MISSING_PARENT', `preset "${name}" does not exist`);
    }

    stack.push(name);
    let merged = { agents: {} };
    let normalized;
    try {
      normalized = normalizePreset(rawPresets[name], name);
      for (const parent of normalized.extends) {
        if (!Object.prototype.hasOwnProperty.call(rawPresets, parent)) {
          throw presetError(
            'PRESET_MISSING_PARENT',
            `preset "${name}" extends missing preset "${parent}"`,
          );
        }
        const parentResolved = resolveOne(parent);
        merged = {
          agents: mergeAgentMap(merged.agents, parentResolved.agents),
          ...(merged.marketplace !== undefined ? { marketplace: merged.marketplace } : {}),
        };
        if (parentResolved.marketplace !== undefined) {
          merged.marketplace = mergeMarketplace(merged.marketplace, parentResolved.marketplace);
        }
      }
      merged = {
        agents: mergeAgentMap(merged.agents, normalized.agents),
        ...(merged.marketplace !== undefined ? { marketplace: merged.marketplace } : {}),
      };
      if (normalized.marketplace !== undefined) {
        merged.marketplace = mergeMarketplace(merged.marketplace, normalized.marketplace);
      }
    } finally {
      stack.pop();
    }

    resolved[name] = merged;
    return merged;
  }

  for (const name of Object.keys(rawPresets)) resolveOne(name);
  return resolved;
}

/**
 * Merge two agent maps agent-by-agent (not a whole-object replace).
 *
 * @param {Record<string, unknown>} base
 * @param {Record<string, unknown>} override
 * @returns {Record<string, unknown>}
 */
function mergeAgentMap(base, override) {
  /** @type {Record<string, unknown>} */
  const result = { ...base };
  for (const name of Object.keys(override)) {
    result[name] = mergeAgentOverrides(
      /** @type {Record<string, unknown>|undefined} */ (result[name]),
      /** @type {Record<string, unknown>|undefined} */ (override[name]),
    );
  }
  return result;
}

/**
 * Marketplace merge honours agents_add / agents_remove directives.
 *
 * @param {unknown} base
 * @param {unknown} override
 * @returns {unknown}
 */
function mergeMarketplace(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) return deepMerge(base, override);
  const { agents_add: added, agents_remove: removed, ...rest } = override;
  const merged = /** @type {Record<string, unknown>} */ (deepMerge(base, rest));

  if (Array.isArray(added) || Array.isArray(removed)) {
    const current = Array.isArray(merged.agents) ? merged.agents.slice() : [];
    const withAdds = Array.isArray(added) ? dedupe([...current, ...added]) : dedupe(current);
    merged.agents = Array.isArray(removed)
      ? withAdds.filter((entry) => !removed.includes(entry))
      : withAdds;
  }
  return merged;
}

/**
 * Resolve the active preset and layer root `agents.<name>` overrides on top.
 *
 * @param {{preset?: unknown, presets?: unknown, agents?: unknown}} config
 * @returns {Record<string, Record<string, unknown>>}
 */
export function getEffectiveAgents(config) {
  const cfg = isPlainObject(config) ? config : {};
  const presetName = typeof cfg.preset === 'string' && cfg.preset.length > 0 ? cfg.preset : null;

  let agents = {};
  if (presetName !== null) {
    if (!isPlainObject(cfg.presets) || !Object.prototype.hasOwnProperty.call(cfg.presets, presetName)) {
      throw presetError(
        'PRESET_MISSING',
        `active preset "${presetName}" is not defined under "presets"`,
      );
    }
    agents = resolvePresets(cfg)[presetName].agents;
  }

  const rootAgents = isPlainObject(cfg.agents) ? cfg.agents : {};
  return /** @type {Record<string, Record<string, unknown>>} */ (mergeAgentMap(agents, rootAgents));
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function clone(value) {
  if (Array.isArray(value)) return value.map((entry) => clone(entry));
  if (isPlainObject(value)) {
    /** @type {Record<string, unknown>} */
    const copy = {};
    for (const key of Object.keys(value)) copy[key] = clone(value[key]);
    return copy;
  }
  return value;
}

/**
 * @param {string[]} values
 * @returns {string[]}
 */
function dedupe(values) {
  return [...new Set(values)];
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function describeType(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * @param {string} code
 * @param {string} message
 * @returns {Error & {code: string}}
 */
function presetError(code, message) {
  const error = /** @type {Error & {code: string}} */ (new Error(message));
  error.code = code;
  return error;
}
