// cache-lifecycle.js - the cache manager port: per-session prompt-cache TTL
// bookkeeping.
//
// Upstream (opencode-cache-manager, the OpenCode side of the profile) keeps
// the provider prompt cache warm: per-session TTL buckets (5m / 1h / hybrid)
// and a keepalive ping, so a long session does not pay for a cold prefix.
//
// DSH 0.2.3 has no prompt-cache control seam: the provider owns the cache,
// the host exposes the counters, and no request option extends a TTL. The
// keepalive is therefore NOT portable and this module does not fake it. What
// IS portable is the bookkeeping: the counters that prove a cache hit also
// prove when the cache went cold, and a session that lost its cache pays for
// the whole prefix again on the next request.
//
// This module watches the same `assistant/message` usage evidence as
// cache-monitor.js but answers a different question. cache-monitor reports a
// prefix change (hits, then a sizeable request with no cached tokens at all).
// cache-lifecycle reports the TTL lapse: hits, then a quiet gap longer than
// the TTL, then full price again.

export const name = 'cache-lifecycle';
export const inject = [];

/** The short prompt-cache TTL bucket upstream keeps sessions in. */
export const DEFAULT_TTL_MS = 5 * 60 * 1000;

/** The long bucket, reported so a lapse can be attributed to it. */
export const LONG_TTL_MS = 60 * 60 * 1000;

/**
 * Fold one usage record into a per-session cache state. Pure.
 * @param {{hits: number, writes: number, lastHitAt?: number, lastWriteAt?: number}} previous
 * @param {{inputTokens?: number, cacheReadTokens?: number, cacheWriteTokens?: number}|undefined} usage
 * @param {number} [now] - the current time in milliseconds.
 * @param {number} [ttlMs] - the cache TTL this session is expected to keep.
 * @returns {{state: {hits: number, writes: number, lastHitAt?: number, lastWriteAt?: number}, event: 'hit'|'write'|'cold'|'expired'|'idle'}}
 */
export function foldCacheLifecycle(previous, usage, now = Date.now(), ttlMs = DEFAULT_TTL_MS) {
  const state = { ...previous };
  if (usage === null || typeof usage !== 'object') return { state, event: 'idle' };
  const read = Number.isFinite(usage.cacheReadTokens) ? usage.cacheReadTokens : 0;
  const write = Number.isFinite(usage.cacheWriteTokens) ? usage.cacheWriteTokens : 0;
  if (read > 0) {
    state.hits += 1;
    state.lastHitAt = now;
    return { state, event: 'hit' };
  }
  if (write > 0) {
    state.writes += 1;
    state.lastWriteAt = now;
    return { state, event: 'write' };
  }
  if (state.hits === 0) return { state, event: 'idle' };
  const anchor = state.lastHitAt ?? state.lastWriteAt;
  const elapsed = typeof anchor === 'number' ? now - anchor : 0;
  return { state, event: elapsed >= ttlMs ? 'expired' : 'cold' };
}

/** The log line for a lapsed cache. */
export function lapseNoticeText(sessionId, elapsedMs) {
  const minutes = Math.max(1, Math.round(elapsedMs / 60000));
  return 'cache-lifecycle: session ' + String(sessionId) + ' lost its prompt cache after ' + minutes
    + ' min of silence and is paying full price for the prefix again. DSH cannot keep the provider cache warm; '
    + 'keep the prefix short and re-state only what the next step needs.';
}

export function apply(ctx, config = {}) {
  const ttlMs = Number.isSafeInteger(config.ttlMs) && config.ttlMs > 0 ? config.ttlMs : DEFAULT_TTL_MS;
  /** Session id -> cache state. Per-session, so one lapse is not another's. */
  const states = new Map();
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'assistant/message') return;
    const sessionId = session?.id;
    if (typeof sessionId !== 'string') return;
    const previous = states.get(sessionId) ?? { hits: 0, writes: 0 };
    const now = Date.now();
    const { state, event: kind } = foldCacheLifecycle(previous, event.data?.usage, now, ttlMs);
    states.set(sessionId, state);
    if (kind !== 'expired') return;
    const anchor = state.lastHitAt ?? state.lastWriteAt ?? now;
    ctx.logger?.warn?.('dsh-omo-slim: ' + lapseNoticeText(sessionId, now - anchor));
    // One report per lapse: a fresh cache hit arms the next one.
    state.hits = 0;
    states.set(sessionId, state);
  }, { global: true });
}
