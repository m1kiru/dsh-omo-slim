import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDefaults, resolveConfig } from '../index.js';

test('resolveConfig runs the whole pipeline on a valid JSONC config', () => {
  const result = resolveConfig(`{
    // active preset
    "preset": "work",
    "agents": {
      "oracle": { "temperature": 0.5 }
    },
    "presets": {
      "base": {
        "agents": { "oracle": { "model": "vendor/model", "temperature": 0.1 } }
      },
      "work": {
        "extends": "base",
        "agents": { "fixer": { "model": "vendor/fast" } }
      }
    }
  }`);

  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.effectiveAgents.oracle.model, 'vendor/model');
  assert.equal(result.effectiveAgents.oracle.temperature, 0.5);
  assert.equal(result.effectiveAgents.fixer.model, 'vendor/fast');
  // defaults are filled in
  assert.equal(result.resolvedConfig.multiplexer.type, 'none');
  assert.equal(result.resolvedConfig.interview.maxQuestions, 2);
  // resolved presets are flat
  assert.equal(result.resolvedConfig.presets.work.extends, undefined);
});

test('resolveConfig reports schema errors and skips agent resolution', () => {
  const result = resolveConfig({ preset: 7, disabled_agents: 'observer' });
  assert.equal(result.valid, false);
  const failed = result.errors.map((issue) => issue.path);
  assert.ok(failed.includes('preset'));
  assert.ok(failed.includes('disabled_agents'));
  assert.deepEqual(result.effectiveAgents, {});
});

test('resolveConfig reports preset cycles as errors', () => {
  const result = resolveConfig({
    preset: 'a',
    presets: { a: { extends: 'b', agents: {} }, b: { extends: 'a', agents: {} } },
  });
  assert.equal(result.valid, false);
  assert.match(result.errors[0].message, /cycle/i);
  assert.equal(result.errors[0].path, 'presets');
});

test('resolveConfig reports a missing active preset', () => {
  const result = resolveConfig({ preset: 'ghost', presets: {} });
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].path, 'preset');
  assert.match(result.errors[0].message, /ghost/);
});

test('resolveConfig surfaces JSONC syntax errors without throwing', () => {
  const result = resolveConfig('{ "preset": }');
  assert.equal(result.valid, false);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0].message, /Invalid JSONC/);
});

test('resolveConfig rejects unsupported roots', () => {
  const result = resolveConfig(null);
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].path, '');
});

test('applyDefaults fills nested defaults and preserves explicit values', () => {
  const filled = applyDefaults({ interview: { maxQuestions: 5 }, presets: {} });
  assert.equal(filled.interview.maxQuestions, 5);
  assert.equal(filled.interview.enabled, true);
  assert.equal(filled.fallback.retryDelayMs, 500);
  assert.equal(filled.backgroundJobs.mode, 'native');
  assert.deepEqual(filled.presets, {});
});

test('applyDefaults adds per-agent ACP defaults', () => {
  const filled = applyDefaults({ acpAgents: { helper: { command: 'node', args: ['-e', '0'] } } });
  assert.deepEqual(filled.acpAgents.helper.args, ['-e', '0']);
  assert.equal(filled.acpAgents.helper.timeoutMs, 0);
  assert.equal(filled.acpAgents.helper.permissionMode, 'ask');
  assert.deepEqual(filled.acpAgents.helper.env, {});
});

test('resolveConfig does not mutate the input object', () => {
  const input = { preset: 'x', presets: { x: { agents: {} } }, interview: {} };
  const snapshot = JSON.parse(JSON.stringify(input));
  resolveConfig(input);
  assert.deepEqual(input, snapshot);
});
