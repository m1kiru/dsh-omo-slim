// omo-slim `mcps` / `skills` / `permission` lists enforced on DSH tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { listAllows, toolDecision, installGrants } from '../grants.js';
import { grantFacts } from '../role-composition.js';

test('lists follow the upstream allow, "!name", "*" and "!*" syntax', () => {
  assert.equal(listAllows(['context7'], 'context7'), true);
  assert.equal(listAllows(['context7'], 'camoufox'), false);
  assert.equal(listAllows(['*'], 'camoufox'), true);
  assert.equal(listAllows(['*', '!context7'], 'context7'), false);
  assert.equal(listAllows(['a', '!a'], 'a'), false);
  assert.equal(listAllows(['*', '!*'], 'a'), false);
  assert.equal(listAllows([], 'a'), false);
});

test('MCP grants cover wildcards, exclusions, disabled_mcps and names with "__"', () => {
  const decide = toolDecision({ label: 'x', mcps: ['*', '!context7'], disabledMcps: ['gh_grep'] });
  assert.equal(decide('mcp__camoufox__browse'), undefined);
  assert.equal(decide('read'), undefined);
  assert.match(decide('mcp__context7__query-docs'), /not granted/);
  assert.match(decide('mcp__gh_grep__search'), /not granted/);
  assert.equal(toolDecision({ label: 'x', mcps: ['a__b'] })('mcp__a__b__ping'), undefined);
});

test('skills and permission are enforced', () => {
  const skills = toolDecision({ label: 'x', skills: ['antislop'] });
  assert.equal(skills('skill', { name: 'antislop' }), undefined);
  assert.match(skills('skill', { name: 'other' }), /not granted the skill other/);
  assert.equal(skills('skill', undefined), undefined, 'the tool itself stays listed');
  const permission = toolDecision({ label: 'x', permission: { '*': 'deny', read: 'allow' } });
  assert.equal(permission('read'), undefined);
  assert.match(permission('bash'), /no permission/);
});

test('installation hides denied tools, follows late servers and spares other agents', () => {
  let registered = ['read', 'mcp__context7__q', 'mcp__camoufox__go'];
  const restrictions = [];
  const listeners = [];
  let guard;
  const tools = {
    guard: (callback) => { guard = callback; },
    restrict: (filter) => { restrictions.push(filter.deny); for (const listener of listeners) listener(); },
    getAll: () => registered.map((name) => ({ name })),
  };
  const agent = { ctx: { on: (_event, listener) => listeners.push(listener) } };
  assert.equal(installGrants(agent, tools, { label: 'x', mcps: ['context7'] }), true);
  assert.deepEqual(restrictions, [['mcp__camoufox__go']]);
  registered = [...registered, 'mcp__wordcraft__open'];
  listeners[0]();
  assert.deepEqual(restrictions.at(-1), ['mcp__wordcraft__open']);
  assert.match(guard({ name: 'mcp__camoufox__go', agent, arguments: {} }), /not granted/);
  assert.equal(guard({ name: 'mcp__camoufox__go', agent: {}, arguments: {} }), undefined);
});

test('default grants match upstream when a list is absent', () => {
  const preset = { disabledMcps: [], permissions: {} };
  assert.deepEqual(grantFacts(preset, 'orchestrator', {}).mcps, ['*', '!context7']);
  assert.deepEqual(grantFacts(preset, 'fixer', {}).mcps, []);
  assert.equal('skills' in grantFacts(preset, 'fixer', {}), false);
});

test('OpenCode permission names expand to DSH tools', () => {
  const decide = toolDecision({ label: 'the orchestrator', permission: { edit: 'deny', shell: 'deny', read: 'allow' } });
  for (const name of ['edit', 'write', 'apply_patch', 'bash', 'pwsh']) assert.match(decide(name), /no permission/, name);
  for (const name of ['read', 'grep', 'subagent_explorer']) assert.equal(decide(name), undefined, name);
});
