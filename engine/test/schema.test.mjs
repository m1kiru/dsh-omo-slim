import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateConfig } from '../schema.js';

const paths = (issues) => issues.map((issue) => issue.path);

test('validateConfig accepts an empty object', () => {
  const result = validateConfig({});
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
});

test('validateConfig accepts a representative valid config', () => {
  const result = validateConfig({
    preset: 'base',
    setDefaultAgent: true,
    questionTimeoutMs: 60000,
    image_routing: 'auto',
    disabled_agents: ['observer'],
    disabled_hooks: ['apply-patch'],
    disabled_commands: ['deepwork'],
    presets: {
      base: {
        extends: 'root',
        agents: {
          oracle: {
            model: ['a/b', { id: 'c/d', variant: 'high' }],
            temperature: 0.2,
            skills: ['*'],
            permission: { task: { '*': 'deny', subagent: 'allow' } },
          },
        },
      },
      root: { agents: {} },
    },
    agents: { fixer: { mcps: ['context7'] } },
    multiplexer: { type: 'tmux', layout: 'tiled', main_pane_size: 50, agents: ['*'] },
    interview: { enabled: false, maxQuestions: 3 },
    backgroundJobs: { mode: 'off', maxSessionsPerAgent: 2 },
    fallback: { enabled: true, maxRetries: 1 },
    council: { presets: { default: { a: 'b' } }, default_preset: 'default' },
    acpAgents: { helper: { command: 'node', args: [], timeoutMs: 0, permissionMode: 'ask' } },
    marketplace: { enabled: true, agents: ['me/pkg'] },
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.valid, true);
});

test('validateConfig reports type errors with paths', () => {
  const result = validateConfig({
    preset: 7,
    setDefaultAgent: 'yes',
    image_routing: 'sometimes',
    disabled_agents: 'observer',
    multiplexer: { type: 'screen', main_pane_size: 500 },
    interview: { maxQuestions: 1.5 },
    fallback: { maxRetries: '3' },
    agents: { oracle: { temperature: 3, model: 42 } },
  });
  assert.equal(result.valid, false);
  const failed = paths(result.errors);
  for (const expected of [
    'preset',
    'setDefaultAgent',
    'image_routing',
    'disabled_agents',
    'multiplexer.type',
    'multiplexer.main_pane_size',
    'interview.maxQuestions',
    'fallback.maxRetries',
    'agents.oracle.temperature',
    'agents.oracle.model',
  ]) {
    assert.ok(failed.includes(expected), `expected an error at ${expected}, got ${failed.join(', ')}`);
  }
});

test('validateConfig rejects a preset cycle shape and missing council presets', () => {
  const result = validateConfig({
    presets: { a: { extends: '' } },
    council: { default_preset: 'default' },
    acpAgents: { helper: { args: [] } },
  });
  assert.equal(result.valid, false);
  const failed = paths(result.errors);
  assert.ok(failed.includes('presets.a.extends'));
  assert.ok(failed.includes('council.presets'));
  assert.ok(failed.includes('acpAgents.helper.command'));
});

test('maxTokens is a positive integer agent override, not an unknown key', () => {
  const valid = validateConfig({ agents: { oracle: { maxTokens: 4096 } } });
  assert.equal(valid.valid, true);
  assert.deepEqual(paths(valid.warnings), []);

  const invalid = validateConfig({ agents: { oracle: { maxTokens: 0 } } });
  assert.equal(invalid.valid, false);
  assert.deepEqual(paths(invalid.errors), ['agents.oracle.maxTokens']);
});

test('unknown keys warn, they do not fail', () => {
  const result = validateConfig({ mystery: true, agents: { oracle: { wat: 1 } } });
  assert.equal(result.valid, true);
  assert.deepEqual(paths(result.warnings), ['mystery', 'agents.oracle.wat']);
});

test('validateConfig accepts mcpServers declarations', () => {
  const good = validateConfig({
    mcpServers: {
      context7: { transport: 'streamable-http', url: 'https://mcp.context7.com/mcp' },
      tools: { transport: 'stdio', command: 'npx', args: ['-y', 'pkg'] },
    },
  });
  assert.deepEqual(good.errors, []);

  const bad = validateConfig({
    mcpServers: {
      'bad name': { transport: 'carrier-pigeon' },
      broken: { transport: 'stdio' },
    },
  });
  assert.equal(bad.valid, false);
  const failed = paths(bad.errors);
  assert.ok(failed.includes('mcpServers.bad name'));
  assert.ok(failed.includes('mcpServers.bad name.transport'));
  assert.ok(failed.includes('mcpServers.broken.command'));
});

test('validateConfig accepts council.seats as an alternative to presets', () => {
  const good = validateConfig({
    council: { seats: [{ id: 'alpha', model: 'kimi/k2' }, { id: 'beta', enabled: false }] },
  });
  assert.deepEqual(good.errors, []);

  const bad = validateConfig({
    council: { seats: [{ id: 'omega' }, { id: 'alpha' }, { id: 'alpha' }, { enabled: true }] },
  });
  assert.equal(bad.valid, false);
  const failed = paths(bad.errors);
  assert.ok(failed.includes('council.seats.0.id'));
  assert.ok(failed.includes('council.seats.2.id'));
  assert.ok(failed.includes('council.seats.3'));
});

test('a council with neither presets nor seats is an error', () => {
  const result = validateConfig({ council: { default_preset: 'default' } });
  assert.equal(result.valid, false);
  assert.ok(paths(result.errors).includes('council.presets'));
});

test('validateConfig rejects non-object roots', () => {
  assert.equal(validateConfig(null).valid, false);
  assert.equal(validateConfig([]).valid, false);
  assert.equal(validateConfig('text').valid, false);
});
