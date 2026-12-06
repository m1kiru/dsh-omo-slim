// Manual validator for the oh-my-opencode-slim config surface.
// The upstream package uses Zod; this engine has no dependencies, so the
// checks below mirror the published schema.json by hand.
//
// Contract: validateConfig() never throws. It returns
//   { valid, errors: [{path, message}], warnings: [{path, message}] }
// Unknown keys are warnings, never errors.

const AGENT_OVERRIDE_KEYS = new Set([
  'model',
  'inheritModelFrom',
  'temperature',
  'maxTokens',
  'variant',
  'skills',
  'skills_add',
  'skills_remove',
  'skills_include_local',
  'mcps',
  'prompt',
  'orchestratorPrompt',
  'options',
  'displayName',
  'color',
  'description',
  'permission',
  'enabled',
  'tools',
  'deny',
  'effort',
]);

const MULTIPLEXER_TYPES = ['auto', 'tmux', 'zellij', 'herdr', 'kitty', 'wezterm', 'orca', 'cmux-tui', 'none'];
const MULTIPLEXER_LAYOUTS = ['main-horizontal', 'main-vertical', 'tiled', 'even-horizontal', 'even-vertical'];
const MULTIPLEXER_VIEWERS = ['tui', 'mini'];
const HOOK_NAMES = [
  'phase-reminder',
  'foreground-fallback',
  'deepwork-goal',
  'chat-headers',
  'cache-monitor',
  'tool-loop-guard',
  'search-path-guard',
  'absolute-path-rescue',
  'apply-patch',
  'council-inject',
  'output-retention',
  'cache-lifecycle',
  'quota-probe',
];
const COMMAND_NAMES = ['implement', 'interview', 'deepwork', 'reflect', 'preset', 'killall', 'subagent'];
const COMPANION_POSITIONS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
const COMPANION_SIZES = ['small', 'medium', 'large'];
const COMPANION_GIF_PACKS = ['default'];
const COMPANION_LOOP_STYLES = ['classic', 'smooth'];
const ACP_PERMISSION_MODES = ['ask', 'allow', 'reject'];
const INHERIT_MODEL_FROM = ['session', 'orchestrator'];

/** Top-level keys recognised by the schema, with their broad expected type. */
const TOP_LEVEL_KINDS = {
  preset: 'string',
  setDefaultAgent: 'boolean',
  sessionPresetRouting: 'boolean',
  replaceBuiltinSubagents: 'boolean',
  questionTimeoutMs: 'number',
  tui: 'boolean',
  compactSidebar: 'boolean',
  sidebarShowHiddenAgents: 'boolean',
  sidebar: 'boolean',
  liveConfigRefresh: 'boolean',
  stripOrchestratorModel: 'boolean',
  autoUpdate: 'boolean',
  presets: 'object',
  agents: 'object',
  disabled_agents: 'array',
  image_routing: 'enum',
  disabled_mcps: 'array',
  disabled_tools: 'array',
  disabled_skills: 'array',
  disabled_hooks: 'array',
  disabled_commands: 'array',
  multiplexer: 'object',
  interview: 'object',
  backgroundJobs: 'object',
  fallback: 'object',
  council: 'object',
  companion: 'object',
  webfetch: 'any',
  acpAgents: 'object',
  marketplace: 'marketplace',
  tmux: 'any',
  mcpServers: 'mcpServers',
  dcp: 'object',
};

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function typeName(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * Schema path joiner that keeps array indices readable.
 *
 * @param {string} parent
 * @param {string|number} child
 * @returns {string}
 */
function path(parent, child) {
  if (parent === '') return String(child);
  return `${parent}.${child}`;
}

/**
 * Validate a config object against the oh-my-opencode-slim schema subset.
 *
 * @param {unknown} obj
 * @returns {{
 *   valid: boolean,
 *   errors: Array<{path: string, message: string}>,
 *   warnings: Array<{path: string, message: string}>,
 * }}
 */
export function validateConfig(obj) {
  /** @type {Array<{path: string, message: string}>} */
  const errors = [];
  /** @type {Array<{path: string, message: string}>} */
  const warnings = [];

  if (!isPlainObject(obj)) {
    errors.push({ path: '', message: `config must be an object, got ${typeName(obj)}` });
    return { valid: false, errors, warnings };
  }

  const fail = (p, message) => errors.push({ path: p, message });
  const warn = (p, message) => warnings.push({ path: p, message });

  /**
   * @param {string} p
   * @param {unknown} value
   * @param {'string'|'boolean'|'number'|'integer'|'object'|'array'} kind
   */
  const expect = (p, value, kind) => {
    const actual = typeName(value);
    const ok =
      kind === 'integer'
        ? typeof value === 'number' && Number.isInteger(value)
        : kind === 'number'
          ? typeof value === 'number' && Number.isFinite(value)
          : actual === kind;
    if (!ok) fail(p, `expected ${kind}, got ${actual}`);
    return ok;
  };

  for (const key of Object.keys(obj)) {
    const value = obj[key];
    const kind = TOP_LEVEL_KINDS[key];
    if (kind === undefined) {
      warn(key, `unknown top-level key "${key}" is ignored`);
      continue;
    }
    if (value === undefined) continue;

    switch (key) {
      case 'preset':
        expect(key, value, 'string');
        break;
      case 'setDefaultAgent':
      case 'sessionPresetRouting':
      case 'replaceBuiltinSubagents':
      case 'tui':
      case 'compactSidebar':
      case 'sidebarShowHiddenAgents':
      case 'sidebar':
      case 'liveConfigRefresh':
      case 'stripOrchestratorModel':
      case 'autoUpdate':
        expect(key, value, 'boolean');
        break;
      case 'questionTimeoutMs':
        if (value !== null && expect(key, value, 'number') && value < 0) {
          fail(key, 'must be >= 0');
        }
        break;
      case 'image_routing':
        if (expect(key, value, 'string') && value !== 'auto' && value !== 'direct') {
          fail(key, `must be one of "auto", "direct" (got "${value}")`);
        }
        break;
      case 'presets':
        validatePresets(value, key, fail, warn);
        break;
      case 'agents':
        validateAgentMap(value, key, fail, warn);
        break;
      case 'disabled_agents':
      case 'disabled_mcps':
      case 'disabled_tools':
      case 'disabled_skills':
        validateStringArray(value, key, undefined, fail, warn);
        break;
      case 'disabled_hooks':
        validateStringArray(value, key, HOOK_NAMES, fail, warn);
        break;
      case 'disabled_commands':
        validateStringArray(value, key, COMMAND_NAMES, fail, warn);
        break;
      case 'multiplexer':
        validateMultiplexer(value, key, fail, warn);
        break;
      case 'interview':
        validateInterview(value, key, fail, warn);
        break;
      case 'backgroundJobs':
        validateBackgroundJobs(value, key, fail, warn);
        break;
      case 'fallback':
        validateFallback(value, key, fail, warn);
        break;
      case 'council':
        validateCouncil(value, key, fail, warn);
        break;
      case 'companion':
        validateCompanion(value, key, fail, warn);
        break;
      case 'acpAgents':
        validateAcpAgents(value, key, fail, warn);
        break;
      case 'marketplace':
        validateMarketplace(value, key, fail, warn);
        break;
      case 'mcpServers':
        validateMcpServers(value, key, fail, warn);
        break;
      case 'webfetch':
      case 'tmux':
        // Both are typed as `never` in schema.json (deprecated keys). Accept
        // any value but say so instead of silently dropping it.
        warn(key, `"${key}" is not accepted by the upstream schema; value is kept as-is`);
        break;
      default:
        break;
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validatePresets(value, p, fail, warn) {
  if (typeName(value) !== 'object') {
    fail(p, `expected object, got ${typeName(value)}`);
    return;
  }
  for (const name of Object.keys(value)) {
    const presetPath = path(p, name);
    const preset = value[name];
    if (!isPlainObject(preset)) {
      fail(presetPath, `preset must be an object, got ${typeName(preset)}`);
      continue;
    }
    for (const key of Object.keys(preset)) {
      if (key === 'extends') {
        // Upstream allows a single parent string; arrays are accepted here so
        // diamond inheritance can be expressed (documented superset).
        const ext = preset.extends;
        if (typeof ext === 'string') {
          if (ext.length === 0) fail(path(presetPath, 'extends'), 'must be a non-empty string');
        } else if (Array.isArray(ext)) {
          if (ext.length === 0) fail(path(presetPath, 'extends'), 'must not be an empty array');
          ext.forEach((parent, index) => {
            if (typeof parent !== 'string' || parent.length === 0) {
              fail(path(presetPath, `extends.${index}`), 'must be a non-empty string');
            }
          });
        } else {
          fail(path(presetPath, 'extends'), `expected string or string[], got ${typeName(ext)}`);
        }
      } else if (key === 'agents') {
        validateAgentMap(preset.agents, path(presetPath, 'agents'), fail, warn);
      } else if (key === 'marketplace') {
        validateMarketplace(preset.marketplace, path(presetPath, 'marketplace'), fail, warn);
      } else if (key === 'description') {
        if (typeName(preset.description) !== 'string') {
          fail(path(presetPath, 'description'), `expected string, got ${typeName(preset.description)}`);
        }
      } else {
        warn(path(presetPath, key), `unknown preset key "${key}" is ignored`);
      }
    }
  }
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateAgentMap(value, p, fail, warn) {
  if (typeName(value) !== 'object') {
    fail(p, `expected object, got ${typeName(value)}`);
    return;
  }
  for (const name of Object.keys(value)) {
    validateAgentOverride(value[name], path(p, name), fail, warn);
  }
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateAgentOverride(value, p, fail, warn) {
  if (!isPlainObject(value)) {
    fail(p, `agent override must be an object, got ${typeName(value)}`);
    return;
  }

  for (const key of Object.keys(value)) {
    const field = value[key];
    const fieldPath = path(p, key);

    if (!AGENT_OVERRIDE_KEYS.has(key)) {
      warn(fieldPath, `unknown agent key "${key}" is ignored`);
      continue;
    }

    switch (key) {
      case 'model':
        validateModel(field, fieldPath, fail);
        break;
      case 'inheritModelFrom':
        if (typeof field !== 'string' || !INHERIT_MODEL_FROM.includes(field)) {
          fail(fieldPath, `must be one of ${INHERIT_MODEL_FROM.map((x) => `"${x}"`).join(', ')}`);
        }
        break;
      case 'maxTokens':
        if (typeof field !== 'number' || !Number.isSafeInteger(field) || field < 1) {
          fail(fieldPath, 'must be a positive safe integer');
        }
        break;
      case 'temperature':
        if (typeof field !== 'number' || !Number.isFinite(field)) {
          fail(fieldPath, `expected number, got ${typeName(field)}`);
        } else if (field < 0 || field > 2) {
          fail(fieldPath, 'must be between 0 and 2');
        }
        break;
      case 'variant':
      case 'prompt':
      case 'orchestratorPrompt':
      case 'displayName':
      case 'description':
        if (typeof field !== 'string') {
          fail(fieldPath, `expected string, got ${typeName(field)}`);
        }
        break;
      case 'color':
        // Schema allows #RRGGBB or a theme colour name. Anything else is
        // tolerated so hand-written configs with descriptive text still load.
        if (typeof field !== 'string') {
          fail(fieldPath, `expected string, got ${typeName(field)}`);
        }
        break;
      case 'skills':
      case 'skills_add':
      case 'skills_remove':
      case 'mcps':
      case 'deny':
      case 'tools':
        validateStringArray(field, fieldPath, undefined, fail, warn);
        break;
      case 'skills_include_local':
      case 'enabled':
        if (typeof field !== 'boolean') {
          fail(fieldPath, `expected boolean, got ${typeName(field)}`);
        }
        break;
      case 'options':
        if (!isPlainObject(field)) fail(fieldPath, `expected object, got ${typeName(field)}`);
        break;
      case 'effort':
        if (typeof field !== 'string') fail(fieldPath, `expected string, got ${typeName(field)}`);
        break;
      case 'permission':
        validatePermission(field, fieldPath, fail);
        break;
      default:
        break;
    }
  }
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 */
function validateModel(value, p, fail) {
  if (typeof value === 'string') {
    if (value.length === 0) fail(p, 'must be a non-empty string');
    return;
  }
  if (!Array.isArray(value)) {
    fail(p, `expected string or array, got ${typeName(value)}`);
    return;
  }
  if (value.length === 0) fail(p, 'model array must not be empty');
  value.forEach((entry, index) => {
    const entryPath = `${p}.${index}`;
    if (typeof entry === 'string') {
      if (entry.length === 0) fail(entryPath, 'must be a non-empty string');
      return;
    }
    if (!isPlainObject(entry)) {
      fail(entryPath, `expected string or {id, variant}, got ${typeName(entry)}`);
      return;
    }
    if (typeof entry.id !== 'string' || entry.id.length === 0) {
      fail(`${entryPath}.id`, 'must be a non-empty string');
    }
    if (entry.variant !== undefined && typeof entry.variant !== 'string') {
      fail(`${entryPath}.variant`, `expected string, got ${typeName(entry.variant)}`);
    }
  });
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 */
function validatePermission(value, p, fail) {
  if (typeof value === 'string') return;
  if (!isPlainObject(value)) {
    fail(p, `expected string or object, got ${typeName(value)}`);
    return;
  }
  for (const key of Object.keys(value)) {
    const entry = value[key];
    if (typeof entry === 'string') continue;
    if (!isPlainObject(entry)) {
      fail(path(p, key), `expected string or object, got ${typeName(entry)}`);
    }
  }
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {string[]|undefined} allowed
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateStringArray(value, p, allowed, fail, warn) {
  if (!Array.isArray(value)) {
    fail(p, `expected array, got ${typeName(value)}`);
    return;
  }
  value.forEach((entry, index) => {
    const entryPath = `${p}.${index}`;
    if (typeof entry !== 'string') {
      fail(entryPath, `expected string, got ${typeName(entry)}`);
      return;
    }
    if (allowed !== undefined && !allowed.includes(entry)) {
      warn(entryPath, `"${entry}" is not a known value (${allowed.join(', ')})`);
    }
  });
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateMultiplexer(value, p, fail, warn) {
  if (!isPlainObject(value)) {
    fail(p, `expected object, got ${typeName(value)}`);
    return;
  }
  const checks = {
    type: (v, vp) => checkEnum(v, vp, MULTIPLEXER_TYPES, fail),
    layout: (v, vp) => checkEnum(v, vp, MULTIPLEXER_LAYOUTS, fail),
    viewer: (v, vp) => checkEnum(v, vp, MULTIPLEXER_VIEWERS, fail),
    main_pane_size: (v, vp) => checkNumber(v, vp, fail, { min: 1, max: 100 }),
    equalize_panes: (v, vp) => checkBoolean(v, vp, fail),
    agents: (v, vp) => validateStringArray(v, vp, undefined, fail, warn),
    cmux_tui_binary: (v, vp) => checkString(v, vp, fail),
    zellij_pane_mode: () => {},
  };
  applyChecks(value, p, checks, warn);
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateInterview(value, p, fail, warn) {
  if (!isPlainObject(value)) {
    fail(p, `expected object, got ${typeName(value)}`);
    return;
  }
  const checks = {
    enabled: (v, vp) => checkBoolean(v, vp, fail),
    maxQuestions: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    outputFolder: (v, vp) => checkString(v, vp, fail),
    autoOpenBrowser: (v, vp) => checkBoolean(v, vp, fail),
    port: (v, vp) => checkInteger(v, vp, fail, { min: 0, max: 65535 }),
    dashboard: (v, vp) => checkBoolean(v, vp, fail),
    printState: (v, vp) => checkBoolean(v, vp, fail),
  };
  applyChecks(value, p, checks, warn);
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateBackgroundJobs(value, p, fail, warn) {
  if (!isPlainObject(value)) {
    fail(p, `expected object, got ${typeName(value)}`);
    return;
  }
  const checks = {
    mode: (v, vp) => checkEnum(v, vp, ['native', 'off'], fail),
    maxSessionsPerAgent: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    maxContextLines: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    readContextMinLines: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    readContextMaxFiles: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    maxRetainedSnapshots: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    abortGraceMs: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    wallClockTimeoutMs: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    stopConfirmationMs: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    concurrency: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    sameProviderPolicy: (v, vp) => checkString(v, vp, fail),
    waitForUserGuard: (v, vp) => checkBoolean(v, vp, fail),
    childInputWake: (v, vp) => checkBoolean(v, vp, fail),
    pruneEvictedSessions: (v, vp) => checkBoolean(v, vp, fail),
    continueOnIdle: (v, vp) => checkBoolean(v, vp, fail),
    boardInjection: () => {},
    childInputWakeKinds: () => {},
    enabled: () => {},
    strategy: () => {},
  };
  applyChecks(value, p, checks, warn);
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateFallback(value, p, fail, warn) {
  if (!isPlainObject(value)) {
    fail(p, `expected object, got ${typeName(value)}`);
    return;
  }
  const checks = {
    enabled: (v, vp) => checkBoolean(v, vp, fail),
    maxRetries: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    retryDelayMs: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    timeoutMs: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
    retry_on_empty: (v, vp) => checkBoolean(v, vp, fail),
    runtimeOverride: () => {},
  };
  applyChecks(value, p, checks, warn, { strict: true });
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateCouncil(value, p, fail, warn) {
  if (!isPlainObject(value)) {
    fail(p, `expected object, got ${typeName(value)}`);
    return;
  }
  if (value.presets === undefined && value.seats === undefined) {
    // schema.json marks `presets` as required; `seats` is this engine's
    // documented alternative shape, so either one satisfies the section.
    fail(path(p, 'presets'), 'council requires "presets" or "seats"');
  } else if (value.presets !== undefined) {
    validateCouncilPresets(value.presets, path(p, 'presets'), fail, warn);
  }
  if (value.seats !== undefined) {
    validateCouncilSeats(value.seats, path(p, 'seats'), fail, warn);
  }
  const checks = {
    default_preset: (v, vp) => checkString(v, vp, fail),
    master_timeout: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
  };
  applyChecks(value, p, checks, warn);
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateCouncilSeats(value, p, fail, warn) {
  if (!Array.isArray(value)) {
    fail(p, `expected array, got ${typeName(value)}`);
    return;
  }
  const seen = new Set();
  value.forEach((seat, index) => {
    const seatPath = `${p}.${index}`;
    if (!isPlainObject(seat)) {
      fail(seatPath, `expected object, got ${typeName(seat)}`);
      return;
    }
    const name = typeof seat.id === 'string' ? seat.id : typeof seat.name === 'string' ? seat.name : undefined;
    if (name === undefined) {
      fail(seatPath, 'seat requires an "id" (alpha, beta, gamma or delta)');
      return;
    }
    if (!['alpha', 'beta', 'gamma', 'delta'].includes(name)) {
      fail(path(seatPath, 'id'), `unknown seat "${name}"; expected alpha, beta, gamma or delta`);
    }
    if (seen.has(name)) fail(path(seatPath, 'id'), `duplicate seat "${name}"`);
    seen.add(name);
    if (seat.enabled !== undefined && typeof seat.enabled !== 'boolean') {
      fail(path(seatPath, 'enabled'), `expected boolean, got ${typeName(seat.enabled)}`);
    }
    for (const key of ['model', 'variant', 'provider']) {
      if (seat[key] !== undefined && typeof seat[key] !== 'string') {
        fail(path(seatPath, key), `expected string, got ${typeName(seat[key])}`);
      }
    }
    if (seat.temperature !== undefined) {
      if (typeof seat.temperature !== 'number' || seat.temperature < 0 || seat.temperature > 2) {
        fail(path(seatPath, 'temperature'), 'must be a number between 0 and 2');
      }
    }
    for (const key of Object.keys(seat)) {
      if (!['id', 'name', 'enabled', 'model', 'variant', 'provider', 'temperature'].includes(key)) {
        warn(path(seatPath, key), `unknown seat key "${key}" is ignored`);
      }
    }
  });
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateCouncilPresets(value, p, fail, warn) {
  if (!isPlainObject(value)) {
    fail(p, `expected object, got ${typeName(value)}`);
    return;
  }
  for (const name of Object.keys(value)) {
    const presetPath = path(p, name);
    if (name === 'master') {
      fail(presetPath, 'the legacy "master" council preset was removed');
      continue;
    }
    if (!isPlainObject(value[name])) {
      fail(presetPath, `expected object, got ${typeName(value[name])}`);
    }
  }
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateCompanion(value, p, fail, warn) {
  if (!isPlainObject(value)) {
    fail(p, `expected object, got ${typeName(value)}`);
    return;
  }
  const checks = {
    enabled: (v, vp) => checkBoolean(v, vp, fail),
    binaryPath: (v, vp) => checkString(v, vp, fail),
    position: (v, vp) => checkEnum(v, vp, COMPANION_POSITIONS, fail),
    size: (v, vp) => checkEnum(v, vp, COMPANION_SIZES, fail),
    gifPack: (v, vp) => checkEnum(v, vp, COMPANION_GIF_PACKS, fail),
    loopStyle: (v, vp) => checkEnum(v, vp, COMPANION_LOOP_STYLES, fail),
    speed: (v, vp) => checkNumber(v, vp, fail, {}),
    debug: (v, vp) => checkBoolean(v, vp, fail),
  };
  applyChecks(value, p, checks, warn);
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateAcpAgents(value, p, fail, warn) {
  if (!isPlainObject(value)) {
    fail(p, `expected object, got ${typeName(value)}`);
    return;
  }
  for (const name of Object.keys(value)) {
    const entryPath = path(p, name);
    const entry = value[name];
    if (!isPlainObject(entry)) {
      fail(entryPath, `expected object, got ${typeName(entry)}`);
      continue;
    }
    if (entry.command === undefined) {
      fail(path(entryPath, 'command'), 'required key "command" is missing');
    } else if (typeof entry.command !== 'string' || entry.command.length === 0) {
      fail(path(entryPath, 'command'), 'must be a non-empty string');
    }
    const checks = {
      args: (v, vp) => validateStringArray(v, vp, undefined, fail, warn),
      env: (v, vp) => {
        if (!isPlainObject(v)) {
          fail(vp, `expected object, got ${typeName(v)}`);
          return;
        }
        for (const envKey of Object.keys(v)) {
          if (typeof v[envKey] !== 'string') {
            fail(path(vp, envKey), `expected string, got ${typeName(v[envKey])}`);
          }
        }
      },
      cwd: (v, vp) => checkString(v, vp, fail),
      description: (v, vp) => checkString(v, vp, fail),
      prompt: (v, vp) => checkString(v, vp, fail),
      orchestratorPrompt: (v, vp) => checkString(v, vp, fail),
      wrapperModel: (v, vp) => checkString(v, vp, fail),
      timeoutMs: (v, vp) => checkInteger(v, vp, fail, { min: 0 }),
      permissionMode: (v, vp) => checkEnum(v, vp, ACP_PERMISSION_MODES, fail),
    };
    applyChecks(entry, entryPath, checks, warn, { strict: true, ignore: new Set(['command']) });
  }
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateMcpServers(value, p, fail, warn) {
  if (!isPlainObject(value)) {
    fail(p, `expected object, got ${typeName(value)}`);
    return;
  }
  for (const name of Object.keys(value)) {
    const serverPath = path(p, name);
    const server = value[name];
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(name)) {
      fail(serverPath, 'MCP server name must be 1-32 characters of A-Z, a-z, 0-9, "_" or "-"');
    }
    if (!isPlainObject(server)) {
      fail(serverPath, `expected object, got ${typeName(server)}`);
      continue;
    }
    if (!['stdio', 'streamable-http'].includes(server.transport)) {
      fail(path(serverPath, 'transport'), 'must be "stdio" or "streamable-http"');
      continue;
    }
    if (server.transport === 'streamable-http' && typeof server.url !== 'string') {
      fail(path(serverPath, 'url'), 'required for the streamable-http transport');
    }
    if (server.transport === 'stdio') {
      if (typeof server.command !== 'string' || server.command.length === 0) {
        fail(path(serverPath, 'command'), 'required for the stdio transport');
      }
      if (server.args !== undefined) {
        validateStringArray(server.args, path(serverPath, 'args'), undefined, fail, warn);
      }
    }
  }
}

/**
 * @param {unknown} value
 * @param {string} p
 * @param {(p: string, m: string) => void} fail
 * @param {(p: string, m: string) => void} warn
 */
function validateMarketplace(value, p, fail, warn) {
  if (typeof value === 'boolean') return;
  if (!isPlainObject(value)) {
    fail(p, `expected boolean or object, got ${typeName(value)}`);
    return;
  }
  const checks = {
    enabled: (v, vp) => checkBoolean(v, vp, fail),
    agents: (v, vp) => validateStringArray(v, vp, undefined, fail, warn),
    agents_add: (v, vp) => validateStringArray(v, vp, undefined, fail, warn),
    agents_remove: (v, vp) => validateStringArray(v, vp, undefined, fail, warn),
  };
  applyChecks(value, p, checks, warn, { strict: true });
}

/**
 * Apply per-key validators and report unknown keys.
 *
 * @param {Record<string, unknown>} value
 * @param {string} p
 * @param {Record<string, (v: unknown, vp: string) => void>} checks
 * @param {(p: string, m: string) => void} warn
 * @param {{strict?: boolean, ignore?: Set<string>}} [options]
 */
function applyChecks(value, p, checks, warn, options = {}) {
  const ignore = options.ignore ?? new Set();
  for (const key of Object.keys(value)) {
    if (ignore.has(key)) continue;
    const fieldPath = path(p, key);
    const check = checks[key];
    if (check === undefined) {
      if (options.strict) {
        warn(fieldPath, `unknown key "${key}" is ignored`);
      }
      continue;
    }
    if (value[key] === undefined) continue;
    check(value[key], fieldPath);
  }
}

function checkString(value, p, fail) {
  if (typeof value !== 'string') fail(p, `expected string, got ${typeName(value)}`);
}

function checkBoolean(value, p, fail) {
  if (typeof value !== 'boolean') fail(p, `expected boolean, got ${typeName(value)}`);
}

function checkNumber(value, p, fail, { min, max } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(p, `expected number, got ${typeName(value)}`);
    return;
  }
  if (min !== undefined && value < min) fail(p, `must be >= ${min}`);
  if (max !== undefined && value > max) fail(p, `must be <= ${max}`);
}

function checkInteger(value, p, fail, options = {}) {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    fail(p, `expected integer, got ${typeName(value)}`);
    return;
  }
  checkNumber(value, p, fail, options);
}

function checkEnum(value, p, allowed, fail) {
  if (typeof value !== 'string') {
    fail(p, `expected string, got ${typeName(value)}`);
    return;
  }
  if (!allowed.includes(value)) {
    fail(p, `must be one of ${allowed.map((x) => `"${x}"`).join(', ')} (got "${value}")`);
  }
}

/** Exported for tests and for R1b consumers that need the vocabulary. */
export {
  ACP_PERMISSION_MODES,
  COMMAND_NAMES,
  HOOK_NAMES,
  MULTIPLEXER_LAYOUTS,
  MULTIPLEXER_TYPES,
  TOP_LEVEL_KINDS,
};
