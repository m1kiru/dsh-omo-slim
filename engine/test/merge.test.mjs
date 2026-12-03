import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyListFilter, deepMerge, getEffectiveAgents, mergeAgentOverrides } from '../resolve.js';

test('mergeAgentOverrides deep-merges nested objects', () => {
  const merged = mergeAgentOverrides(
    { permission: { task: { '*': 'deny' }, edit: 'allow' }, model: 'a/b' },
    { permission: { task: { subagent: 'allow' } }, temperature: 0.3 },
  );
  assert.deepEqual(merged.permission, {
    task: { '*': 'deny', subagent: 'allow' },
    edit: 'allow',
  });
  assert.equal(merged.model, 'a/b');
  assert.equal(merged.temperature, 0.3);
});

test('mergeAgentOverrides replaces top-level arrays whole', () => {
  const merged = mergeAgentOverrides(
    { skills: ['a', 'b'], mcps: ['x'] },
    { skills: ['c'] },
  );
  assert.deepEqual(merged.skills, ['c']);
  assert.deepEqual(merged.mcps, ['x']);
});

test('mergeAgentOverrides lets scalars override', () => {
  const merged = mergeAgentOverrides({ model: 'old/model', variant: 'low' }, { model: 'new/model' });
  assert.equal(merged.model, 'new/model');
  assert.equal(merged.variant, 'low');
});

test('mergeAgentOverrides does not mutate its inputs', () => {
  const base = { permission: { task: { '*': 'deny' } } };
  const override = { permission: { task: { subagent: 'allow' } } };
  mergeAgentOverrides(base, override);
  assert.deepEqual(base, { permission: { task: { '*': 'deny' } } });
  assert.deepEqual(override, { permission: { task: { subagent: 'allow' } } });
});

test('deepMerge replaces arrays and merges objects', () => {
  assert.deepEqual(deepMerge({ a: [1, 2], b: { c: 1 } }, { a: [3], b: { d: 2 } }), {
    a: [3],
    b: { c: 1, d: 2 },
  });
});

test('inheritModelFrom clears the inherited route', () => {
  const merged = mergeAgentOverrides(
    { model: 'vendor/model', variant: 'high' },
    { inheritModelFrom: 'orchestrator' },
  );
  assert.equal(merged.inheritModelFrom, 'orchestrator');
  assert.equal(merged.model, undefined);
  assert.equal(merged.variant, undefined);
});

test('inheritModelFrom also drops a stale provider field', () => {
  const merged = mergeAgentOverrides({ provider: 'x', model: 'vendor/model' }, { inheritModelFrom: 'session' });
  assert.equal(merged.provider, undefined);
  assert.equal(merged.model, undefined);
});

test('an explicit model replaces a stale inherit directive', () => {
  const merged = mergeAgentOverrides({ inheritModelFrom: 'orchestrator' }, { model: 'vendor/new' });
  assert.equal(merged.model, 'vendor/new');
  assert.equal(merged.inheritModelFrom, undefined);
});

test('inheritModelFrom survives a non-model override', () => {
  const merged = mergeAgentOverrides({ inheritModelFrom: 'orchestrator' }, { temperature: 0.4 });
  assert.equal(merged.inheritModelFrom, 'orchestrator');
  assert.equal(merged.temperature, 0.4);
});

test('an invalid inheritModelFrom target does not clear the route', () => {
  const merged = mergeAgentOverrides({ model: 'vendor/model' }, { inheritModelFrom: 'nonsense' });
  assert.equal(merged.model, 'vendor/model');
});

test('applyListFilter "*" returns everything', () => {
  assert.deepEqual(applyListFilter(['a', 'b', 'c'], ['*']), ['a', 'b', 'c']);
});

test('applyListFilter "!x" returns everything except x', () => {
  assert.deepEqual(applyListFilter(['a', 'b', 'c'], ['!b']), ['a', 'c']);
});

test('applyListFilter selection keeps the requested names only', () => {
  assert.deepEqual(applyListFilter(['a', 'b', 'c'], ['a', 'c']), ['a', 'c']);
});

test('applyListFilter wildcard with exclusion removes x', () => {
  assert.deepEqual(applyListFilter(['a', 'b', 'c'], ['*', '!x']), ['a', 'b', 'c']);
  assert.deepEqual(applyListFilter(['a', 'x', 'c'], ['*', '!x']), ['a', 'c']);
});

test('applyListFilter removal wins over explicit addition', () => {
  assert.deepEqual(applyListFilter(['a', 'b'], ['a', '!a']), []);
});

test('applyListFilter with an empty filter selects nothing', () => {
  assert.deepEqual(applyListFilter(['a', 'b'], []), []);
});

test('applyListFilter with missing filter returns a copy', () => {
  const items = ['a'];
  const result = applyListFilter(items, undefined);
  assert.deepEqual(result, ['a']);
  assert.notEqual(result, items);
});

test('getEffectiveAgents resolves preset and applies root overrides on top', () => {
  const agents = getEffectiveAgents({
    preset: 'base',
    presets: {
      base: { agents: { oracle: { model: 'preset/model', temperature: 0.1 } } },
    },
    agents: { oracle: { temperature: 0.9 }, fixer: { model: 'root/model' } },
  });
  assert.equal(agents.oracle.model, 'preset/model');
  assert.equal(agents.oracle.temperature, 0.9);
  assert.equal(agents.fixer.model, 'root/model');
});

test('getEffectiveAgents without preset returns root agents only', () => {
  const agents = getEffectiveAgents({ agents: { explorer: { model: 'a/b' } } });
  assert.deepEqual(agents, { explorer: { model: 'a/b' } });
});

test('getEffectiveAgents throws for an undefined active preset', () => {
  assert.throws(
    () => getEffectiveAgents({ preset: 'nope', presets: {} }),
    (error) => error.code === 'PRESET_MISSING',
  );
});
