// output-retention.js - cap the model-facing text of a tool result.
//
// Upstream (the OpenCode profile this port came from) kept a hard cap on
// tool output: 300 lines / 16 KiB, with a notice telling the model what was
// dropped. DSH 0.2.3 exposes a confirmed interception point after the tool
// body ran: `tools/post-execute` receives `(exec, result, next)` and may
// return `{ kind: 'accept', content: [...] }` - the decision shape
// sandbox-strip.js and tool-loop-guard.js already use. The cap is applied
// there, to the content handed to the model only: the tool ran, its side
// effects happened, and the canonical result keeps the true text.
//
// DSH ships `@deepseek-ai/dsh-output-retention` (ItemRetainer/TextRetainer),
// the same idea as a host primitive. This module reimplements the two caps
// locally instead of importing it: the preset adds no dependencies, and the
// upstream numbers are a profile choice, not a host default.
//
// A failed result is left untouched: an error message is the one text the
// model has to read in full.

export const name = 'output-retention';
export const inject = [];

/** The upstream cap: 300 lines. */
export const DEFAULT_MAX_LINES = 300;

/** The upstream cap: 16 KiB of UTF-8. */
export const DEFAULT_MAX_BYTES = 16 * 1024;

/**
 * Cut a string to a byte budget without splitting a UTF-8 sequence or a
 * surrogate pair. Pure.
 * @param {string} text
 * @param {number} maxBytes
 * @returns {string}
 */
export function cutToBytes(text, maxBytes) {
  let bytes = 0;
  let out = '';
  for (const character of text) {
    const size = Buffer.byteLength(character, 'utf8');
    if (bytes + size > maxBytes) break;
    bytes += size;
    out += character;
  }
  return out;
}

/**
 * The notice appended to a capped block: what was dropped, and what to do
 * instead of asking for the same output again.
 * @param {{omittedLines: number, omittedBytes: number, maxLines: number, maxBytes: number}} summary
 * @returns {string}
 */
export function retentionNotice(summary) {
  const parts = [];
  if (summary.omittedLines > 0) parts.push(summary.omittedLines + ' lines');
  if (summary.omittedBytes > 0) parts.push(summary.omittedBytes + ' bytes');
  return '[output-retention] omitted ' + (parts.length > 0 ? parts.join(' and ') : 'content') + ' to stay inside the '
    + summary.maxLines + '-line / ' + summary.maxBytes + '-byte cap. Ask for a narrower slice '
    + '(a path, a range, a single file) instead of re-reading the same output.';
}

/**
 * Cap one text block. Pure.
 * @param {string} text
 * @param {{maxLines?: number, maxBytes?: number}} [options]
 * @returns {{text: string, truncated: boolean, omittedLines: number, omittedBytes: number}}
 */
export function capText(text, options = {}) {
  const maxLines = Number.isSafeInteger(options.maxLines) && options.maxLines > 0 ? options.maxLines : DEFAULT_MAX_LINES;
  const maxBytes = Number.isSafeInteger(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : DEFAULT_MAX_BYTES;
  if (typeof text !== 'string' || text === '') {
    return { text: typeof text === 'string' ? text : '', truncated: false, omittedLines: 0, omittedBytes: 0 };
  }
  const originalBytes = Buffer.byteLength(text, 'utf8');
  const originalLines = text.split('\n').length;
  let capped = text;
  if (originalBytes > maxBytes) capped = cutToBytes(capped, maxBytes);
  const lines = capped.split('\n');
  if (lines.length > maxLines) capped = lines.slice(0, maxLines).join('\n');
  if (capped === text) return { text, truncated: false, omittedLines: 0, omittedBytes: 0 };
  const omittedBytes = originalBytes - Buffer.byteLength(capped, 'utf8');
  const omittedLines = originalLines - capped.split('\n').length;
  return {
    text: capped + '\n\n' + retentionNotice({ omittedLines, omittedBytes, maxLines, maxBytes }),
    truncated: true,
    omittedLines,
    omittedBytes,
  };
}

/**
 * Cap every text block of a tool result. Pure.
 * @param {unknown} result - the tool result handed to the waterfall.
 * @param {{maxLines?: number, maxBytes?: number}} [options]
 * @returns {{content: unknown[] | undefined, changed: boolean}}
 */
export function capResultContent(result, options = {}) {
  if (!result || result.isError === true) return { content: undefined, changed: false };
  if (!Array.isArray(result.content)) return { content: undefined, changed: false };
  let changed = false;
  const content = result.content.map((block) => {
    if (!block || block.type !== 'text' || typeof block.text !== 'string') return block;
    const capped = capText(block.text, options);
    if (!capped.truncated) return block;
    changed = true;
    return { ...block, text: capped.text };
  });
  return { content, changed };
}

/** Cordis entry point. */
export function apply(ctx, config = {}) {
  const options = { maxLines: config.maxLines, maxBytes: config.maxBytes };
  ctx.on('tools/post-execute', (exec, result, next) => {
    const capped = capResultContent(result, options);
    if (!capped.changed) return next();
    return { kind: 'accept', content: capped.content };
  }, { global: true });
}
