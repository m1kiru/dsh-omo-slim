// The model-facing text of a tool result is capped, and the cap says what was
// dropped.
import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, capResultContent, capText, cutToBytes } from '../output-retention.js';

test('a block inside both caps is returned untouched', () => {
  const result = capText('hello\nworld');
  assert.equal(result.truncated, false);
  assert.equal(result.text, 'hello\nworld');
  assert.equal(result.omittedLines, 0);
  assert.equal(result.omittedBytes, 0);
});

test('the line cap is the upstream 300 lines', () => {
  assert.equal(DEFAULT_MAX_LINES, 300);
  assert.equal(DEFAULT_MAX_BYTES, 16 * 1024);
});

test('a long block is cut to the line cap and reports the omitted lines', () => {
  const text = Array.from({ length: 400 }, (_, index) => 'line ' + index).join('\n');
  const result = capText(text, { maxLines: 10, maxBytes: 1024 * 1024 });
  assert.equal(result.truncated, true);
  assert.equal(result.omittedLines, 390);
  assert.match(result.text, /\[output-retention\] omitted 390 lines/);
  assert.match(result.text, /narrower slice/);
});

test('a long block is cut to the byte cap without splitting a character', () => {
  const text = 'я'.repeat(100);
  const result = capText(text, { maxLines: 1000, maxBytes: 10 });
  assert.equal(result.truncated, true);
  // 2 bytes per Cyrillic code point in UTF-8: 10 bytes fits five characters.
  assert.equal(result.text.split('\n')[0], 'яяяяя');
  assert.ok(!result.text.includes('\ufffd'), 'no replacement character');
  assert.equal(result.omittedBytes, Buffer.byteLength(text, 'utf8') - Buffer.byteLength('яяяяя', 'utf8'));
});

test('the byte cut never splits a surrogate pair', () => {
  const text = 'a'.repeat(3) + '\ud83d\ude00';
  const cut = cutToBytes(text, 4);
  assert.equal(cut, 'aaa');
});

test('a failed result is left alone', () => {
  const result = capResultContent({ isError: true, content: [{ type: 'text', text: 'x'.repeat(1000) }] }, { maxLines: 5, maxBytes: 64 });
  assert.equal(result.changed, false);
  assert.equal(result.content, undefined);
});

test('non-text blocks survive and only text is capped', () => {
  const result = capResultContent({ content: [{ type: 'image', url: 'x' }, { type: 'text', text: 'y'.repeat(100) }] }, { maxLines: 5, maxBytes: 64 });
  assert.equal(result.changed, true);
  assert.equal(result.content.length, 2);
  assert.deepEqual(result.content[0], { type: 'image', url: 'x' });
  assert.equal(result.content[1].type, 'text');
});
