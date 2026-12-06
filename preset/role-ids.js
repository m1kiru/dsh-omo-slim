// preset/role-ids.js — the single role roster.
//
// Dependency-free on purpose: preset/config.js, preset/roles.js and
// lib/config-settings.js all import it, and config-settings.js is imported by
// config.js, so a shared module is what keeps the settings schema from
// drifting behind the roles the preset actually mounts.
//
// The client bundle cannot import Node modules; it keeps a literal copy and
// test/package.test.mjs pins the two lists together.

/**
 * The eight omo-slim roles. `councillor` is one family: the three seats below
 * are its concrete instances, each mounted as its own tool.
 */
export const ROSTER = Object.freeze([
  'orchestrator', 'explorer', 'oracle', 'designer', 'fixer', 'observer', 'council', 'councillor',
]);

/** Base roles in omo-slim registration order (orchestrator first, as upstream). */
export const BASE_ROLE_IDS = Object.freeze(['orchestrator', 'explorer', 'oracle', 'designer', 'fixer', 'observer']);

/** Council seats; every seat is a read-only councillor. */
export const COUNCILLOR_ROLE_IDS = Object.freeze(['councillor-alpha', 'councillor-beta', 'councillor-gamma', 'councillor-delta']);

/** Spec name for the seat roster. */
export const COUNCIL_SEATS = COUNCILLOR_ROLE_IDS;

/** The synthesis-only council agent, mounted when at least two seats are enabled. */
export const COUNCIL_ROLE_ID = 'council';

/** Council role family. */
export const COUNCIL_ROLE_IDS = Object.freeze([...COUNCILLOR_ROLE_IDS, COUNCIL_ROLE_ID]);

/**
 * Every mounted role row, in engine compile order. Seats are the concrete
 * instances of the `councillor` family and each mounts its own tool.
 */
export const ROLE_IDS = Object.freeze([...BASE_ROLE_IDS.filter((roleId) => roleId !== 'orchestrator'), ...COUNCILLOR_ROLE_IDS, COUNCIL_ROLE_ID]);

/** Specialist roles, in display order, without the orchestrator. */
export const UPSTREAM_ROLE_IDS = Object.freeze(BASE_ROLE_IDS.filter((roleId) => roleId !== 'orchestrator'));

/**
 * roleId -> model-facing tool name, one entry per mounted row. The orchestrator
 * has no tool of its own; every seat maps to its concrete name and the
 * synthesizer to `subagent_council`.
 */
export const ROLE_TOOLS = Object.freeze(Object.fromEntries(
  ROLE_IDS.map((roleId) => [roleId, COUNCILLOR_ROLE_IDS.includes(roleId)
    ? `subagent_councillor_${roleId.slice('councillor-'.length)}`
    : `subagent_${roleId}`]),
));

export const DEFAULT_DISABLED = Object.freeze(['observer']);
export const PROTECTED = Object.freeze(['orchestrator', 'councillor']);
export const MIN_COUNCIL_SEATS = 2;

export function isCouncillorRoleId(roleId) {
  return COUNCILLOR_ROLE_IDS.includes(roleId);
}

export function isCouncilRoleId(roleId) {
  return roleId === COUNCIL_ROLE_ID || isCouncillorRoleId(roleId);
}
