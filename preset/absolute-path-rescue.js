// absolute-path-rescue.js — turn a guessed absolute path into a correction.
//
// Upstream (oh-my-opencode-slim `tool.execute.before`) REWRITES the `filePath`
// argument: it finds the longest contiguous suffix of the workspace path inside
// the guess, re-anchors the guess onto the workspace, and only rewrites when the
// result exists.
//
// DSH 0.2.3 forbids that rewrite. docs/subsystems/tools.md, "Tool Execution
// Pipeline": "Input rewriting is excluded because arguments are already logged
// and presented." `PreToolDecision` offers `allow | deny | cancel | ask` and no
// argument form, and `tools/pre-execute` arguments are frozen. So this module
// keeps the upstream selection algorithm as its pure core and degrades the
// action: when the guessed path is missing and the rescued path exists, the
// call is DENIED with the corrected path in the reason, so the model retries
// with it. Same correction, no falsified history.

import { existsSync } from 'node:fs';
import path from 'node:path';

export const name = 'absolute-path-rescue';

/**
 * Filesystem tools whose `file_path` must already exist. `write` is excluded on
 * purpose: a new file legitimately does not exist, so a same-tail match must not
 * turn a create into a denial.
 */
export const FILE_TOOLS = Object.freeze(['read', 'edit', 'read_image']);

/** Split an absolute path into its non-empty segments. */
function segments(value, pathOps) {
  return String(value).split(pathOps.sep === '\\' ? /[\\/]+/ : '/').filter((part) => part.length > 0);
}

/**
 * Find the workspace suffix a guessed absolute path really meant. Pure given
 * `pathOps` and `exists`.
 *
 * Selection mirrors upstream: the anchor is the LONGEST contiguous suffix of
 * the workspace that appears in the guess, it must appear exactly once, and the
 * guess's full tail after it is what gets re-anchored. An empty tail rescues to
 * the workspace root (the dropped-parents case).
 * @param {string} raw - the guessed absolute path.
 * @param {string} workspace - the session workspace.
 * @param {Pick<typeof path, 'sep'|'resolve'>} [pathOps]
 * @param {(candidate: string) => boolean} [exists]
 * @returns {string|null} the rescued existing path, or null.
 */
export function findRescuedSuffix(raw, workspace, pathOps = path, exists = existsSync) {
  if (typeof raw !== 'string' || typeof workspace !== 'string') return null;
  const guess = segments(raw, pathOps);
  const space = segments(workspace, pathOps);
  if (guess.length === 0 || space.length === 0) return null;
  for (let size = space.length; size >= 1; size -= 1) {
    const anchor = space.slice(space.length - size);
    const hits = [];
    for (let start = 0; start + size <= guess.length; start += 1) {
      if (anchor.every((part, offset) => guess[start + offset] === part)) hits.push(start);
    }
    if (hits.length !== 1) continue;
    const tail = guess.slice(hits[0] + size);
    if (tail.some((part) => part === '..')) return null;
    const candidate = pathOps.resolve(workspace, ...tail);
    return exists(candidate) ? candidate : null;
  }
  return null;
}

/**
 * The model-facing denial for one rescued guess. Pure.
 * @param {{raw: string, rescued: string, tool: string}} input
 * @returns {string}
 */
export function rescueDenial({ raw, rescued, tool }) {
  return `Path does not exist: ${raw}. A path with the same tail exists in this workspace: ${rescued}. `
    + `Retry the ${tool} call with the workspace-absolute path.`;
}

export function apply(ctx) {
  ctx.on('tools/pre-execute', (exec, next) => {
    if (!FILE_TOOLS.includes(exec?.name)) return next();
    const args = exec.arguments;
    if (args === null || typeof args !== 'object') return next();
    let raw;
    if (typeof args.file_path === 'string') raw = args.file_path;
    else if (typeof args.filePath === 'string') raw = args.filePath;
    else return next();
    if (raw === '' || !path.isAbsolute(raw)) return next();
    // A path that already exists is none of this hook's business.
    if (existsSync(raw)) return next();
    const workspace = ctx.get?.('workingDirectory')?.get?.(exec.agent?.session);
    if (typeof workspace !== 'string' || workspace === '') return next();
    const rescued = findRescuedSuffix(raw, workspace);
    if (rescued === null) return next();
    return { kind: 'deny', reason: rescueDenial({ raw, rescued, tool: exec.name }), info: { name: 'PathRescue', code: 'PATH_RESCUED' } };
  }, { global: true });
}
