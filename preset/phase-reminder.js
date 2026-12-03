// phase-reminder.js — the orchestrator's four-phase procedure section.
//
// Upstream (oh-my-opencode-slim) appends a phase reminder to the first eligible
// orchestrator message through a message-transform hook. DSH 0.2.3 exposes no
// message transform, but it does expose `ctx.systemPrompt.section()` with a
// dynamic `text(context)` (the same mechanism council-mode.js and
// early-close-context.js use), so the procedure lives in the system prompt.
//
// Division of labour: early-close-context owns the FACT layer (which children
// are still running, report vs finish notice). This section owns only the
// PROCEDURE those facts feed into: plan -> dispatch -> reconcile -> verify.
// It never re-states the live ledger, so the two sections cannot contradict.
//
// Scope: top-level preset agent only; empty for delegated children, which have
// their own role prompt and no lanes of their own to reconcile.

import { isSubagent } from './roles.js';

export const name = 'phase-reminder';
export const inject = ['systemPrompt'];

/** Prompt order: just before the live running-children block (117). */
export const REMINDER_ORDER = 116.9;

/** The four phases, in order. */
export const PHASES = Object.freeze(['plan', 'dispatch', 'reconcile', 'verify']);

const HEADER = 'Orchestrator phase discipline (a procedure, not a status report): plan -> dispatch -> reconcile -> verify.';

const BODIES = Object.freeze({
  plan: [
    'Plan: define the outcome and the lanes before dispatching; name what each lane owns and what you will verify.',
    'Do not start implementation that a specialist lane should own.',
    'Keep the turn to planning until the plan is decision-complete.',
  ],
  dispatch: [
    'Dispatch independent lanes in one batch, with disjoint write scopes and a named validation owner.',
    'After dispatching, end the turn with a brief status note; do not redo the work of a lane you just started.',
    'A lane report is not its completion, and you do not rewrite a running lane\'s scope.',
  ],
  reconcile: [
    'Reconcile every settled lane into one coherent result: read what it produced, resolve conflicts, integrate it.',
    'A report is not completion; completion is the settled lane plus the integrated result.',
    'Do not redo a lane\'s work while reconciling it; escalate a wrong lane result instead of silently replacing it.',
  ],
  verify: [
    'Run the final checks exactly once, on the settled state, after reconciliation.',
    'Do not re-run checks after every small edit; a check on a moving tree proves nothing.',
    'Report the commands, their exit codes, and any skipped checks honestly.',
  ],
  all: [
    'Plan -> dispatch -> reconcile -> verify; do not skip reconcile, and do not conclude before every lane has settled.',
    'A lane report is not completion. Do not redo the work of a lane that is still running.',
    'Run the final checks once, on the settled state.',
  ],
});

/**
 * The reminder text for one phase (or the whole procedure). Pure.
 * @param {'plan'|'dispatch'|'reconcile'|'verify'|'all'} [phase]
 * @returns {string}
 */
export function phaseReminderText(phase = 'all') {
  const body = BODIES[phase] ?? BODIES.all;
  return HEADER + '\n' + body.map((line) => '- ' + line).join('\n');
}

/** Cordis entry point: one section registration per preset composition. */
export function apply(ctx) {
  ctx.systemPrompt.section({
    name: 'phase-reminder',
    order: REMINDER_ORDER,
    // Pure text, no interpolation: a host-side interpolation change can never
    // abort a turn.
    interpolate: false,
    text: (context) => {
      const agent = context?.agent;
      if (agent === undefined || isSubagent(agent)) return '';
      return phaseReminderText('all');
    },
  });
}
