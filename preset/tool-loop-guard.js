// tool-loop-guard.js — stop a model that repeats one identical tool call.
//
// Upstream (oh-my-opencode-slim, `tool.execute.before/after`) counts repeated
// identical calls and injects a stop warning. DSH 0.2.3 has a confirmed
// execution interception point: the `tools/pre-execute` waterfall receives
// `(exec, next)` and returns a decision (`{ kind: 'deny', reason }` denies the
// call with a model-facing reason). docs/subsystems/tools.md, "Tool Execution
// Pipeline":
//
//   "Each interception waterfall returns a typed Decision ... `tools/pre-execute`
//    listeners receive `(exec, next)` and return a PreToolDecision"
//   "A monotonic execution guard evaluated after every `tools/pre-execute`
//    listener and before the tool body."
//
// The same waterfall backs sandbox-strip.js and early-close-context.js here.
// So:
//   - at the warn threshold the call runs unchanged, and its result carries one
//     appended text block (the sandbox-strip technique: replace `content`);
//   - at the block threshold `tools/pre-execute` returns `{ kind: 'deny' }`.
//
// No event is fabricated. If a host ever lacks `ctx.on`, the module registers
// and says so once instead of pretending to guard.

export const name = 'tool-loop-guard';
export const inject = [];

/** Defaults from upstream: the third identical call warns, the fifth blocks. */
export const DEFAULT_WARN_THRESHOLD = 3;
export const DEFAULT_BLOCK_THRESHOLD = 5;

/** Warned once when the host has no execution interception. */
export const INERT_MESSAGE = 'tool-loop-guard: host lacks tool-execute interception on this DSH line, guard inert';

/**
 * Canonical JSON: object keys sorted, so the same call arguments hash equally
 * regardless of key insertion order. Pure.
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
}

/**
 * Stable 32-bit FNV-1a hash of the arguments, as hex. Pure.
 * @param {unknown} args
 * @returns {string}
 */
export function hashArgs(args) {
  const text = typeof args === 'string' ? args : canonicalJson(args ?? {});
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * The pure consecutive-call counter.
 * @param {{warnThreshold?: number, blockThreshold?: number}} [options]
 */
export function createLoopGuard(options = {}) {
  const warnThreshold = Number.isSafeInteger(options.warnThreshold) && options.warnThreshold > 0
    ? options.warnThreshold : DEFAULT_WARN_THRESHOLD;
  const blockThreshold = Number.isSafeInteger(options.blockThreshold) && options.blockThreshold > 0
    ? options.blockThreshold : DEFAULT_BLOCK_THRESHOLD;
  let lastKey;
  let count = 0;
  return {
    /**
     * Record one call. Identical calls (same tool name and argument hash) in a
     * row raise the count; any different call resets it to 1.
     * @param {string} toolName
     * @param {unknown} argsKey - argument object or its canonical string.
     * @returns {'ok'|'warn'|'block'}
     */
    record(toolName, argsKey) {
      const key = String(toolName) + '\u0000' + hashArgs(argsKey);
      if (key === lastKey) count += 1;
      else {
        lastKey = key;
        count = 1;
      }
      if (count >= blockThreshold) return 'block';
      if (count >= warnThreshold) return 'warn';
      return 'ok';
    },
    reset() {
      lastKey = undefined;
      count = 0;
    },
    /** Current identical run length (exposed for tests). */
    get count() {
      return count;
    },
  };
}

/** The warning appended to the run's result. */
export function warnText(toolName, run) {
  return 'tool-loop-guard: ' + run + ' identical "' + toolName + '" calls in a row. '
    + 'Stop repeating it: change the arguments, use a different tool, or report the blocker instead of retrying.';
}

/** The model-facing denial reason at the block threshold. */
export function blockText(toolName, run) {
  return warnText(toolName, run) + ' This call was blocked.';
}

/** Contexts already told that this host has no execution interception. */
const inertWarned = new WeakSet();

/** Cordis entry point. */
export function apply(ctx, config = {}) {
  if (typeof ctx.on !== 'function') {
    if (!inertWarned.has(ctx)) {
      inertWarned.add(ctx);
      ctx.logger?.warn?.('dsh-omo-slim: ' + INERT_MESSAGE);
    }
    return;
  }

  /** One consecutive run per agent, not per process. */
  const guards = new WeakMap();
  const guardFor = (agent) => {
    if (agent === null || typeof agent !== 'object') return undefined;
    let guard = guards.get(agent);
    if (guard === undefined) {
      guard = createLoopGuard({
        warnThreshold: config.warnThreshold,
        blockThreshold: config.blockThreshold,
      });
      guards.set(agent, guard);
    }
    return guard;
  };

  /** Executions whose result should carry the warning text. */
  const warned = new WeakMap(); // exec -> run length

  ctx.on('tools/pre-execute', async (exec, next) => {
    const guard = guardFor(exec?.agent);
    if (guard === undefined) return next();
    const verdict = guard.record(exec.name, exec.arguments);
    if (verdict === 'block') {
      return { kind: 'deny', reason: blockText(exec.name, guard.count) };
    }
    if (verdict === 'warn') warned.set(exec, guard.count);
    return next();
  }, { global: true });

  ctx.on('tools/post-execute', (exec, result, next) => {
    const run = warned.get(exec);
    if (run === undefined) return next();
    warned.delete(exec);
    // A failed call already says something went wrong; the repeat warning is
    // for a call that looks successful and invites another identical retry.
    if (result?.isError === true || !Array.isArray(result?.content)) return next();
    return {
      kind: 'accept',
      content: [...result.content, { type: 'text', text: '\n' + warnText(exec.name, run) }],
    };
  }, { global: true });
}
