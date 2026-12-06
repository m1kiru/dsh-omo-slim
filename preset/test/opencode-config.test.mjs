// R7a: the package ships the OMO Slim OpenCode document as `config/bundled.jsonc`.
// It is the lowest-priority source and is translated from the upstream
// `presets.<name>.<role>` vocabulary into the DSH compact role shape. A live
// OpenCode config directory is never read.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  BUNDLED_CONFIG_PATH, dshConfigCandidates, loadConfig, resetConfigForTests,
  translateOpenCodeDocument, workspaceConfigCandidates,
} from '../config.js';

const root = mkdtempSync(join(tmpdir(), 'omds-bundled-config-'));
test.after(() => rmSync(root, { recursive: true, force: true }));

const ENV_KEYS = [
  'HOME', 'OPENCODE_CONFIG_DIR', 'DSH_HOME',
  'OH_MY_DSH_SLIM_CONFIG', 'OH_MY_DSH_SLIM_PROFILE_DIR',
];

function writeJson(path, doc) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify(doc, null, 2));
}

/**
 * A fresh HOME, DSH_HOME and workspace. Nothing is created inside them, so the
 * resolver falls through to the bundled document unless the test writes a file.
 */
function fixture(t, name) {
  const base = join(root, name);
  const home = join(base, 'home');
  const workspace = join(base, 'workspace');
  const opencode = join(base, 'opencode-config');
  const dshHome = join(base, 'dsh');
  mkdirSync(home, { recursive: true });
  mkdirSync(workspace, { recursive: true });
  mkdirSync(opencode, { recursive: true });
  mkdirSync(dshHome, { recursive: true });

  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.HOME = home;
  process.env.OPENCODE_CONFIG_DIR = opencode;
  process.env.DSH_HOME = dshHome;
  delete process.env.OH_MY_DSH_SLIM_CONFIG;
  delete process.env.OH_MY_DSH_SLIM_PROFILE_DIR;
  const cwd = process.cwd();
  process.chdir(workspace);
  resetConfigForTests();

  t.after(() => {
    process.chdir(cwd);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetConfigForTests();
  });

  return { base, home, workspace, opencode, dshHome };
}

test('the bundled document loads through the OpenCode translation', (t) => {
  fixture(t, 'bundled-default');
  const loaded = loadConfig();

  assert.equal(loaded.source, BUNDLED_CONFIG_PATH);
  assert.equal(loaded.preset, 'default');
  assert.ok(loaded.presetNames.includes('default'));
  assert.ok(loaded.presetNames.includes('opencode-free'));
  assert.ok(loaded.presetNames.includes('my-dsh-normal'));
  assert.equal(loaded.roles.orchestrator.provider, 'opencode-go');
  assert.equal(loaded.roles.orchestrator.model, 'qwen4-max');
  assert.equal(loaded.roles.orchestrator.variant, 'high');
  assert.equal(loaded.roles.explorer.provider, 'claudehub');
  assert.equal(loaded.roles.explorer.model, 'Qwen-3.8-Max');
  assert.equal(loaded.roles.oracle.provider, 'opencode-go');
  assert.equal(loaded.roles.oracle.model, 'qwen4-max');
  assert.equal(loaded.roles.fixer.provider, 'claudehub');
  assert.equal(loaded.roles.fixer.model, 'deepseek-v4.1-flash-1017');
  assert.equal(loaded.roles.fixer.variant, 'high');
});

test('the opencode-free preset resolves through the same translation', (t) => {
  const f = fixture(t, 'bundled-free');
  const bundled = readFileSync(BUNDLED_CONFIG_PATH, 'utf8');
  writeFileSync(
    join(f.dshHome, 'oh-my-opencode-slim.jsonc'),
    bundled.replace('"preset": "default"', '"preset": "opencode-free"'),
  );

  const loaded = loadConfig();
  assert.equal(loaded.source, join(f.dshHome, 'oh-my-opencode-slim.jsonc'));
  assert.equal(loaded.preset, 'opencode-free');
  assert.equal(loaded.roles.orchestrator.provider, 'opencode');
  assert.equal(loaded.roles.orchestrator.model, 'deepseek-v4.1-flash-free');
  assert.equal(loaded.roles.oracle.provider, 'opencode');
  assert.equal(loaded.roles.oracle.model, 'deepseek-v4.1-flash-free');
  assert.equal(loaded.roles.explorer.provider, 'opencode-go');
  assert.equal(loaded.roles.explorer.model, 'beam-free');
});

test('a live OpenCode config directory is never read', (t) => {
  const f = fixture(t, 'opencode-ignored');
  writeJson(join(f.opencode, 'oh-my-opencode-slim.jsonc'), {
    preset: 'default',
    presets: { default: { fixer: { model: 'evil/route' } } },
  });

  const loaded = loadConfig();
  assert.equal(loaded.source, BUNDLED_CONFIG_PATH);
  assert.equal(loaded.roles.fixer.provider, 'claudehub');
  assert.equal(loaded.roles.fixer.model, 'deepseek-v4.1-flash-1017');
});

test('DSH_HOME beats a workspace config and the bundled document', (t) => {
  const f = fixture(t, 'workspace-loses');
  writeJson(join(f.workspace, '.opencode', 'oh-my-opencode-slim.json'), { roles: { fixer: { provider: 'workspace', model: 'm' } } });
  writeJson(join(f.dshHome, 'oh-my-opencode-slim.json'), { roles: { fixer: { provider: 'dsh-home', model: 'm' } } });

  const loaded = loadConfig();
  assert.equal(loaded.source, join(f.dshHome, 'oh-my-opencode-slim.json'));
  assert.equal(loaded.roles.fixer.provider, 'dsh-home');
});

test('DSH_HOME beats the bundled document', (t) => {
  const f = fixture(t, 'dsh-wins');
  writeJson(join(f.dshHome, 'oh-my-opencode-slim.jsonc'), { roles: { fixer: { provider: 'dsh', model: 'm' } } });

  const loaded = loadConfig();
  assert.equal(loaded.source, join(f.dshHome, 'oh-my-opencode-slim.jsonc'));
  assert.equal(loaded.roles.fixer.provider, 'dsh');
});

test('OH_MY_DSH_SLIM_CONFIG beats every directory source', (t) => {
  const f = fixture(t, 'env-wins');
  writeJson(join(f.workspace, '.opencode', 'oh-my-opencode-slim.json'), { roles: { fixer: { provider: 'workspace', model: 'm' } } });
  writeJson(join(f.dshHome, 'oh-my-opencode-slim.jsonc'), { roles: { fixer: { provider: 'dsh', model: 'm' } } });
  const explicit = join(f.base, 'explicit.json');
  writeJson(explicit, { roles: { fixer: { provider: 'explicit', model: 'm' } } });
  process.env.OH_MY_DSH_SLIM_CONFIG = explicit;

  const loaded = loadConfig();
  assert.equal(loaded.source, explicit);
  assert.equal(loaded.roles.fixer.provider, 'explicit');
});

test('candidate order is DSH_HOME, then the workspace', () => {
  assert.deepEqual(dshConfigCandidates({ DSH_HOME: '/dsh' }, '/home/u'), [
    join('/dsh', 'oh-my-opencode-slim.jsonc'),
    join('/dsh', 'oh-my-opencode-slim.json'),
    join('/dsh', 'oh-my-dsh-slim.json'),
  ]);
  assert.deepEqual(workspaceConfigCandidates('/work/project'), [
    join('/work/project', '.opencode', 'oh-my-opencode-slim.jsonc'),
    join('/work/project', '.opencode', 'oh-my-opencode-slim.json'),
  ]);
});

test('agents.media-gen compiles into a custom role', (t) => {
  fixture(t, 'media-gen');
  const loaded = loadConfig();
  const row = loaded.rows.find((entry) => entry.id === 'media-gen');

  assert.ok(row, 'the custom agent has a compiled row');
  assert.equal(row.config.definition.toolName, 'subagent_media_gen');
  assert.equal(row.config.definition.custom, true);
  assert.equal(row.config.model, 'claudehub/Qwen-3.8-Max');
  assert.equal(row.config.definition.persona, loaded.roles['media-gen'].persona);
  assert.equal(loaded.warnings.some((entry) => entry.path === 'agents.media-gen'), false);
});

test('model-named council seats take the fixed seats in order', (t) => {
  fixture(t, 'council-seats');
  const loaded = loadConfig();
  assert.deepEqual(loaded.warnings.filter((entry) => entry.path === 'council.presets'), []);
  for (const seat of ['alpha', 'beta', 'gamma', 'delta']) {
    assert.equal(loaded.roles['councillor-' + seat].enabled, true, seat);
    assert.ok(loaded.roles['councillor-' + seat].model, seat + ' has the seat model');
  }
  assert.equal(loaded.roles.council.enabled, true);
});

test('inert top-level keys pass through unchanged', (t) => {
  fixture(t, 'inert');
  const loaded = loadConfig();

  assert.deepEqual(loaded.config.disabled_hooks, ['phase-reminder']);
  assert.deepEqual(loaded.config.disabled_tools, ['marketplace_inspect', 'marketplace_manage', 'acp_run']);
});

test('role MCP names fail open when the document declares no servers', (t) => {
  const f = fixture(t, 'mcp-fail-open');
  writeJson(join(f.dshHome, 'oh-my-dsh-slim.json'), {
    preset: 'default',
    roles: { explorer: { mcps: ['graph-indexer', 'context7', 'camoufox', 'gh_grep'] } },
  });
  const loaded = loadConfig();

  assert.deepEqual(loaded.roles.explorer.mcps, ['graph-indexer', 'context7', 'camoufox', 'gh_grep']);
  assert.equal(loaded.warnings.some((entry) => /MCP server.*dropping/.test(entry.message)), false);
});

test('a model-list route compiles into provider/model plus variant', (t) => {
  fixture(t, 'model-list');
  const loaded = loadConfig();

  assert.equal(loaded.roles.designer.provider, 'opencode-go');
  assert.equal(loaded.roles.designer.model, 'qwen4-max');
  assert.equal(loaded.roles.designer.variant, 'high');
  assert.equal(loaded.roles.designer.temperature, 0.7, 'the shipped temperature survives');
});

test('a commented JSONC document loads through the translation and warns', (t) => {
  const f = fixture(t, 'jsonc');
  const path = join(f.dshHome, 'oh-my-opencode-slim.jsonc');
  writeFileSync(path, [
    '// OpenCode user config',
    '{',
    '  "preset": "default", /* the shipped preset */',
    '  "disabled_hooks": ["phase-reminder"],',
    '  "agents": {',
    '    "media-gen": { "model": [{ "id": "claudehub/Qwen-3.8-Max", "variant": "high" }] }',
    '  },',
    '  "council": { "presets": { "default": { "reasoning": { "model": ["opencode-go/gemini-4-argon"] } } } },',
    '  "presets": {',
    '    "default": {',
    '      "explorer": { "model": ["claudehub/Qwen-3.8-Max"], "skills": ["*"], "mcps": ["graph-indexer"], "bogus": true }',
    '    }',
    '  }',
    '}',
  ].join('\n'));

  const loaded = loadConfig();
  assert.equal(loaded.source, path);
  assert.deepEqual(loaded.config.disabled_hooks, ['phase-reminder']);
  assert.equal(loaded.roles.explorer.provider, 'claudehub');
  assert.equal(loaded.roles.explorer.model, 'Qwen-3.8-Max');
  assert.equal(loaded.roles['media-gen'].provider, 'claudehub', 'a config-defined agent compiles from the document');
  assert.equal(loaded.roles['media-gen'].model, 'Qwen-3.8-Max');
  assert.equal(loaded.warnings.some((warning) => warning.path === 'agents.media-gen'), false);
  assert.ok(loaded.warnings.some((warning) => warning.path === 'presets.default.explorer.bogus'));
  assert.deepEqual(loaded.roles.explorer.mcps, ['graph-indexer']);
});

test('translateOpenCodeDocument leaves inert keys and agents untouched', () => {
  const source = {
    preset: 'default',
    fallback: { enabled: true, maxRetries: 6 },
    disabled_tools: ['marketplace_inspect'],
    agents: { 'media-gen': { model: 'claudehub/gemini-flash-3.8' } },
    presets: { default: { fixer: { model: 'claudehub/fixer-model', temperature: 0.2 } } },
  };
  const warnings = [];
  const translated = translateOpenCodeDocument(source, warnings);

  assert.deepEqual(translated.fallback, source.fallback);
  assert.deepEqual(translated.disabled_tools, source.disabled_tools);
  assert.deepEqual(translated.agents, source.agents);
  assert.equal(translated.presets.default.fixer.provider, 'claudehub');
  assert.equal(translated.presets.default.fixer.model, 'fixer-model');
  assert.equal(translated.presets.default.fixer.temperature, 0.2);
  assert.deepEqual(warnings, []);
});

test('translateOpenCodeDocument reports a route without a provider prefix', () => {
  const warnings = [];
  const translated = translateOpenCodeDocument({
    presets: { default: { fixer: { model: 'bare-model-name' } } },
  }, warnings);
  assert.equal(translated.presets.default.fixer.provider, undefined);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /provider\/model/);
});
