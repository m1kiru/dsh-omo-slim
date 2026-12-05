// The shipped omo-slim presets are the base layer under a partial user document.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadConfig, resetConfigForTests } from '../config.js';
import { readHostConfig } from '../../lib/config-settings.js';

function load(t, doc) {
  const dir = mkdtempSync(join(tmpdir(), 'omds-layer-'));
  const path = join(dir, 'config.json');
  const previous = process.env.OH_MY_DSH_SLIM_CONFIG;
  process.env.OH_MY_DSH_SLIM_CONFIG = path;
  writeFileSync(path, JSON.stringify(doc));
  resetConfigForTests();
  t.after(() => {
    if (previous === undefined) delete process.env.OH_MY_DSH_SLIM_CONFIG;
    else process.env.OH_MY_DSH_SLIM_CONFIG = previous;
    rmSync(dir, { recursive: true, force: true });
    resetConfigForTests();
  });
  return loadConfig();
}

test('a partial role entry keeps the rest of the bundled role', (t) => {
  const loaded = load(t, { preset: 'default', presets: { default: { explorer: { enabled: true }, oracle: { enabled: true } } } });
  assert.equal(loaded.roles.explorer.provider, 'claudehub');
  assert.equal(loaded.roles.explorer.model, 'Qwen-3.8-Max');
  assert.deepEqual(loaded.roles.explorer.mcps, ['graph-indexer', 'context7', 'camoufox', 'gh_grep']);
  assert.deepEqual(loaded.roles.explorer.skills, ['*']);
  assert.deepEqual(loaded.roles.oracle.mcps, ['graph-indexer', 'context7', 'camoufox']);
  assert.equal(loaded.mcpGrants, true);
});

test('bundled top-level blocks apply under a bundled preset', (t) => {
  const loaded = load(t, { preset: 'default' });
  assert.ok(loaded.roles['media-gen'], 'custom agent from the bundle');
  assert.deepEqual(loaded.config.disabled_hooks, ['phase-reminder']);
});

test('a user route replaces the bundled route without keeping its variant', (t) => {
  const loaded = load(t, { preset: 'default', presets: { default: { explorer: { provider: 'acme', model: 'm1' } } } });
  assert.equal(loaded.roles.explorer.provider, 'acme');
  assert.equal(loaded.roles.explorer.model, 'm1');
  assert.equal(loaded.roles.explorer.variant, undefined);
});

test('an explicit empty grant list wins over the bundle', (t) => {
  const loaded = load(t, { preset: 'default', presets: { default: { explorer: { mcps: [] } } } });
  assert.deepEqual(loaded.roles.explorer.mcps, []);
});

test('a preset the bundle does not ship is left alone', (t) => {
  const loaded = load(t, { preset: 'mine', presets: { mine: { explorer: { enabled: true } } } });
  assert.equal(loaded.roles['media-gen'], undefined);
  assert.equal(loaded.mcpGrants, false);
});

test('schema-filled empty lists in native settings are not user intent', () => {
  const filled = { enabled: true, tools: [], deny: [], mcps: [] };
  const entry = {
    ns: 'dsh-omo-slim',
    value: { preset: 'default', presets: { default: { explorer: { ...filled }, oracle: { ...filled } } }, orchestrator: { mcps: [] } },
    user: { preset: 'default', presets: { default: { explorer: { enabled: true }, oracle: { enabled: true, mcps: [] } } } },
  };
  const doc = readHostConfig({ get: () => ({ describe: () => [entry] }) });
  assert.deepEqual(doc.presets.default.explorer, { enabled: true });
  assert.deepEqual(doc.presets.default.oracle, { enabled: true, mcps: [] });
  assert.deepEqual(doc.orchestrator, {});
});
