// chat-headers.js — inert on DSH 0.2.3.
//
// Upstream stamps Copilot's OpenCode-specific `x-initiator: agent` header in
// `chat.headers` (the package's d.ts describes its OpenCode `ProviderContext`).
// DSH's confirmed extension registry in docs/subsystems/llm-streaming.md only
// permits owned `x-deepseek-harness-*` headers and its pi-ai request-header
// waterfall is adapter-specific. There is no confirmed way to set the
// provider-specific attribution header without violating that contract.
//
// Keep the hook honest: no header mutation, a pure status helper, and one
// warning when mounted. `disabled_hooks` can remove this row.

export const name = 'chat-headers';
export const STATUS = 'inert';
export const REASON = 'OpenCode Copilot attribution headers are not supported by the DSH header contract.';
export const WARNING = 'chat-headers: not supported on this DSH line';
export const inject = [];

let warned = false;
export function resetWarningForTests() { warned = false; }
export function chatHeadersStatus() { return { status: STATUS, reason: REASON }; }
export function apply(ctx = {}) {
  if (warned) return;
  warned = true;
  ctx.logger?.warn?.('dsh-omo-slim: ' + WARNING);
}
