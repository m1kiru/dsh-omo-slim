import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseJsonc } from '../jsonc.js';

test('parseJsonc strips line and block comments', () => {
  const parsed = parseJsonc(`{
    // line comment
    "a": 1,
    /* block
       comment */
    "b": 2
  }`);
  assert.deepEqual(parsed, { a: 1, b: 2 });
});

test('parseJsonc strips trailing commas in objects and arrays', () => {
  assert.deepEqual(parseJsonc('{"list":[1,2,],"nested":{"ok":true,},}'), {
    list: [1, 2],
    nested: { ok: true },
  });
});

test('comment markers inside strings are preserved', () => {
  const parsed = parseJsonc('{"url":"https://example.test/a//b","text":"/* not a comment */","quote":"\\\"//"}');
  assert.deepEqual(parsed, {
    url: 'https://example.test/a//b',
    text: '/* not a comment */',
    quote: '"//',
  });
});

test('invalid JSONC reports a SyntaxError', () => {
  assert.throws(() => parseJsonc('{"a": }'), SyntaxError);
});
