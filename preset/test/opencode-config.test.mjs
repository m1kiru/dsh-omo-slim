// R6: the OpenCode config directory is the lowest-priority configuration
// source. These tests build temporary HOME/workspace trees, so the developer's
// real ~/.config/opencode is never read or changed.
import '../../test/isolate-env.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  loadConfig, openCodeConfigCandidates, openCodeConfigDir, resetConfigForTests,
} from '../config.js';

const root = mkdtempSync(join(tmpdir(), 'omds-opencode-config-'));
test.after(() => rmSync(root, { recursive: true, force: true }));

const ENV_KEYS = [
  'HOME', 'OPENCODE_CONFIG_DIR', 'DSH_HOME',
  'OH_MY_DSH_SLIM_CONFIG', 'OH_MY_DSH_SLIM_PROFILE_DIR',
];

/** An OpenCode-shaped document: an extra agent plus model-named council seats. */
const OPENCODE_DOC = {
  preset: 'default',
  disabled_hooks: ['phase-reminder'],
  disabled_tools: ['marketplace_inspect'],
  agents: {
    'media-gen': { model: 'claudehub/gemini-flash-3.8', temperature: 0.2 },
    council: { model: 'claudehub/gemini-4-carbon' },
  },
  council: {
    default_preset: 'default',
    presets: {
      default: {
        reasoning: { model: 'opencode-go/gemini-4-argon' },
        kimi: { model: 'opencode-go/kimi-k3.1-pro' },
      },
    },
  },
  presets: {
    default: {
      orchestrator: { model: 'opencode-go/qwen4-max', skills: ['*'], mcps: [] },
      explorer: { provider: 'claudehub', model: 'Qwen-3.8-Max', skills: ['*'], mcps: [] },
      oracle: { provider: 'opencode-go', model: 'qwen4-max', skills: [], mcps: [] },
      designer: { provider: 'claudehub', model: 'qwen4-max', skills: [], mcps: [] },
      fixer: { provider: 'claudehub', model: 'deepseek-v4.1-flash-1017', skills: ['*'], mcps: [] },
      'media-gen': { model: 'claudehub/Qwen-3.8-Max', skills: [], mcps: [] },
    },
  },
};

/** The real OpenCode shape: model lists with variants, no separate provider. */
const MODEL_LIST_DOC = {
  preset: 'default',
  agents: { 'media-gen': { model: [{ id: 'claudehub/Qwen-3.8-Max', variant: 'high' }] } },
  council: { presets: { default: { reasoning: { model: ['opencode-go/gemini-4-argon'] } } } },
  presets: {
    default: {
      orchestrator: { model: [{ id: 'opencode-go/qwen4-max', variant: 'high' }, 'claudehub/qwen4-max'] },
      fixer: { model: [{ id: 'claudehub/deepseek-v4.1-flash-1017', variant: 'high' }], skills: ['*'], mcps: [] },
    },
  },
};

function writeJson(path, doc) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify(doc, null, 2));
}

/**
 * A fresh HOME with the OpenCode config dir and the DSH_HOME inside it, plus a
 * workspace directory. Returns the paths; the caller decides what to create.
 */
function fixture(t, name) {
  const base = join(root, name);
  const home = join(base, 'home');
  const workspace = join(base, 'workspace');
  const opencode = join(base, 'opencode-config');
  mkdirSync(home, { recursive: true });
  mkdirSync(workspace, { recursive: true });
  mkdirSync(opencode, { recursive: true });

  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.HOME = home;
  process.env.OPENCODE_CONFIG_DIR = opencode;
  process.env.DSH_HOME = join(base, 'dsh');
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

  return { base, home, workspace, opencode };
}

test('the OpenCode config directory honours OPENCODE_CONFIG_DIR and defaults to ~/.config/opencode', () => {
  assert.equal(openCodeConfigDir('/home/u', { OPENCODE_CONFIG_DIR: '/custom/opencode' }), '/custom/opencode');
  assert.equal(openCodeConfigDir('/home/u', { OPENCODE_CONFIG_DIR: '  ' }), join('/home/u', '.config', 'opencode'));
  assert.equal(openCodeConfigDir('/home/u', {}), join('/home/u', '.config', 'opencode'));
});

test('a workspace config beats the OpenCode config directory', (t) => {
  const f = fixture(t, 'workspace-wins');
  writeJson(join(f.workspace, '.opencode', 'oh-my-opencode-slim.json'), { roles: { fixer: { provider: 'workspace', model: 'm' } } });
  writeJson(join(f.opencode, 'oh-my-opencode-slim.jsonc'), { roles: { fixer: { provider: 'opencode', model: 'm' } } });

  const loaded = loadConfig();
  assert.equal(loaded.source, join(f.workspace, '.opencode', 'oh-my-opencode-slim.json'));
  assert.equal(loaded.roles.fixer.provider, 'workspace');
});

test('the OpenCode config directory is used when no higher-priority source exists', (t) => {
  const f = fixture(t, 'opencode-only');
  writeJson(join(f.opencode, 'oh-my-opencode-slim.jsonc'), MODEL_LIST_DOC);

  const loaded = loadConfig();
  assert.equal(loaded.source, join(f.opencode, 'oh-my-opencode-slim.jsonc'));
  assert.equal(loaded.preset, 'default');
  assert.equal(loaded.roles.fixer.model, 'deepseek-v4.1-flash-1017');
});

test('DSH_HOME still beats the OpenCode config directory', (t) => {
  const f = fixture(t, 'dsh-wins');
  writeJson(join(f.opencode, 'oh-my-opencode-slim.jsonc'), { roles: { fixer: { provider: 'opencode', model: 'm' } } });
  writeJson(join(process.env.DSH_HOME, 'oh-my-dsh-slim.json'), { roles: { fixer: { provider: 'dsh', model: 'm' } } });

  const loaded = loadConfig();
  assert.equal(loaded.source, join(process.env.DSH_HOME, 'oh-my-dsh-slim.json'));
  assert.equal(loaded.roles.fixer.provider, 'dsh');
});

test('OH_MY_DSH_SLIM_CONFIG still beats every directory source', (t) => {
  const f = fixture(t, 'env-wins');
  writeJson(join(f.workspace, '.opencode', 'oh-my-opencode-slim.json'), { roles: { fixer: { provider: 'workspace', model: 'm' } } });
  writeJson(join(f.opencode, 'oh-my-opencode-slim.jsonc'), { roles: { fixer: { provider: 'opencode', model: 'm' } } });
  const explicit = join(f.base, 'explicit.json');
  writeJson(explicit, { roles: { fixer: { provider: 'explicit', model: 'm' } } });
  process.env.OH_MY_DSH_SLIM_CONFIG = explicit;

  const loaded = loadConfig();
  assert.equal(loaded.source, explicit);
  assert.equal(loaded.roles.fixer.provider, 'explicit');
});

test('candidate order is workspace then the OpenCode config directory, .jsonc first', () => {
  assert.deepEqual(openCodeConfigCandidates('/work/project', { OPENCODE_CONFIG_DIR: '/cfg' }), [
    join('/work/project', '.opencode', 'oh-my-opencode-slim.jsonc'),
    join('/work/project', '.opencode', 'oh-my-opencode-slim.json'),
    join('/cfg', 'oh-my-opencode-slim.jsonc'),
    join('/cfg', 'oh-my-opencode-slim.json'),
  ]);
});

test('media-gen does not crash the compile and is reported as a warning', (t) => {
  const f = fixture(t, 'unknown-agent');
  writeJson(join(f.opencode, 'oh-my-opencode-slim.jsonc'), OPENCODE_DOC);

  const loaded = loadConfig();
  assert.equal(loaded.roles['media-gen'], undefined);
  const warning = loaded.warnings.find((entry) => entry.path === 'agents.media-gen');
  assert.ok(warning, 'the unknown agent is reported');
  assert.match(warning.message, /not available in the DSH roster/);
});

test('model-named council seats are skipped, not fatal', (t) => {
  const f = fixture(t, 'unknown-seats');
  writeJson(join(f.opencode, 'oh-my-opencode-slim.jsonc'), OPENCODE_DOC);

  const warnings = loadConfig().warnings.filter((entry) => entry.path === 'council.presets');
  assert.deepEqual(warnings.map((entry) => entry.message.match(/"([^"]+)"/)[1]).sort(), ['kimi', 'reasoning']);
});

test('disabled_hooks from the OpenCode config reach the resolved configuration', (t) => {
  const f = fixture(t, 'hooks');
  writeJson(join(f.opencode, 'oh-my-opencode-slim.jsonc'), OPENCODE_DOC);

  const loaded = loadConfig();
  assert.deepEqual(loaded.config.disabled_hooks, ['phase-reminder']);
  assert.deepEqual(loaded.config.disabled_tools, ['marketplace_inspect']);
});

test('unknown MCP servers named by an OpenCode role are dropped with a warning', (t) => {
  const f = fixture(t, 'unknown-mcps');
  writeJson(join(f.opencode, 'oh-my-opencode-slim.jsonc'), {
    preset: 'default',
    presets: {
      default: {
        explorer: { provider: 'claudehub', model: 'qwen', skills: ['*'], mcps: ['graph-indexer', 'context7'] },
      },
    },
  });

  const loaded = loadConfig();
  assert.deepEqual(loaded.roles.explorer.mcps, ['context7'], 'only the declared server survives');
  const warning = loaded.warnings.find((entry) => entry.path === 'explorer.mcps');
  assert.ok(warning);
  assert.match(warning.message, /graph-indexer/);
});

test('a model-array route from OpenCode compiles into provider/model plus variant', (t) => {
  const f = fixture(t, 'model-array');
  writeJson(join(f.opencode, 'oh-my-opencode-slim.jsonc'), MODEL_LIST_DOC);

  const loaded = loadConfig();
  assert.equal(loaded.roles.fixer.provider, 'claudehub');
  assert.equal(loaded.roles.fixer.model, 'deepseek-v4.1-flash-1017');
  assert.equal(loaded.roles.fixer.variant, 'high');
});

// A JSONC document with comments is the real OpenCode shape. It must parse and
// degrade the same way: an unknown agent, model-named council seats and MCP
// servers the DSH host does not declare become warnings, never a throw.
test('a commented JSONC document with unknown entities loads and warns', (t) => {
  const f = fixture(t, 'jsonc');
  const path = join(f.opencode, 'oh-my-opencode-slim.jsonc');
  mkdirSync(f.opencode, { recursive: true });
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
    '      "explorer": { "model": ["claudehub/Qwen-3.8-Max"], "skills": ["*"], "mcps": ["graph-indexer"] }',
    '    }',
    '  },',
    '}',
  ].join('\n'));

  const loaded = loadConfig();
  assert.equal(loaded.source, path);
  assert.deepEqual(loaded.config.disabled_hooks, ['phase-reminder']);
  assert.ok(loaded.warnings.some((warning) => warning.path === 'agents.media-gen'));
  assert.ok(loaded.warnings.some((warning) => warning.path === 'council.presets'));
  assert.ok(loaded.warnings.some((warning) => warning.path === 'explorer.mcps'));
  assert.deepEqual(loaded.roles.explorer.mcps, []);
});
