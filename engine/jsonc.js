// JSONC reader for oh-my-opencode-slim config files.
// Strips // and /* */ comments plus trailing commas, then delegates to
// JSON.parse. Comment markers inside string literals are preserved.

/**
 * Parse JSON-with-comments text into a value.
 *
 * @param {string} text
 * @returns {unknown}
 * @throws {SyntaxError} when the comment-free text is not valid JSON
 */
export function parseJsonc(text) {
  if (typeof text !== 'string') {
    throw new TypeError(`parseJsonc expected a string, got ${text === null ? 'null' : typeof text}`);
  }

  // Strip a UTF-8 BOM the way JSON.parse consumers expect.
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const withoutComments = stripComments(source);
  const normalized = stripTrailingCommas(withoutComments);

  try {
    return JSON.parse(normalized);
  } catch (error) {
    const wrapped = new SyntaxError(`Invalid JSONC: ${error.message}`);
    wrapped.cause = error;
    throw wrapped;
  }
}

/**
 * Remove line and block comments while copying string literals verbatim.
 *
 * @param {string} source
 * @returns {string}
 */
function stripComments(source) {
  const length = source.length;
  let output = '';
  let index = 0;

  while (index < length) {
    const char = source[index];

    if (char === '"') {
      const literal = copyString(source, index);
      output += literal.value;
      index = literal.next;
      continue;
    }

    if (char === '/' && source[index + 1] === '/') {
      index += 2;
      while (index < length && source[index] !== '\n' && source[index] !== '\r') {
        index += 1;
      }
      continue;
    }

    if (char === '/' && source[index + 1] === '*') {
      index += 2;
      while (index < length && !(source[index] === '*' && source[index + 1] === '/')) {
        index += 1;
      }
      // Skip the closing "*/" when present; an unterminated block comment is
      // left to JSON.parse to report.
      if (index < length) index += 2;
      continue;
    }

    output += char;
    index += 1;
  }

  return output;
}

/**
 * Copy a JSON string literal starting at `start` (which must be a quote).
 * Escaped quotes are copied without ending the literal.
 *
 * @param {string} source
 * @param {number} start
 * @returns {{value: string, next: number}}
 */
function copyString(source, start) {
  const length = source.length;
  let index = start;
  let value = '"';
  index += 1;

  while (index < length) {
    const char = source[index];
    value += char;

    if (char === '\\') {
      if (index + 1 < length) {
        value += source[index + 1];
        index += 2;
        continue;
      }
      index += 1;
      continue;
    }

    index += 1;
    if (char === '"') break;
  }

  return { value, next: index };
}

/**
 * Drop commas that are followed only by whitespace and a closing bracket.
 * String-aware so commas inside literals survive.
 *
 * @param {string} source
 * @returns {string}
 */
function stripTrailingCommas(source) {
  const length = source.length;
  let output = '';
  let index = 0;

  while (index < length) {
    const char = source[index];

    if (char === '"') {
      const literal = copyString(source, index);
      output += literal.value;
      index = literal.next;
      continue;
    }

    if (char === ',') {
      let lookahead = index + 1;
      while (lookahead < length && /\s/.test(source[lookahead])) {
        lookahead += 1;
      }
      if (source[lookahead] === '}' || source[lookahead] === ']') {
        index += 1;
        continue;
      }
    }

    output += char;
    index += 1;
  }

  return output;
}
