// dcp.js - the DCP (dynamic context pruning) block of the config document.
//
// Upstream (OpenCode) ran DCP as a plugin with its own surface: pruning
// strategies (what to drop, when to dedup, when to purge errors) and custom
// prompts (the text the pruner used when it asked the model what to keep).
// DSH has no DCP seam of its own, so this module resolves the block into the
// three places a DSH profile can act on it:
//
//   1. the host compaction policy (@deepseek-ai/dsh-compaction-basic), whose
//      thresholdRatio decides when a session is compacted;
//   2. the deterministic DCP backend (@aiwayds/dsh-dcp), whose knobs ARE the
//      strategies;
//   3. the orchestrator system prompt, which carries the custom prompts.
//
// The custom prompts are NOT summarizer prompts here. The DSH DCP backend is
// deterministic and never calls a model, so a prompt cannot steer it; the
// prompts are guidance for the orchestrator own context handling, and this
// module says so instead of pretending otherwise.
//
// Dependency-free on purpose: engine/ stays free of DSH imports.

/** Strategy knobs this module understands, in reporting order. */
export const DCP_STRATEGY_KEYS = Object.freeze([
  'thresholdRatio',
  'dedup',
  'purgeErrors',
  'maxItems',
  'maxItemChars',
  'protectedTools',
  'roundInterval',
  'notice',
  'language',
]);

/** The prompt surface: named custom prompts, free-form keys. */
export const DCP_CUSTOM_PROMPT_KEYS = Object.freeze(['customPrompts']);

/** Every key the `dcp` block accepts. */
export const DCP_KEYS = Object.freeze([...DCP_STRATEGY_KEYS, ...DCP_CUSTOM_PROMPT_KEYS]);

/** Defaults. The threshold matches the host compaction default (0.8). */
export const DCP_DEFAULTS = Object.freeze({
  thresholdRatio: 0.8,
  dedup: true,
  purgeErrors: true,
  maxItems: 10,
  maxItemChars: 200,
  protectedTools: Object.freeze(['write', 'edit', 'apply_patch']),
  roundInterval: 50,
  notice: false,
  language: 'en',
});

/**
 * Resolve the `dcp` block. Unknown keys fail loudly (a typo must not hide
 * behind a default), every other key is validated by its own rule.
 * @param {Record<string, unknown>} [raw] - the document block, untrusted.
 * @returns {Readonly<{thresholdRatio: number, dedup: boolean, purgeErrors: boolean, maxItems: number, maxItemChars: number, protectedTools: readonly string[], roundInterval: number, notice: boolean, language: string, customPrompts: Readonly<Record<string, string>>}>}
 */
export function resolveDcpConfig(raw = {}) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('DcpConfig: the dcp block must be an object');
  }
  const known = new Set(DCP_KEYS);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) throw new Error('DcpConfig: unknown key "' + key + '"');
  }
  const out = { ...DCP_DEFAULTS, protectedTools: [...DCP_DEFAULTS.protectedTools] };
  if (raw.thresholdRatio !== undefined) {
    const value = raw.thresholdRatio;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value >= 1) {
      throw new Error('DcpConfig: thresholdRatio must be a number in (0, 1)');
    }
    out.thresholdRatio = value;
  }
  for (const key of ['dedup', 'purgeErrors', 'notice']) {
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== 'boolean') throw new Error('DcpConfig: ' + key + ' must be a boolean');
      out[key] = raw[key];
    }
  }
  for (const key of ['maxItems', 'maxItemChars', 'roundInterval']) {
    if (raw[key] !== undefined) {
      const value = raw[key];
      if (!Number.isInteger(value) || value < 0) {
        throw new Error('DcpConfig: ' + key + ' must be a non-negative integer');
      }
      out[key] = value;
    }
  }
  if (raw.protectedTools !== undefined) {
    if (!Array.isArray(raw.protectedTools) || raw.protectedTools.some((item) => typeof item !== 'string' || item.length === 0)) {
      throw new Error('DcpConfig: protectedTools must be an array of non-empty strings');
    }
    out.protectedTools = [...raw.protectedTools];
  }
  if (raw.language !== undefined) {
    if (raw.language !== 'en' && raw.language !== 'zh') throw new Error('DcpConfig: language must be "en" or "zh"');
    out.language = raw.language;
  }
  const prompts = {};
  if (raw.customPrompts !== undefined) {
    if (raw.customPrompts === null || typeof raw.customPrompts !== 'object' || Array.isArray(raw.customPrompts)) {
      throw new Error('DcpConfig: customPrompts must be an object of strings');
    }
    for (const [name, value] of Object.entries(raw.customPrompts)) {
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error('DcpConfig: customPrompts.' + name + ' must be a non-empty string');
      }
      prompts[name] = value;
    }
  }
  out.customPrompts = prompts;
  return Object.freeze(out);
}

/**
 * The knobs the host compaction backend understands. The DCP-only knobs are
 * NOT forwarded here: compaction-basic rejects unknown keys.
 * @param {ReturnType<typeof resolveDcpConfig>} resolved
 * @returns {{thresholdRatio: number}}
 */
export function compactionBasicConfig(resolved) {
  return { thresholdRatio: resolved.thresholdRatio };
}

/**
 * The knobs the deterministic DCP backend understands.
 * @param {ReturnType<typeof resolveDcpConfig>} resolved
 * @returns {Record<string, unknown>}
 */
export function dshDcpConfig(resolved) {
  return {
    thresholdRatio: resolved.thresholdRatio,
    dedup: resolved.dedup,
    purgeErrors: resolved.purgeErrors,
    maxItems: resolved.maxItems,
    maxItemChars: resolved.maxItemChars,
    protectedTools: [...resolved.protectedTools],
    roundInterval: resolved.roundInterval,
    notice: resolved.notice,
    language: resolved.language,
  };
}

/**
 * The cordis patch rows a profile needs to run this policy.
 * @param {ReturnType<typeof resolveDcpConfig>} resolved
 * @param {{backend?: 'compaction-basic'|'dsh-dcp'}} [options]
 * @returns {Array<{id: string, name: string, config: Record<string, unknown>}>}
 */
export function patchRows(resolved, options = {}) {
  const backend = options.backend ?? 'compaction-basic';
  if (backend === 'dsh-dcp') {
    return [{ id: 'dsh-dcp', name: '@aiwayds/dsh-dcp', config: dshDcpConfig(resolved) }];
  }
  if (backend !== 'compaction-basic') throw new Error('DcpConfig: unknown backend "' + backend + '"');
  return [{ id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic', config: compactionBasicConfig(resolved) }];
}

/**
 * The orchestrator-facing text of the custom prompts. Empty when the block
 * carries none, so the section is not mounted for nothing.
 * @param {ReturnType<typeof resolveDcpConfig>} resolved
 * @returns {string}
 */
export function dcpGuidanceText(resolved) {
  const entries = Object.entries(resolved?.customPrompts ?? {});
  if (entries.length === 0) return '';
  const lines = entries.map(([name, text]) => '- ' + name + ': ' + text);
  return [
    'Context pruning guidance (from the dcp.customPrompts block):',
    ...lines,
    'The DSH pruner is deterministic: these lines tell you how to keep your own',
    'context small, they do not reconfigure the host pruner.',
  ].join('\n');
}
