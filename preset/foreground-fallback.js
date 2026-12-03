// foreground-fallback.js — inert on DSH 0.2.3.
//
// Upstream (oh-my-opencode-slim `tool.execute.after` / retry) switches a
// *foreground* session's model at runtime when the provider refuses or runs out
// of quota. The hook exists because an OpenCode delegation can run in a
// blocking foreground mode.
//
// DSH 0.2.3 removed that shape: the delegation tool's confirmed args are
// `description`, `name`, `prompt`, `agent_preset`, and the optional model
// fields (packages/subagent/tool-subagent/src/index.ts, `parameters`). There is
// no foreground/sync flag to reject — `startActivation` always returns a name
// and delivers the child's notice later. A pre-execute guard would have
// nothing to match, and a retry-time model swap needs a host retry hook this
// line does not expose.
//
// Keep the hook honest rather than inventing an arg to reject.

export const name = 'foreground-fallback';
export const STATUS = 'inert';
export const REASON = 'DSH delegation is background-first and exposes no foreground/sync argument or retry-time model-switch hook.';
export const WARNING = 'foreground-fallback: not supported on this DSH line';
export const inject = [];

/** The arg names the delegation tool actually accepts (verified upstream). */
export const DELEGATION_ARGS = Object.freeze(['description', 'name', 'prompt', 'agent_preset', 'provider', 'model', 'reasoning_effort']);

let warned = false;
export function resetWarningForTests() { warned = false; }
export function foregroundFallbackStatus() { return { status: STATUS, reason: REASON }; }

/**
 * The hook's would-be matcher, kept as pure evidence: no delegation argument
 * requests a foreground run, so there is nothing to deny. Pure.
 * @returns {undefined}
 */
export function foregroundRequestOf() { return undefined; }

export function apply(ctx = {}) {
  if (warned) return;
  warned = true;
  ctx.logger?.warn?.('dsh-omo-slim: ' + WARNING);
}
