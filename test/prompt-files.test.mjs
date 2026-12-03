// Prompt-file discovery for the preset: `<agent>.md` replaces the built-in
// persona, `<agent>_append.md` appends to it, and a missing, empty or oversized
// file falls back to the built-in text instead of failing the configuration.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { PERSONAS } from '../preset/personas.js';
import {
  PROMPT_FILE_MAX_BYTES, loadConfig, promptCandidateDirs, promptPersonas,
} from '../preset/config.js';

let root;
const saved = {};

before(() => {
  root = mkdtempSync(join(tmpdir(), 'omo-slim-prompt-files-'));
  for (const name of ['DSH_HOME', 'OH_MY_DSH_SLIM_CONFIG', 'OH_MY_DSH_SLIM_PROFILE_DIR', 'HOME', 'OPENCODE_CONFIG_DIR']) {
    saved[name] = process.env[name];
  }
});

after(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

/** Point the preset at a fresh DSH_HOME with an empty user document. */
function useHome(name) {
  const home = join(root, name);
  mkdirSync(join(home, 'oh-my-opencode-slim'), { recursive: true });
  process.env.DSH_HOME = home;
  process.env.OH_MY_DSH_SLIM_CONFIG = join(home, 'absent.json');
  delete process.env.OH_MY_DSH_SLIM_PROFILE_DIR;
  return join(home, 'oh-my-opencode-slim');
}

const agents = { oracle: {}, designer: {} };

test('a replace file overrides the built-in persona', () => {
  const dir = join(root, 'replace');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'oracle.md'), 'Read only the invoices.\n');
  const { personas, loaded } = promptPersonas(agents, 'work', [dir]);
  assert.equal(personas.oracle, 'Read only the invoices.');
  assert.equal(personas.designer, PERSONAS.designer, 'untouched roles keep the built-in persona');
  assert.deepEqual(loaded, ['oracle']);
});

test('an append file is added after the built-in persona', () => {
  const dir = join(root, 'append');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'oracle_append.md'), 'Cite files as path:line.');
  const { personas } = promptPersonas(agents, 'work', [dir]);
  assert.equal(personas.oracle, PERSONAS.oracle + '\n\nCite files as path:line.');
});

test('replace and append compose in that order', () => {
  const dir = join(root, 'both');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'oracle.md'), 'Body.');
  writeFileSync(join(dir, 'oracle_append.md'), 'Tail.');
  const { personas } = promptPersonas(agents, 'work', [dir]);
  assert.equal(personas.oracle, 'Body.\n\nTail.');
});

test('no prompt files leaves every built-in persona in place', () => {
  const dir = join(root, 'empty');
  mkdirSync(dir, { recursive: true });
  const { personas, loaded } = promptPersonas(agents, 'work', [dir]);
  assert.deepEqual(personas, PERSONAS);
  assert.deepEqual(loaded, []);
});

test('an oversized file is ignored with a warning, not thrown', () => {
  const dir = join(root, 'oversized');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'oracle.md'), 'x'.repeat(PROMPT_FILE_MAX_BYTES + 1));
  const warnings = [];
  const { personas } = promptPersonas(agents, 'work', [dir], (warning) => warnings.push(warning));
  assert.equal(personas.oracle, PERSONAS.oracle);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].path, 'prompts.oracle.replace');
  assert.match(warnings[0].message, /exceeds/);
});

test('an empty file is ignored with a warning', () => {
  const dir = join(root, 'empty-file');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'oracle.md'), '   \n');
  const warnings = [];
  const { personas } = promptPersonas(agents, 'work', [dir], (warning) => warnings.push(warning));
  assert.equal(personas.oracle, PERSONAS.oracle);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /is empty/);
});

test('an unreadable file is ignored with a warning', (t) => {
  // root bypasses file permissions, so the read would succeed.
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('file permissions do not apply to root');
    return;
  }
  const dir = join(root, 'unreadable');
  mkdirSync(dir, { recursive: true });
  const target = join(dir, 'oracle.md');
  writeFileSync(target, 'Hidden.');
  chmodSync(target, 0o000);
  const warnings = [];
  const { personas } = promptPersonas(agents, 'work', [dir], (warning) => warnings.push(warning));
  assert.equal(personas.oracle, PERSONAS.oracle);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].path, 'prompts.oracle.replace');
});

test('an earlier candidate directory wins over a later one', () => {
  const first = join(root, 'order-first');
  const second = join(root, 'order-second');
  mkdirSync(first, { recursive: true });
  mkdirSync(second, { recursive: true });
  writeFileSync(join(first, 'oracle.md'), 'First.');
  writeFileSync(join(second, 'oracle.md'), 'Second.');
  const { personas } = promptPersonas(agents, 'work', [first, second]);
  assert.equal(personas.oracle, 'First.');
});

test('a council seat append extends the shared councillor persona', () => {
  const dir = join(root, 'seat-append');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'councillor-alpha_append.md'), 'Focus on failure recovery.');
  const { personas } = promptPersonas({ 'councillor-alpha': {} }, 'work', [dir]);
  assert.equal(personas['councillor-alpha'], PERSONAS.councillor + '\n\nFocus on failure recovery.');
});

test('prompt files from DSH_HOME reach a resolved configuration', () => {
  // compileDocument is internal, so exercise the public loader path: the
  // candidate list defaults to promptCandidateDirs(), which includes
  // $DSH_HOME/oh-my-opencode-slim.
  const home = useHome('load-home');
  writeFileSync(join(home, 'oracle_append.md'), 'Appended by the home directory.');
  const config = loadConfig();
  assert.equal(config.roles.oracle.persona, PERSONAS.oracle + '\n\nAppended by the home directory.');
});

test('the candidate order is workspace, DSH_HOME, then the OpenCode config dir', () => {
  const dirs = promptCandidateDirs('/work/project', {
    DSH_HOME: '/home/u/.dsh',
    OPENCODE_CONFIG_DIR: '/home/u/.config/opencode',
  });
  assert.deepEqual(dirs, [
    join('/work/project', '.opencode', 'oh-my-opencode-slim'),
    join('/home/u/.dsh', 'oh-my-opencode-slim'),
    join('/home/u/.config/opencode', 'oh-my-opencode-slim'),
  ]);
});

test('an OpenCode append file applies when no DSH or workspace file exists', () => {
  const home = join(root, 'opencode-only');
  const opencode = join(home, '.config', 'opencode', 'oh-my-opencode-slim');
  mkdirSync(opencode, { recursive: true });
  writeFileSync(join(opencode, 'oracle_append.md'), 'From the OpenCode config dir.');
  process.env.HOME = home;
  process.env.OPENCODE_CONFIG_DIR = join(home, '.config', 'opencode');
  process.env.DSH_HOME = join(home, 'dsh');
  mkdirSync(join(home, 'dsh', 'oh-my-opencode-slim'), { recursive: true });
  process.env.OH_MY_DSH_SLIM_CONFIG = join(home, 'absent.json');
  delete process.env.OH_MY_DSH_SLIM_PROFILE_DIR;
  try {
    const config = loadConfig();
    assert.equal(config.roles.oracle.persona, PERSONAS.oracle + '\n\nFrom the OpenCode config dir.');
  } finally {
    delete process.env.OPENCODE_CONFIG_DIR;
  }
});

test('DSH_HOME and workspace prompt files beat the OpenCode config dir', () => {
  const home = join(root, 'opencode-lowest');
  const workspace = join(home, 'workspace');
  const opencode = join(home, '.config', 'opencode', 'oh-my-opencode-slim');
  mkdirSync(join(workspace, '.opencode', 'oh-my-opencode-slim'), { recursive: true });
  mkdirSync(opencode, { recursive: true });
  writeFileSync(join(opencode, 'oracle.md'), 'OpenCode replacement.');
  const dsh = join(home, 'dsh', 'oh-my-opencode-slim');
  mkdirSync(dsh, { recursive: true });
  writeFileSync(join(dsh, 'oracle.md'), 'DSH replacement.');
  writeFileSync(join(workspace, '.opencode', 'oh-my-opencode-slim', 'oracle.md'), 'Workspace replacement.');

  const env = { DSH_HOME: join(home, 'dsh'), OPENCODE_CONFIG_DIR: join(home, '.config', 'opencode') };
  const dirs = promptCandidateDirs(workspace, env);
  assert.deepEqual(dirs, [
    join(workspace, '.opencode', 'oh-my-opencode-slim'),
    join(home, 'dsh', 'oh-my-opencode-slim'),
    opencode,
  ]);
  assert.equal(promptPersonas(agents, 'work', dirs).personas.oracle, 'Workspace replacement.');

  process.env.HOME = home;
  process.env.OPENCODE_CONFIG_DIR = join(home, '.config', 'opencode');
  process.env.DSH_HOME = join(home, 'dsh');
  process.env.OH_MY_DSH_SLIM_CONFIG = join(home, 'absent.json');
  delete process.env.OH_MY_DSH_SLIM_PROFILE_DIR;
  try {
    // The loader's workspace candidate is the process cwd; DSH_HOME is next.
    assert.equal(loadConfig().roles.oracle.persona, 'DSH replacement.');
  } finally {
    delete process.env.OPENCODE_CONFIG_DIR;
  }
});
