// cache-monitor.js — warn when a session that was enjoying prompt-cache hits
// suddenly reports zero cached tokens.
//
// Upstream (oh-my-opencode-slim `event.subscribe`) watches per-request
// `tokens.cache.read/write` on assistant messages and logs when a sizeable
// request reports zero cached tokens after earlier hits — the field signature
// of a prompt-prefix change.
//
// DSH 0.2.3 exposes the same evidence in a confirmed place: `assistant/message`
// session events carry `usage?: TokenUsage`, whose `cacheReadTokens` /
// `cacheWriteTokens` are the disjoint cache counters (docs/subsystems/session.md,
// "`assistant/message`: ... carries the step's `usage` when the adapter
// reported token accounting"; docs/subsystems/llm-streaming.md, "TokenUsage").
// `session/event` is an emit event on the live Session, so observation is
// passive: nothing is mutated and a malformed event fails open.

export const name = 'cache-monitor';
export const STATUS = 'implemented';
export const inject = [];

/** Suppress noise: only sizeable requests are worth a cache warning. */
export const SIZEABLE_INPUT_TOKENS = 20000;

/**
 * Fold one usage record into a per-session cache state. Pure.
 * @param {{sawCacheRead: boolean, lastWarningAt?: number}} previous
 * @param {{inputTokens?: number, cacheReadTokens?: number, cacheWriteTokens?: number}|undefined} usage
 * @returns {{state: {sawCacheRead: boolean, lastWarningAt?: number}, warn: boolean}}
 */
export function foldCacheUsage(previous, usage) {
  const state = { ...previous };
  if (usage === null || typeof usage !== 'object') return { state, warn: false };
  const read = Number.isFinite(usage.cacheReadTokens) ? usage.cacheReadTokens : 0;
  const write = Number.isFinite(usage.cacheWriteTokens) ? usage.cacheWriteTokens : 0;
  const input = Number.isFinite(usage.inputTokens) ? usage.inputTokens : 0;
  if (read > 0 || write > 0) {
    state.sawCacheRead = true;
    return { state, warn: false };
  }
  const sizeable = input + read + write >= SIZEABLE_INPUT_TOKENS;
  return { state, warn: state.sawCacheRead === true && sizeable };
}

/** The one log line, kept separable for tests. */
export function cacheWarningText(sessionId) {
  return 'cache-monitor: session ' + String(sessionId) + ' reports zero cached tokens on a sizeable request after earlier cache hits; the prompt prefix likely changed mid-session';
}

export function apply(ctx) {
  /** Session id -> cache state. Per-session, so one session's bust is not another's. */
  const states = new Map();
  // Scope-filtered dispatch: this listener sees the sessions of the agent
  // context that mounted the preset, which is exactly the cache surface to watch.
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'assistant/message') return;
    const sessionId = session?.id;
    if (typeof sessionId !== 'string') return;
    const previous = states.get(sessionId) ?? { sawCacheRead: false };
    const { state, warn } = foldCacheUsage(previous, event.data?.usage);
    states.set(sessionId, state);
    if (!warn) return;
    // One warning per bust: require a fresh cache hit before warning again.
    state.sawCacheRead = false;
    ctx.logger?.warn?.('dsh-omo-slim: ' + cacheWarningText(sessionId));
  }, { global: true });
}
