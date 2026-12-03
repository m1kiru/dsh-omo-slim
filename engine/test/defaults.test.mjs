import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_AGENT_DEFINITIONS, DEFAULT_DISABLED_AGENTS } from '../defaults.js';

test('default agent definitions expose the upstream skill and MCP filters', () => {
  assert.deepEqual(DEFAULT_AGENT_DEFINITIONS.orchestrator.mcps, ['*', '!context7']);
  assert.deepEqual(DEFAULT_AGENT_DEFINITIONS.explorer.mcps, ['context7', 'gh_grep']);
  assert.deepEqual(DEFAULT_AGENT_DEFINITIONS.oracle.mcps, []);
  assert.deepEqual(DEFAULT_AGENT_DEFINITIONS.explorer.skills, []);
});

test('observer is the only default-disabled agent', () => {
  const disabled = Object.entries(DEFAULT_AGENT_DEFINITIONS)
    .filter(([, entry]) => entry.defaultDisabled === true)
    .map(([roleId]) => roleId);
  assert.deepEqual(disabled, ['observer']);
  assert.deepEqual(DEFAULT_DISABLED_AGENTS, ['observer']);
});

test('protected roles are declared once', () => {
  const protectedRoles = Object.entries(DEFAULT_AGENT_DEFINITIONS)
    .filter(([, entry]) => entry.protected === true)
    .map(([roleId]) => roleId)
    .sort();
  assert.deepEqual(protectedRoles, ['councillor', 'orchestrator']);
});
