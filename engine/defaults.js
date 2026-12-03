// Defaults transcribed from oh-my-opencode-slim 3.0.8
// oh-my-opencode-slim.schema.json (see config-defaults.json in the reference).
// The engine ships no runtime dependency, so the values live here as data.

/**
 * Flat dotted-key defaults, exactly as published by the reference dump.
 * `acpAgents.*.*` entries are per-ACP-agent defaults and are also exposed
 * through ACP_AGENT_DEFAULTS for callers that merge entry by entry.
 *
 * @type {Readonly<Record<string, unknown>>}
 */
export const CONFIG_DEFAULTS = Object.freeze({
  preset: null,
  setDefaultAgent: null,
  sessionPresetRouting: null,
  replaceBuiltinSubagents: null,
  questionTimeoutMs: null,
  tui: null,
  compactSidebar: null,
  sidebarShowHiddenAgents: null,
  sidebar: null,
  liveConfigRefresh: null,
  stripOrchestratorModel: null,
  autoUpdate: null,
  image_routing: null,
  'multiplexer.type': 'none',
  'multiplexer.layout': 'main-vertical',
  'multiplexer.main_pane_size': 60,
  'multiplexer.equalize_panes': true,
  'multiplexer.agents': ['*'],
  'interview.enabled': true,
  'interview.maxQuestions': 2,
  'interview.outputFolder': 'interview',
  'interview.autoOpenBrowser': true,
  'interview.port': 0,
  'interview.dashboard': false,
  'interview.printState': false,
  'backgroundJobs.mode': 'native',
  'fallback.enabled': true,
  'fallback.maxRetries': 3,
  'fallback.retryDelayMs': 500,
  'council.default_preset': 'default',
  'acpAgents.*.args': [],
  'acpAgents.*.env': {},
  'acpAgents.*.timeoutMs': 0,
  'acpAgents.*.permissionMode': 'ask',
  disabled_agents_default: ['observer'],
  DEFAULT_MAX_SESSION_METADATA_ENTRIES: 1000,
});

/** Nested form of the same defaults, used when filling a parsed config. */
export const DEFAULT_CONFIG = Object.freeze({
  multiplexer: Object.freeze({
    type: 'none',
    layout: 'main-vertical',
    main_pane_size: 60,
    equalize_panes: true,
    agents: Object.freeze(['*']),
  }),
  interview: Object.freeze({
    enabled: true,
    maxQuestions: 2,
    outputFolder: 'interview',
    autoOpenBrowser: true,
    port: 0,
    dashboard: false,
    printState: false,
  }),
  backgroundJobs: Object.freeze({ mode: 'native' }),
  fallback: Object.freeze({ enabled: true, maxRetries: 3, retryDelayMs: 500 }),
  council: Object.freeze({ default_preset: 'default' }),
});

/** Defaults applied to every entry of `acpAgents`. */
export const ACP_AGENT_DEFAULTS = Object.freeze({
  args: Object.freeze([]),
  env: Object.freeze({}),
  timeoutMs: 0,
  permissionMode: 'ask',
});

/** Upstream agent-level default skill and MCP filters. */
export const DEFAULT_AGENT_DEFINITIONS = Object.freeze({
  orchestrator: Object.freeze({
    skills: Object.freeze(['*']),
    mcps: Object.freeze(['*', '!context7']),
    protected: true,
  }),
  explorer: Object.freeze({
    skills: Object.freeze([]),
    mcps: Object.freeze(['context7', 'gh_grep']),
  }),
  oracle: Object.freeze({ skills: Object.freeze([]), mcps: Object.freeze([]) }),
  designer: Object.freeze({ skills: Object.freeze([]), mcps: Object.freeze([]) }),
  fixer: Object.freeze({ skills: Object.freeze([]), mcps: Object.freeze([]) }),
  observer: Object.freeze({ skills: Object.freeze([]), mcps: Object.freeze([]), defaultDisabled: true }),
  council: Object.freeze({ skills: Object.freeze([]), mcps: Object.freeze([]) }),
  councillor: Object.freeze({
    skills: Object.freeze([]),
    mcps: Object.freeze([]),
    protected: true,
  }),
});

/** Agents disabled unless explicitly re-enabled. */
export const DEFAULT_DISABLED_AGENTS = Object.freeze(['observer']);

export const DEFAULT_MAX_SESSION_METADATA_ENTRIES = 1000;
