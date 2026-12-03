// search-path-guard.js — reject a glob/grep call whose target path does not
// exist, before ripgrep runs.
//
// Upstream (oh-my-opencode-slim `tool.execute.before`) resolves the search path
// the same way the host tool does and throws a model-facing error on a missing
// path. DSH 0.2.3 exposes the same decision point: `tools/pre-execute` returns
// `PreToolDecision` and `{ kind: 'deny', reason }` renders the reason as the
// failed call's content (docs/subsystems/tools.md, "Tool Execution Pipeline").
//
// The host's own `glob`/`grep` schema (docs/tool-catalog.md) takes `path` and
// resolves a relative value against the session workspace, so this module does
// the same through `ctx.workingDirectory.get(session)` (the host service that
// owns that directory) before deciding.
//
// A missing path is a directory listing problem, not a search problem: denying
// it here replaces a silent empty result with the resolved path and a hint,
// which is exactly what the model needs to correct the call.

import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export const name = 'search-path-guard';

/** Tools whose `path` argument the host resolves against the workspace. */
export const SEARCH_TOOLS = Object.freeze(['glob', 'grep']);

/**
 * Resolve one search path the way the host tool does. Pure given `pathOps`
 * and `home` (both injectable so the resolution is testable off-platform).
 * @param {string|undefined} directory - the session workspace.
 * @param {string} raw - the model-supplied `path`.
 * @param {Pick<typeof path, 'isAbsolute'|'resolve'|'join'>} [pathOps]
 * @param {string} [home]
 * @returns {string|null} the absolute path, or null when it cannot be resolved.
 */
export function resolveSearchPath(directory, raw, pathOps = path, home = homedir()) {
  if (typeof directory !== 'string' || directory === '') return null;
  if (typeof raw !== 'string' || raw === '') return null;
  if (raw === '~' || raw.startsWith('~/') || (pathOps.sep === '\\' && raw.startsWith('~\\'))) {
    return pathOps.resolve(directory, pathOps.join(home, raw.slice(2)));
  }
  if (pathOps.isAbsolute(raw)) return raw;
  return pathOps.resolve(directory, raw);
}

/**
 * The model-facing denial for one failed stat, or undefined when the path is
 * usable (or fails for a reason a search should simply surface). Pure.
 * @param {{tool: string, raw: string, resolved: string, code?: string}} input
 * @returns {string|undefined}
 */
export function searchPathDenial({ tool, raw, resolved, code }) {
  if (code === 'ENOENT') {
    return `Search path does not exist: ${resolved} (from "${raw}"). The ${tool} search was blocked before ripgrep ran. `
      + 'Verify the target path, or list its parent directory to find the correct location.';
  }
  if (code === 'ENOTDIR') {
    return `Search path is invalid: ${resolved} (from "${raw}"). A path component is not a directory (ENOTDIR), so the ${tool} search was blocked before ripgrep ran. `
      + 'Verify the target path and that every parent component is a directory.';
  }
  return undefined;
}

/** Stat one candidate and classify the failure without surfacing other errors. */
function statCode(target) {
  try {
    statSync(target);
    return undefined;
  } catch (error) {
    return error?.code;
  }
}

export function apply(ctx) {
  ctx.on('tools/pre-execute', (exec, next) => {
    if (!SEARCH_TOOLS.includes(exec?.name)) return next();
    const args = exec.arguments;
    if (args === null || typeof args !== 'object') return next();
    const raw = args.path;
    // glob tolerates an unset path; both tools fall back to the workspace.
    if (typeof raw !== 'string' || raw === '') return next();
    if (exec.name === 'glob' && (raw === 'undefined' || raw === 'null')) return next();
    const services = ctx.get?.('workingDirectory');
    const directory = services?.get?.(exec.agent?.session);
    const resolved = resolveSearchPath(directory, raw);
    if (resolved === null) return next();
    const reason = searchPathDenial({ tool: exec.name, raw, resolved, code: statCode(resolved) });
    if (reason === undefined) return next();
    return { kind: 'deny', reason };
  }, { global: true });
}
