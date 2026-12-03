import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { resolvePromptPaths } from '../prompts.js';

/** @type {string} */
let root;

before(() => {
  root = mkdtempSync(join(tmpdir(), 'omo-slim-prompts-'));
});

after(() => {
  rmSync(root, { recursive: true, force: true });
});

/**
 * @param {string} relative
 * @param {string} [body]
 */
function write(relative, body = 'x') {
  const target = join(root, relative);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, body);
  return target;
}

test('preset-specific prompt wins over the generic one', () => {
  const dir = join(root, 'case-preset-first');
  write(join('case-preset-first', 'work', 'oracle.md'));
  write(join('case-preset-first', 'oracle.md'));
  write(join('case-preset-first', 'work', 'oracle_append.md'));
  write(join('case-preset-first', 'oracle_append.md'));

  const result = resolvePromptPaths('oracle', 'work', [dir]);
  assert.equal(result.replace, join(dir, 'work', 'oracle.md'));
  assert.equal(result.append, join(dir, 'work', 'oracle_append.md'));
});

test('generic prompt is used when the preset dir has none', () => {
  const dir = join(root, 'case-generic');
  write(join('case-generic', 'oracle.md'));

  const result = resolvePromptPaths('oracle', 'work', [dir]);
  assert.equal(result.replace, join(dir, 'oracle.md'));
  assert.equal(result.append, null);
});

test('earlier candidate directories win over later ones', () => {
  const first = join(root, 'case-order-first');
  const second = join(root, 'case-order-second');
  write(join('case-order-first', 'work', 'fixer.md'));
  write(join('case-order-second', 'work', 'fixer.md'));

  const result = resolvePromptPaths('fixer', 'work', [first, second]);
  assert.equal(result.replace, join(first, 'work', 'fixer.md'));
});

test('append falls back to a later candidate when replace is found earlier', () => {
  const first = join(root, 'case-split-first');
  const second = join(root, 'case-split-second');
  write(join('case-split-first', 'fixer.md'));
  write(join('case-split-second', 'fixer_append.md'));

  const result = resolvePromptPaths('fixer', 'work', [first, second]);
  assert.equal(result.replace, join(first, 'fixer.md'));
  assert.equal(result.append, join(second, 'fixer_append.md'));
});

test('no matching files yields nulls', () => {
  const dir = join(root, 'case-empty');
  mkdirSync(dir, { recursive: true });
  assert.deepEqual(resolvePromptPaths('observer', 'work', [dir]), { replace: null, append: null });
});

test('a null preset skips preset directories', () => {
  const dir = join(root, 'case-null-preset');
  write(join('case-null-preset', 'work', 'council.md'));
  write(join('case-null-preset', 'council.md'));

  const result = resolvePromptPaths('council', null, [dir]);
  assert.equal(result.replace, join(dir, 'council.md'));
});
