// Behavioral hooks v1: the pure loop-guard counter, the phase-reminder text,
// and the disabled_hooks gate. No host is booted; the hooks are ordinary
// modules whose integration points are covered by test/runtime.test.mjs.
import '../../test/isolate-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  applyHookGating, hookGating, hookGatingFor, resetHookWarningsForTests,
} from '../config.js';
import { definition, resolvedDefinition } from '../preset.js';
import { apply as applyPhaseReminder } from '../phase-reminder.js';
import { apply as applyCouncilMode } from '../council-mode.js';
import {
  DEFAULT_BLOCK_THRESHOLD, DEFAULT_WARN_THRESHOLD, INERT_MESSAGE,
  apply as applyLoopGuard,
  canonicalJson, createLoopGuard, hashArgs, warnText,
} from '../tool-loop-guard.js';
import { PHASES, phaseReminderText } from '../phase-reminder.js';

// ----------------------------------------------------------------- loop guard

test('the third identical call warns and the fifth blocks', () => {
  const guard = createLoopGuard();
  assert.equal(guard.record('read', { path: '/a' }), 'ok');
  assert.equal(guard.record('read', { path: '/a' }), 'ok');
  assert.equal(guard.record('read', { path: '/a' }), 'warn');
  assert.equal(guard.record('read', { path: '/a' }), 'warn');
  assert.equal(guard.record('read', { path: '/a' }), 'block');
  assert.equal(guard.record('read', { path: '/a' }), 'block');
  assert.equal(DEFAULT_WARN_THRESHOLD, 3);
  assert.equal(DEFAULT_BLOCK_THRESHOLD, 5);
});

test('a different call resets the run, including the tool name alone', () => {
  const guard = createLoopGuard();
  guard.record('read', { path: '/a' });
  guard.record('read', { path: '/a' });
  assert.equal(guard.record('read', { path: '/b' }), 'ok', 'different arguments restart at 1');
  assert.equal(guard.count, 1);
  guard.record('read', { path: '/b' });
  assert.equal(guard.record('grep', { path: '/b' }), 'ok', 'different tool restarts too');
  assert.equal(guard.count, 1);
});

test('record accepts a canonical string and ignores key order', () => {
  const guard = createLoopGuard();
  guard.record('edit', { a: 1, b: 2 });
  guard.record('edit', { b: 2, a: 1 });
  assert.equal(guard.count, 2, 'the same object in another key order is the same call');
  assert.equal(canonicalJson({ b: [1, { d: 2, c: 3 }], a: null }), '{"a":null,"b":[1,{"c":3,"d":2}]}');
  assert.equal(hashArgs('{"a":1}'), hashArgs({ a: 1 }));
});

test('reset clears the run', () => {
  const guard = createLoopGuard();
  guard.record('read', { path: '/a' });
  guard.record('read', { path: '/a' });
  guard.reset();
  assert.equal(guard.count, 0);
  assert.equal(guard.record('read', { path: '/a' }), 'ok', 'the first call after reset is ok again');
});

test('thresholds are configurable and a non-positive value keeps the default', () => {
  const strict = createLoopGuard({ warnThreshold: 1, blockThreshold: 2 });
  assert.equal(strict.record('read', {}), 'warn');
  assert.equal(strict.record('read', {}), 'block');
  const fallback = createLoopGuard({ warnThreshold: 0, blockThreshold: -1 });
  assert.equal(fallback.record('read', {}), 'ok');
});

test('the warning names the tool, the run length, and the way out', () => {
  const text = warnText('read', 3);
  assert.match(text, /3 identical "read" calls/);
  assert.match(text, /change the arguments, use a different tool, or report the blocker/);
});

test('the inert degradation message is the specified sentence', () => {
  assert.equal(INERT_MESSAGE, 'tool-loop-guard: host lacks tool-execute interception on this DSH line, guard inert');
});

test('apply installs confirmed pre/post interception and block behavior', async () => {
  const listeners = new Map();
  const warnings = [];
  applyLoopGuard({
    on: (event, listener, options) => listeners.set(event, { listener, options }),
    logger: { warn: (message) => warnings.push(String(message)) },
  });
  assert.ok(listeners.has('tools/pre-execute'));
  assert.ok(listeners.has('tools/post-execute'));
  assert.equal(listeners.get('tools/pre-execute').options.global, true);
  const agent = {};
  const pre = listeners.get('tools/pre-execute').listener;
  let nextCalls = 0;
  let result;
  for (let i = 0; i < 5; i += 1) {
    result = await pre({ agent, name: 'read', arguments: { path: '/same' } }, () => { nextCalls += 1; return { kind: 'allow' }; });
  }
  assert.equal(nextCalls, 4, 'the fifth duplicate is denied before tool execution');
  assert.equal(result.kind, 'deny');
  assert.match(result.reason, /5 identical/);
  assert.deepEqual(warnings, []);
});

test('apply attaches warning text to the third successful result', () => {
  const listeners = new Map();
  applyLoopGuard({ on: (event, listener) => listeners.set(event, listener) });
  const agent = {};
  const pre = listeners.get('tools/pre-execute');
  const post = listeners.get('tools/post-execute');
  let exec;
  for (let i = 0; i < 3; i += 1) {
    exec = { agent, name: 'read', arguments: { path: '/same' } };
    pre(exec, () => undefined);
  }
  const decision = post(exec, { isError: false, content: [{ type: 'text', text: 'ok' }] }, () => undefined);
  assert.equal(decision.kind, 'accept');
  assert.match(decision.content.at(-1).text, /3 identical "read" calls/);
});

test('apply warns once and stays inert if tool execution interception is absent', () => {
  const warnings = [];
  const ctx = { logger: { warn: (message) => warnings.push(String(message)) } };
  applyLoopGuard(ctx);
  applyLoopGuard(ctx);
  assert.deepEqual(warnings, ['dsh-omo-slim: ' + INERT_MESSAGE]);
});

// -------------------------------------------------------------- phase reminder

test('every phase has its own reminder text', () => {
  assert.deepEqual([...PHASES], ['plan', 'dispatch', 'reconcile', 'verify']);
  for (const phase of PHASES) {
    const text = phaseReminderText(phase);
    assert.match(text, /Orchestrator phase discipline/);
    assert.match(text, /plan -> dispatch -> reconcile -> verify/);
  }
  assert.match(phaseReminderText('reconcile'), /A report is not completion/);
  assert.match(phaseReminderText('verify'), /final checks exactly once/);
  assert.match(phaseReminderText('dispatch'), /do not redo the work of a lane you just started/);
  assert.equal(phaseReminderText('unknown'), phaseReminderText('all'), 'an unknown phase falls back to the whole procedure');
  assert.match(phaseReminderText('all'), /Run the final checks once, on the settled state/);
});

test('the phase reminder renders for the top-level agent only', () => {
  let section;
  applyPhaseReminder({ systemPrompt: { section: (value) => { section = value; } } });
  assert.ok(section);
  assert.equal(section.order, 116.9);
  assert.equal(section.interpolate, false);
  assert.equal(section.text({ agent: undefined }), '');
  assert.equal(section.text({ agent: { session: { header: { origin: 'subagent', delegationDepth: 1 } } } }), '');
  assert.match(section.text({ agent: { session: { header: {} } } }), /plan -> dispatch -> reconcile -> verify/);
});

// ------------------------------------------------------------- disabled_hooks

test('hookGating maps implemented hooks and leaves unknown names alone', () => {
  const gating = hookGating({ disabled_hooks: ['phase-reminder', 'council-inject', 'deepwork-goal', 'not-a-hook'] });
  assert.deepEqual([...gating.disabledRows], ['phase-reminder', 'deepwork-goal']);
  assert.equal(gating.councilDisabled, true);
  assert.deepEqual(gating.unknown, ['not-a-hook']);
});

test('a disabled phase-reminder row is dropped from the preset', () => {
  const previous = process.env.OH_MY_DSH_SLIM_CONFIG;
  const dir = mkdtempSync(join(tmpdir(), 'omds-hooks-defaults-'));
  process.env.OH_MY_DSH_SLIM_CONFIG = join(dir, 'absent.json');
  try {
    const before = resolvedDefinition({ logger: { warn: () => {} } });
    assert.ok(before.plugins.some((row) => row.group && row.config.some((child) => child.id === 'phase-reminder')));
    const gating = hookGating({ disabled_hooks: ['phase-reminder'] });
    const after = applyHookGating(definition.plugins, gating);
    const rows = after.flatMap((row) => (row.group ? row.config : [row]));
    assert.ok(!rows.some((row) => row.id === 'phase-reminder'), 'the phase-reminder row is gone');
    assert.ok(rows.some((row) => row.id === 'tool-loop-guard'), 'the other hook row survives');
    assert.ok(rows.some((row) => row.id === 'early-close-context'), 'unrelated rows survive');
  } finally {
    if (previous === undefined) delete process.env.OH_MY_DSH_SLIM_CONFIG;
    else process.env.OH_MY_DSH_SLIM_CONFIG = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a disabled tool-loop-guard row is dropped; the other hook survives', () => {
  const gating = hookGating({ disabled_hooks: ['tool-loop-guard'] });
  const rows = applyHookGating(definition.plugins, gating).flatMap((row) => (row.group ? row.config : [row]));
  assert.ok(!rows.some((row) => row.id === 'tool-loop-guard'));
  assert.ok(rows.some((row) => row.id === 'phase-reminder'));
});

test('council-inject keeps the council rows and only silences the section', () => {
  const gating = hookGating({ disabled_hooks: ['council-inject'] });
  const rows = applyHookGating(definition.plugins, gating).flatMap((row) => (row.group ? row.config : [row]));
  assert.ok(rows.some((row) => row.id === 'council-mode'), 'the council module is still mounted for the role rows');
  const council = rows.find((row) => row.id === 'council-mode');
  assert.deepEqual(council.config.disabledHooks, ['council-inject']);
});

test('a disabled council section registers nothing', () => {
  let registered = false;
  const ctx = { systemPrompt: { section: () => { registered = true; } }, logger: { warn: () => {} } };
  applyCouncilMode(ctx, { disabledHooks: ['council-inject'] });
  assert.equal(registered, false, 'the section is suppressed, not emptied');
});

test('other enum values are no-ops that warn once per unknown name', () => {
  resetHookWarningsForTests();
  const warnings = [];
  const ctx = { logger: { warn: (message) => warnings.push(String(message)) } };
  const gating = hookGatingFor(ctx, { disabled_hooks: ['not-a-hook', 'unknown-too', 'phase-reminder'] });
  assert.deepEqual([...gating.disabledRows], ['phase-reminder']);
  assert.equal(warnings.length, 2, 'one warning per unknown name');
  assert.ok(warnings.every((line) => /hook (not-a-hook|unknown-too) not implemented in DSH port v1/.test(line)));
  hookGatingFor(ctx, { disabled_hooks: ['not-a-hook'] });
  assert.equal(warnings.length, 2, 'the same name warns only once');
  resetHookWarningsForTests();
});

test('a profile document gates its own rows, not the active session config', () => {
  const previous = process.env.OH_MY_DSH_SLIM_CONFIG;
  const dir = mkdtempSync(join(tmpdir(), 'omds-hooks-'));
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({ disabled_hooks: [] }));
  process.env.OH_MY_DSH_SLIM_CONFIG = file;
  try {
    const resolved = resolvedDefinition({ logger: { warn: () => {} } }, { disabled_hooks: ['phase-reminder'] });
    const rows = resolved.plugins.flatMap((row) => (row.group ? row.config : [row]));
    assert.ok(!rows.some((row) => row.id === 'phase-reminder'), 'the profile document wins');
  } finally {
    if (previous === undefined) delete process.env.OH_MY_DSH_SLIM_CONFIG;
    else process.env.OH_MY_DSH_SLIM_CONFIG = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
