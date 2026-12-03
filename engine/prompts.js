// Prompt file discovery for oh-my-opencode-slim agents.
// Search order per prompts.md:
//   1. <dir>/<preset>/<agent>.md          replace
//   2. <dir>/<agent>.md                   replace
//   3. <dir>/<preset>/<agent>_append.md   append
//   4. <dir>/<agent>_append.md            append
// Iterated over the supplied directory candidates in order; the first hit in
// each category wins. The function is pure apart from existsSync probes, so
// tests can point it at temporary directories.

import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * @param {string} agentName
 * @param {string|null|undefined} presetName
 * @param {ReadonlyArray<string>} candidateDirs
 * @returns {{replace: string|null, append: string|null}}
 */
export function resolvePromptPaths(agentName, presetName, candidateDirs) {
  if (typeof agentName !== 'string' || agentName.length === 0) {
    throw new TypeError('resolvePromptPaths requires a non-empty agentName');
  }
  if (!Array.isArray(candidateDirs)) {
    throw new TypeError('resolvePromptPaths requires candidateDirs to be an array');
  }

  const preset = typeof presetName === 'string' && presetName.length > 0 ? presetName : null;

  /** @type {string[]} */
  const replaceCandidates = [];
  /** @type {string[]} */
  const appendCandidates = [];

  for (const dir of candidateDirs) {
    if (typeof dir !== 'string' || dir.length === 0) continue;
    if (preset !== null) {
      replaceCandidates.push(join(dir, preset, `${agentName}.md`));
      appendCandidates.push(join(dir, preset, `${agentName}_append.md`));
    }
    replaceCandidates.push(join(dir, `${agentName}.md`));
    appendCandidates.push(join(dir, `${agentName}_append.md`));
  }

  return {
    replace: firstFile(replaceCandidates),
    append: firstFile(appendCandidates),
  };
}

/**
 * @param {ReadonlyArray<string>} candidates
 * @returns {string|null}
 */
function firstFile(candidates) {
  for (const candidate of candidates) {
    if (isFile(candidate)) return candidate;
  }
  return null;
}

/**
 * @param {string} candidate
 * @returns {boolean}
 */
function isFile(candidate) {
  try {
    if (!existsSync(candidate)) return false;
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}
