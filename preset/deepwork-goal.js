// deepwork-goal.js — point the model at the session's active goal.
//
// Upstream (oh-my-opencode-slim `experimental.chat.messages.transform`) appends
// a goal pointer to eligible sessions, gated on a disk head file that has not
// flipped to `status: completed`.
//
// DSH 0.2.3 has a first-class goal service instead: `ctx.goals.get(agent)`
// returns a fresh `GoalView | undefined` for one exact live agent
// (docs/subsystems/goal.md, "`ctx.goals` — `GoalService`"), with a durable
// `phase: 'active' | 'paused' | 'blocked' | 'complete'`, the `objective`, and
// round counts. That is a confirmed status source, so this is a real port: a
// dynamic `systemPrompt.section` (the phase-reminder pattern) renders the
// objective and the durable phase for the top-level agent only, and is empty
// when no goal is current.

export const name = 'deepwork-goal';
export const STATUS = 'implemented';
// `goals` is read lazily through ctx.get: a host without the goal service must
// still mount the section row (it renders empty), not skip the plugin.
export const inject = ['systemPrompt'];

/** Prompt order: after the phase procedure, before the running-children block. */
export const GOAL_SECTION_ORDER = 116.95;

/**
 * The goal pointer for one view. Pure.
 * @param {{objective?: string, phase?: string, roundsStarted?: number, maxGoalRounds?: number}|undefined} view
 * @returns {string} the section text, or '' when no goal should be advertised.
 */
export function goalPointerText(view) {
  if (view === null || typeof view !== 'object') return '';
  if (typeof view.objective !== 'string' || view.objective.trim() === '') return '';
  const phase = typeof view.phase === 'string' ? view.phase : 'active';
  if (phase === 'complete') return '';
  const rounds = Number.isSafeInteger(view.roundsStarted) ? view.roundsStarted : 0;
  const cap = Number.isSafeInteger(view.maxGoalRounds) ? view.maxGoalRounds : undefined;
  const budget = cap === undefined ? '' : ' (round ' + rounds + ' of ' + cap + ')';
  const head = 'Current same-session goal (' + phase + ')' + budget + ': ' + view.objective.trim();
  if (phase === 'blocked') {
    return head + '\nTreat the blocker as the current problem: resolve it or report it; do not start unrelated work.';
  }
  if (phase === 'paused') {
    return head + '\nThe goal is paused: do not assume continuation authority; wait for a resume or a new instruction.';
  }
  return head + '\nKeep this objective in view: every step should move it forward, and say when the goal is complete.';
}

/** Top-level preset agent only: children have their own prompt and no goal. */
function goalFor(ctx, agent) {
  const goals = ctx.goals ?? ctx.get?.('goals');
  if (agent === undefined || typeof goals?.get !== 'function') return undefined;
  try {
    return goals.get(agent);
  } catch {
    // A non-live agent or a lowering goal service is not a turn failure.
    return undefined;
  }
}

/** A child never sees the orchestrator's goal pointer. */
function isChild(agent) {
  const header = agent?.session?.header;
  if (header?.origin === 'subagent') return true;
  if (typeof header?.delegationDepth === 'number' && header.delegationDepth > 0) return true;
  const options = agent?.options;
  return options !== null && typeof options === 'object'
    && (typeof options.subagentDepth === 'number' || typeof options.dshRoleId === 'string');
}

export function apply(ctx) {
  ctx.systemPrompt.section({
    name: 'deepwork-goal',
    order: GOAL_SECTION_ORDER,
    interpolate: false,
    text: (context) => {
      const agent = context?.agent;
      if (agent === undefined || isChild(agent)) return '';
      return goalPointerText(goalFor(ctx, agent));
    },
  });
}
