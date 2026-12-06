// The cache manager port: a session that had cache hits and then went quiet
// for longer than the TTL is reported once.
import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_TTL_MS, foldCacheLifecycle, lapseNoticeText } from '../cache-lifecycle.js';

const hit = { inputTokens: 100, cacheReadTokens: 4000, cacheWriteTokens: 0 };
const cold = { inputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 };

test('a cache read is a hit', () => {
  const { state, event } = foldCacheLifecycle({ hits: 0, writes: 0 }, hit, 1000);
  assert.equal(event, 'hit');
  assert.equal(state.hits, 1);
  assert.equal(state.lastHitAt, 1000);
});

test('a cache write is a write', () => {
  const { event } = foldCacheLifecycle({ hits: 0, writes: 0 }, { cacheWriteTokens: 120 }, 1000);
  assert.equal(event, 'write');
});

test('a miss right after a hit is a cold cache, not a lapse', () => {
  const first = foldCacheLifecycle({ hits: 0, writes: 0 }, hit, 1000);
  const second = foldCacheLifecycle(first.state, cold, 1000 + DEFAULT_TTL_MS - 1);
  assert.equal(second.event, 'cold');
});

test('a miss after the TTL is a lapse', () => {
  const first = foldCacheLifecycle({ hits: 0, writes: 0 }, hit, 1000);
  const second = foldCacheLifecycle(first.state, cold, 1000 + DEFAULT_TTL_MS);
  assert.equal(second.event, 'expired');
});

test('a session that never had a cache hit is idle', () => {
  const { event } = foldCacheLifecycle({ hits: 0, writes: 0 }, cold, 1000);
  assert.equal(event, 'idle');
});

test('a malformed usage record changes nothing', () => {
  const previous = { hits: 2, writes: 0 };
  const { state, event } = foldCacheLifecycle(previous, undefined, 1000);
  assert.equal(event, 'idle');
  assert.deepEqual(state, previous);
});

test('the lapse notice names the session and the gap', () => {
  const text = lapseNoticeText('session-7', 6 * 60 * 1000);
  assert.match(text, /session session-7/);
  assert.match(text, /6 min/);
  assert.match(text, /cannot keep the provider cache warm/);
});
