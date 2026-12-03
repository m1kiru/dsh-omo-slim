// Prompt-file discovery for the preset: `<agent>.md` replaces the built-in
// persona, `<agent>_append.md` appends to it, and a missing, empty or oversized
// file falls back to the built-in text instead of failing the configuration.
// The last candidate is the package's own prompts/ directory; a developer's
// ~/.config/opencode tree is never read.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { PERSONAS } from '../preset/personas.js';
import {
  BUNDLED_PROMPT_DIR, PROMPT_FILE_MAX_BYTES, loadConfig, promptCandidateDirs, promptPersonas,
} from '../preset/config.js';

let root;
const saved = {};

before(() => {
  root = mkdtempSync(join(tmpdir(), 'omo-slim-prompt-files-'));
  for (const name of ['DSH_HOME', 'OH_MY_DSH_SLIM_CONFIG', 'OH_MY_DSH_SLIM_PROFILE_DIR', 'HOME']) {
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
  const dir = join(root, 'compose');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'oracle.md'), 'Replace.');
  writeFileSync(join(dir, 'oracle_append.md'), 'Append.');
  const { personas } = promptPersonas(agents, 'work', [dir]);
  assert.equal(personas.oracle, 'Replace.\n\nAppend.');
});

test('no prompt files leaves every built-in persona in place', () => {
  const { personas, loaded } = promptPersonas(agents, 'work', [join(root, 'absent')]);
  assert.equal(personas.oracle, PERSONAS.oracle);
  assert.equal(personas.designer, PERSONAS.designer);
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
});

test('an empty file is ignored with a warning', () => {
  const dir = join(root, 'empty');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'oracle.md'), '   \n');
  const warnings = [];
  const { personas } = promptPersonas(agents, 'work', [dir], (warning) => warnings.push(warning));
  assert.equal(personas.oracle, PERSONAS.oracle);
  assert.equal(warnings.length, 1);
});

test('an unreadable file is ignored with a warning', () => {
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

test('the candidate order is workspace, DSH_HOME, then the bundled prompts', () => {
  const dirs = promptCandidateDirs('/work/project', { DSH_HOME: '/home/u/.dsh' });
  assert.deepEqual(dirs, [
    join('/work/project', '.opencode', 'oh-my-opencode-slim'),
    join('/home/u/.dsh', 'oh-my-opencode-slim'),
    BUNDLED_PROMPT_DIR,
  ]);
});

test('the bundled prompt directory is the last candidate', () => {
  const dirs = promptCandidateDirs('/work/project', { DSH_HOME: '/home/u/.dsh' });
  assert.equal(dirs.at(-1), BUNDLED_PROMPT_DIR);
  assert.ok(dirs.indexOf(BUNDLED_PROMPT_DIR) > dirs.indexOf(join('/home/u/.dsh', 'oh-my-opencode-slim')));
});

test('the bundled orchestrator append reaches a resolved configuration', () => {
  useHome('bundled');
  const config = loadConfig();
  // The package ships orchestrator_append.md; the DSH_HOME test directory has
  // no orchestrator file, so the bundled one is the winning candidate.
  assert.match(config.roles.orchestrator.persona ?? '', /Bounded Direct Checks/);
});
