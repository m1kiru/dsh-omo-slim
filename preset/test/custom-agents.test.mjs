// R7b: top-level `agents.<id>` entries outside the fixed roster are real roles.
// A custom agent defined by the document compiles into a role row with its own
// tool name and persona; a preset entry with no root definition stays a warning.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { BUNDLED_CONFIG_PATH, loadConfig, mountRoleRows, resetConfigForTests } from '../config.js';
import { parseJsonc } from '../../engine/index.js';

const root = mkdtempSync(join(tmpdir(), 'omds-custom-agent-'));
test.after(() => rmSync(root, { recursive: true, force: true }));

const ENV_KEYS = ['HOME', 'DSH_HOME', 'OH_MY_DSH_SLIM_CONFIG', 'OH_MY_DSH_SLIM_PROFILE_DIR'];

/** A fresh HOME/DSH_HOME plus one explicit document, so no real profile leaks in. */
function fixture(t, name, doc) {
  const base = join(root, name);
  const home = join(base, 'home');
  const dshHome = join(base, 'dsh');
  mkdirSync(home, { recursive: true });
  mkdirSync(dshHome, { recursive: true });
  const path = join(base, 'config.json');
  writeFileSync(path, JSON.stringify(doc, null, 2));

  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.HOME = home;
  process.env.DSH_HOME = dshHome;
  process.env.OH_MY_DSH_SLIM_CONFIG = path;
  delete process.env.OH_MY_DSH_SLIM_PROFILE_DIR;
  resetConfigForTests();

  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetConfigForTests();
  });

  return { base, path };
}

test('a root agent outside the roster compiles into a custom role', (t) => {
  fixture(t, 'custom', {
    preset: 'p',
    agents: {
      'media-gen': {
        model: [{ id: 'claudehub/Qwen-3.8-Max', variant: 'high' }, 'claudehub/gemini-flash-3.8'],
        temperature: 0.2,
        description: 'Image generation',
        prompt: 'You are media-gen.',
        skills: [],
        mcps: [],
      },
    },
    presets: { p: { 'media-gen': { provider: 'claudehub', model: 'Qwen-3.8-Max' } } },
  });

  const loaded = loadConfig();
  const row = loaded.rows.find((entry) => entry.id === 'media-gen');

  assert.ok(row, 'the custom agent has a compiled row');
  assert.equal(row.config.definition.custom, true);
  assert.equal(row.config.definition.toolName, 'subagent_media_gen');
  assert.equal(row.config.model, 'claudehub/Qwen-3.8-Max', 'the selected preset model wins the root list');
  assert.equal(row.config.definition.persona, 'You are media-gen.', 'prompt is the persona');
  assert.equal(row.config.definition.description, 'Image generation');
  assert.equal(loaded.roles['media-gen'].temperature, 0.2);
  assert.equal(loaded.warnings.some((entry) => entry.path === 'agents.media-gen'), false);
});

test('a preset entry alone is a warning, not a role', (t) => {
  fixture(t, 'preset-only', {
    preset: 'p',
    presets: { p: { 'media-gen': { model: 'claudehub/Qwen-3.8-Max' } } },
  });

  const loaded = loadConfig();
  assert.equal(loaded.roles['media-gen'], undefined);
  assert.ok(loaded.warnings.some((entry) => entry.path === 'presets.p.media-gen'));
});

test('an empty root definition is skipped with a warning', (t) => {
  fixture(t, 'empty', {
    preset: 'my-dsh-normal',
    agents: { 'media-gen': {} },
  });

  const loaded = loadConfig();
  assert.equal(loaded.roles['media-gen'], undefined);
  assert.ok(loaded.warnings.some((entry) => entry.path === 'agents.media-gen'));
});

test('the bundled custom agent route matches config/bundled.jsonc', (t) => {
  // No explicit user document: the package-bundled document is the source, so
  // the compiled route must be exactly the first `model` entry of its preset.
  const bundled = parseJsonc(readFileSync(BUNDLED_CONFIG_PATH, 'utf8'));
  const presetName = bundled.preset;
  const first = bundled.presets[presetName]['media-gen'].model;
  const route = typeof first === 'string' ? first : (typeof first[0] === 'string' ? first[0] : first[0].id);
  const [provider, ...rest] = route.split('/');
  fixture(t, 'bundled', {});
  delete process.env.OH_MY_DSH_SLIM_CONFIG;
  resetConfigForTests();

  const loaded = loadConfig();
  const row = loaded.rows.find((entry) => entry.id === 'media-gen');
  assert.ok(row, 'the bundled document defines media-gen');
  assert.equal(row.config.model, provider + '/' + rest.join('/'));
  assert.equal(loaded.roles['media-gen'].provider, provider);
  assert.equal(row.config.definition.description, bundled.agents['media-gen'].description,
    'the root definition supplies the label');
  assert.equal(loaded.warnings.some((entry) => entry.path === 'agents.media-gen'), false);
});

test('the bundled custom agent mounts statically with the fixed roster', () => {
  // Mounting does not depend on the live user document: the package's own
  // `agents.media-gen` is already in the static mount list.
  const rows = mountRoleRows();
  const mediaGen = rows.find((row) => row.id === 'media-gen');
  assert.ok(mediaGen, 'the packaged custom role mounts with the roster');
  assert.equal(mediaGen.config.definition.toolName, 'subagent_media_gen');
  assert.equal(mediaGen.config.model, undefined, 'the route is resolved per request');
});
