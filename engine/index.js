// Pure config engine entry point for the oh-my-opencode-slim port.
// Pipeline: parseJsonc -> validateConfig -> apply defaults -> resolvePresets
//           -> getEffectiveAgents.
// No DSH/Cordis imports and no patch-string compilation live here.

import { parseJsonc } from './jsonc.js';
import { validateConfig } from './schema.js';
import { getEffectiveAgents, resolvePresets } from './resolve.js';
import { ACP_AGENT_DEFAULTS, CONFIG_DEFAULTS, DEFAULT_CONFIG } from './defaults.js';

export { parseJsonc } from './jsonc.js';
export { validateConfig } from './schema.js';
export {
  applyListFilter,
  deepMerge,
  getEffectiveAgents,
  mergeAgentOverrides,
  resolvePresets,
} from './resolve.js';
export { resolvePromptPaths } from './prompts.js';
export { compilePatch } from './compile.js';
export {
  BASE_ROLE_IDS,
  COUNCIL_ROLE_ID,
  DEFAULT_ROLE_PLUGIN,
  MIN_COUNCIL_SEATS,
  PROTECTED_ROLES,
  SEAT_IDS,
  SEAT_ROLE_IDS,
  routeFromModel,
  roleToolName,
  customAgentIds,
} from './compile.js';
export {
  ACP_AGENT_DEFAULTS,
  CONFIG_DEFAULTS,
  DEFAULT_AGENT_DEFINITIONS,
  DEFAULT_CONFIG,
  DEFAULT_DISABLED_AGENTS,
  DEFAULT_MAX_SESSION_METADATA_ENTRIES,
} from './defaults.js';

/**
 * @typedef {{path: string, message: string}} ConfigIssue
 * @typedef {{
 *   valid: boolean,
 *   errors: ConfigIssue[],
 *   warnings: ConfigIssue[],
 *   resolvedConfig: Record<string, unknown>,
 *   effectiveAgents: Record<string, Record<string, unknown>>,
 * }} ResolvedConfig
 */

/**
 * Full resolution pipeline. Never throws for recoverable input: parse and
 * preset failures land in `errors` and the partial/empty results are returned
 * so callers can display them together.
 *
 * @param {string|object} rawText JSONC text, or an already-parsed object
 * @returns {ResolvedConfig}
 */
export function resolveConfig(rawText) {
  /** @type {ConfigIssue[]} */
  const errors = [];

  let parsed;
  if (typeof rawText === 'string') {
    try {
      parsed = parseJsonc(rawText);
    } catch (error) {
      return {
        valid: false,
        errors: [{ path: '', message: error instanceof Error ? error.message : String(error) }],
        warnings: [],
        resolvedConfig: {},
        effectiveAgents: {},
      };
    }
  } else if (rawText && typeof rawText === 'object' && !Array.isArray(rawText)) {
    parsed = rawText;
  } else {
    return {
      valid: false,
      errors: [{ path: '', message: `config must be a string or object, got ${rawText === null ? 'null' : typeof rawText}` }],
      warnings: [],
      resolvedConfig: {},
      effectiveAgents: {},
    };
  }

  const validation = validateConfig(parsed);
  errors.push(...validation.errors);

  /** @type {Record<string, unknown>} */
  const withDefaults = /** @type {Record<string, unknown>} */ (applyDefaults(parsed));

  /** @type {Record<string, Record<string, unknown>>} */
  let effectiveAgents = {};
  /** @type {Record<string, unknown>} */
  let presets = {};
  try {
    presets = resolvePresets(/** @type {{presets?: unknown}} */ (withDefaults));
  } catch (error) {
    errors.push({ path: 'presets', message: error instanceof Error ? error.message : String(error) });
  }

  if (errors.length === 0) {
    try {
      effectiveAgents = getEffectiveAgents(withDefaults);
    } catch (error) {
      errors.push({ path: 'preset', message: error instanceof Error ? error.message : String(error) });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings: validation.warnings,
    resolvedConfig: {
      ...withDefaults,
      ...(Object.keys(presets).length > 0 ? { presets } : {}),
    },
    effectiveAgents,
  };
}

/**
 * Fill nested defaults for keys the user omitted. Arrays and explicitly set
 * values are never overwritten.
 *
 * @param {Record<string, unknown>} config
 * @returns {Record<string, unknown>}
 */
export function applyDefaults(config) {
  /** @type {Record<string, unknown>} */
  const result = { ...config };

  for (const key of Object.keys(DEFAULT_CONFIG)) {
    const defaults = DEFAULT_CONFIG[key];
    const current = result[key];
    if (current === undefined || current === null) {
      result[key] = cloneValue(defaults);
      continue;
    }
    if (isPlainObject(current) && isPlainObject(defaults)) {
      result[key] = fillObject(defaults, current);
    }
  }

  // Per-ACP-agent defaults are merged into each declaration.
  if (isPlainObject(result.acpAgents)) {
    /** @type {Record<string, unknown>} */
    const acpAgents = {};
    for (const [name, entry] of Object.entries(result.acpAgents)) {
      acpAgents[name] = isPlainObject(entry) ? fillObject(ACP_AGENT_DEFAULTS, entry) : entry;
    }
    result.acpAgents = acpAgents;
  }

  return result;
}

/**
 * @param {Record<string, unknown>} defaults
 * @param {Record<string, unknown>} provided
 * @returns {Record<string, unknown>}
 */
function fillObject(defaults, provided) {
  /** @type {Record<string, unknown>} */
  const out = { ...provided };
  for (const key of Object.keys(defaults)) {
    const fallback = defaults[key];
    if (!(key in out) || out[key] === undefined || out[key] === null) {
      out[key] = cloneValue(fallback);
      continue;
    }
    if (isPlainObject(fallback) && isPlainObject(out[key])) {
      out[key] = fillObject(fallback, out[key]);
    }
  }
  return out;
}

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function cloneValue(value) {
  if (Array.isArray(value)) return value.map((entry) => cloneValue(entry));
  if (isPlainObject(value)) {
    /** @type {Record<string, unknown>} */
    const copy = {};
    for (const key of Object.keys(value)) copy[key] = cloneValue(value[key]);
    return copy;
  }
  return value;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
