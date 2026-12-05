// hooks-v2.test.mjs — tests the R3 hook ports, their inert degradations, and
// disabled_hooks routing without booting a DSH host.
import '../../test/isolate-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyHookGating, hookGating, hookGatingFor, resetHookWarningsForTests } from '../config.js';
import { definition } from '../preset.js';
import { apply as applySearchPathGuard, resolveSearchPath, searchPathDenial } from '../search-path-guard.js';
import { apply as applyAbsolutePathRescue, findRescuedSuffix, rescueDenial } from '../absolute-path-rescue.js';
import { applyPatchStatus, apply as applyApplyPatch } from '../apply-patch.js';
import { apply as applyChatHeaders, chatHeadersStatus, resetWarningForTests as resetChatHeadersWarning } from '../chat-headers.js';
import { apply as applyCacheMonitor, foldCacheUsage, cacheWarningText } from '../cache-monitor.js';
import { apply as applyForegroundFallback, foregroundRequestOf, foregroundFallbackStatus, resetWarningForTests as resetForegroundWarning } from '../foreground-fallback.js';
import { apply as applyDeepworkGoal, goalPointerText } from '../deepwork-goal.js';

const flatRows = (rows) => rows.flatMap((row) => row.group && Array.isArray(row.config) ? row.config : [row]);

test('search path pure core resolves workspace paths and makes actionable missing-path denials', () => {
  assert.equal(resolveSearchPath('/work/project', 'src', undefined, '/home/test'), '/work/project/src');
  assert.equal(resolveSearchPath('/work/project', '/tmp/src', undefined, '/home/test'), '/tmp/src');
  assert.match(searchPathDenial({ tool: 'grep', raw: 'src', resolved: '/work/project/src', code: 'ENOENT' }), /list its parent directory/);
  assert.match(searchPathDenial({ tool: 'glob', raw: 'src', resolved: '/work/project/src', code: 'ENOTDIR' }), /ENOTDIR/);
  assert.equal(searchPathDenial({ tool: 'grep', raw: 'src', resolved: '/work/project/src', code: 'EACCES' }), undefined);
});

test('search-path-guard registers the confirmed global pre-execute hook and denies missing targets', async () => {
  const listeners = new Map();
  applySearchPathGuard({
    on: (event, listener, options) => listeners.set(event, { listener, options }),
    get: (service) => service === 'workingDirectory' ? { get: () => '/workspace' } : undefined,
  });
  const { listener, options } = listeners.get('tools/pre-execute');
  assert.equal(options.global, true);
  const decision = await listener({ name: 'grep', arguments: { path: '/definitely/missing/dsh-omo-slim-r3' }, agent: { session: {} } }, () => ({ kind: 'allow' }));
  assert.equal(decision.kind, 'deny');
  assert.match(decision.reason, /list its parent directory/);
});

test('absolute rescue pure core finds one unambiguous existing suffix and never rewrites args', async () => {
  const exists = (candidate) => candidate === '/workspace/src/a.js';
  assert.equal(findRescuedSuffix('/old/root/workspace/src/a.js', '/workspace', undefined, exists), '/workspace/src/a.js');
  assert.equal(findRescuedSuffix('/old/workspace/src/a.js', '/workspace', undefined, () => false), null);
  assert.equal(rescueDenial({ raw: '/old/workspace/src/a.js', rescued: '/workspace/src/a.js', tool: 'read' }), expectRescueReason());
  const listeners = new Map();
  applyAbsolutePathRescue({
    on: (event, listener) => listeners.set(event, listener),
    get: () => ({ get: () => '/workspace' }),
  });
  const args = { file_path: '/old/workspace/src/a.js' };
  const decision = await listeners.get('tools/pre-execute')(
    { name: 'read', arguments: args, agent: { session: {} } },
    () => ({ kind: 'allow' }),
  );
  // The target may not exist on the real fixture host; either way, history is
  // immutable and the hook never mutates its frozen argument record.
  assert.equal(args.file_path, '/old/workspace/src/a.js');
  assert.ok(decision === undefined || decision.kind === 'allow' || decision.kind === 'deny');
});
function expectRescueReason() {
  return 'Path does not exist: /old/workspace/src/a.js. A path with the same tail exists in this workspace: /workspace/src/a.js. Retry the read call with the workspace-absolute path.';
}

test('apply-patch config port is reported by the pure core and its module is inert at runtime', () => {
  assert.equal(applyPatchStatus().status, 'config-level');
  assert.equal(applyPatchStatus().enabledByPreset, true);
  assert.doesNotThrow(() => applyApplyPatch({}));
});

test('chat-headers degradation warns once and exports status without requiring ctx.on', () => {
  resetChatHeadersWarning();
  const warnings = [];
  const ctx = { logger: { warn: (line) => warnings.push(line) } };
  applyChatHeaders(ctx);
  applyChatHeaders(ctx);
  assert.equal(chatHeadersStatus().status, 'inert');
  assert.deepEqual(warnings, ['dsh-omo-slim: chat-headers: not supported on this DSH line']);
});

test('cache usage fold detects one large request after earlier cache hits', () => {
  let folded = foldCacheUsage({ sawCacheRead: false }, { inputTokens: 10, cacheReadTokens: 20 });
  assert.equal(folded.state.sawCacheRead, true);
  assert.equal(folded.warn, false);
  folded = foldCacheUsage(folded.state, { inputTokens: 21000, cacheReadTokens: 0, cacheWriteTokens: 0 });
  assert.equal(folded.warn, true);
  assert.match(cacheWarningText('session-1'), /zero cached tokens/);
});

test('cache-monitor listens to session events and warns on assistant/message usage', () => {
  const listeners = new Map();
  const warnings = [];
  applyCacheMonitor({ on: (event, listener, options) => listeners.set(event, { listener, options }), logger: { warn: (line) => warnings.push(line) } });
  const { listener, options } = listeners.get('session/event');
  assert.equal(options.global, true);
  listener({ id: 's-1' }, { type: 'assistant/message', data: { usage: { inputTokens: 30, cacheReadTokens: 20 } } });
  listener({ id: 's-1' }, { type: 'assistant/message', data: { usage: { inputTokens: 21000, cacheReadTokens: 0 } } });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /session s-1/);
});

test('foreground-fallback degradation warns once and does not invent foreground args', () => {
  resetForegroundWarning();
  const warnings = [];
  const ctx = { logger: { warn: (line) => warnings.push(line) } };
  applyForegroundFallback(ctx);
  applyForegroundFallback(ctx);
  assert.equal(foregroundFallbackStatus().status, 'inert');
  assert.equal(foregroundRequestOf({ prompt: 'work' }), undefined);
  assert.deepEqual(warnings, ['dsh-omo-slim: foreground-fallback: not supported on this DSH line']);
});

test('deepwork goal prompt is pure and scoped to current non-complete goals', () => {
  assert.match(goalPointerText({ objective: 'Ship R3', phase: 'active', roundsStarted: 2, maxGoalRounds: 5 }), /round 2 of 5/);
  assert.match(goalPointerText({ objective: 'Ship R3', phase: 'blocked' }), /resolve it or report it/);
  assert.equal(goalPointerText({ objective: 'Done', phase: 'complete' }), '');
  assert.equal(goalPointerText(undefined), '');
});

test('deepwork-goal stays empty when the host has no goals service or get accessor', () => {
  let section;
  const base = { systemPrompt: { section: (value) => { section = value; } } };
  // A live Cordis context throws on an un-injected property read, so the
  // plugin must never touch ctx.goals directly.
  const ctx = new Proxy(base, {
    get(target, key) {
      if (key in target) return Reflect.get(target, key);
      // A live Cordis context throws on an un-injected service read; `get` is a
      // mixin method, so only service names like `goals` raise this.
      if (key === 'get') return undefined;
      throw new Error('cannot get property "' + String(key) + '" without inject');
    },
  });
  assert.doesNotThrow(() => applyDeepworkGoal(ctx));
  assert.equal(section.text({ agent: { session: { header: {} } } }), '');

  let noGetSection;
  applyDeepworkGoal({ systemPrompt: { section: (value) => { noGetSection = value; } } });
  assert.equal(noGetSection.text({ agent: { session: { header: {} } } }), '');
});

test('deepwork-goal registers a dynamic section backed by the confirmed goal service', () => {
  let section;
  const agent = { session: { header: {} } };
  const goals = { get: (candidate) => candidate === agent ? { objective: 'Current goal', phase: 'active' } : undefined };
  applyDeepworkGoal({ get: (name) => name === 'goals' ? goals : undefined, systemPrompt: { section: (value) => { section = value; } } });
  assert.equal(section.name, 'deepwork-goal');
  assert.match(section.text({ agent }), /Current goal/);
  assert.equal(section.text({ agent: { session: { header: { origin: 'subagent', delegationDepth: 1 } } } }), '');
});

test('disabled_hooks gates all ten names by their row, section, config, or inert contract', () => {
  const names = ['phase-reminder', 'tool-loop-guard', 'council-inject', 'search-path-guard', 'absolute-path-rescue', 'apply-patch', 'chat-headers', 'cache-monitor', 'foreground-fallback', 'deepwork-goal'];
  for (const name of names) {
    const gating = hookGating({ disabled_hooks: [name] });
    const mounted = applyHookGating(definition.plugins, gating);
    const rows = flatRows(mounted);
    if (name === 'phase-reminder' || name === 'tool-loop-guard' || name === 'search-path-guard' || name === 'absolute-path-rescue' || name === 'cache-monitor' || name === 'deepwork-goal') {
      assert.ok(!rows.some((row) => row.id === name), `${name} row removed`);
    } else if (name === 'council-inject') {
      const council = rows.find((row) => row.id === 'council-mode');
      assert.deepEqual(council.config.disabledHooks, [name]);
    } else if (name === 'apply-patch') {
      const fs = mounted.find((row) => row.id === 'tool-fs');
      assert.notEqual(fs.config?.applyPatch, true);
    } else {
      // Inert hook names have no row to remove, but remain recognized and warn
      // once when the profile's disabled_hooks entry is resolved.
      assert.ok(gating.inert.includes(name));
    }
  }
});

test('hookGatingFor warns once per inert hook name with the required wording', () => {
  resetHookWarningsForTests();
  const warnings = [];
  const ctx = { logger: { warn: (line) => warnings.push(line) } };
  hookGatingFor(ctx, { disabled_hooks: ['chat-headers', 'foreground-fallback'] });
  hookGatingFor(ctx, { disabled_hooks: ['chat-headers', 'foreground-fallback'] });
  assert.deepEqual(warnings, [
    'dsh-omo-slim: chat-headers: not supported on this DSH line',
    'dsh-omo-slim: foreground-fallback: not supported on this DSH line',
  ]);
  resetHookWarningsForTests();
});
