// apply-patch.js — config-level DSH port of the upstream hook's capability.
//
// DSH dsh-tool-fs exposes `applyPatch?: boolean`; `resolveConfig` sets the
// default from `edit`, then registers `apply_patch` when true. Confirmed in
// packages/fs/tool-fs/src/index.ts (Config and resolveConfig), matching the
// published catalog and upgrade guide. This preset explicitly opts into it at
// its fs row, and tracks the difference from the host base in the row audit.
// The OpenCode tool-call rewrite is intentionally not emulated: the DSH-native
// tool is already exposed with its own sandbox and argument contract.

export const name = 'apply-patch';
export const STATUS = 'config-level';
export const REASONED_DIVERGENCE = 'DSH dsh-tool-fs exposes applyPatch; this preset enables it on its fs row instead of emulating an OpenCode tool hook.';
export const inject = [];

/** Pure capability summary for tests and docs. */
export function applyPatchStatus() {
  return { status: STATUS, enabledByPreset: true, reason: REASONED_DIVERGENCE };
}

/** No runtime hook is needed: the preset's native fs row carries applyPatch. */
export function apply() {}
