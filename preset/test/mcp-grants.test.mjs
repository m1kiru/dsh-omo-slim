// Host-global MCP tools are visible to every agent, so a role's grant list is
// enforced by a scoped guard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpGrantGuard } from '../role-composition.js';

test('the guard denies MCP servers the role was not granted', () => {
  const guard = mcpGrantGuard('explorer', ['context7', 'gh_grep']);
  assert.equal(guard({ name: 'mcp__context7__query-docs' }), undefined);
  assert.equal(guard({ name: 'mcp__gh_grep__searchGitHub' }), undefined);
  assert.equal(guard({ name: 'read' }), undefined);
  assert.match(guard({ name: 'mcp__camoufox__browse' }), /explorer.*mcp__camoufox__browse/);
});

test('an empty grant list denies every MCP tool', () => {
  assert.match(mcpGrantGuard('fixer', [])({ name: 'mcp__context7__query-docs' }), /not granted/);
});
