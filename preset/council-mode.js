// council-mode.js — the dynamic "Council Mode" system-prompt section.
//
// The seats and the synthesizer are ordinary role tools; what turns them into
// a council is this section, injected only for the top-level agent when the
// council is actually usable (>= 2 seats configured AND their tools mounted AND
// the synthesizer tool mounted). A child session never sees it, and a 0- or
// 1-seat configuration advertises nothing.
//
// The text is the extracted oh-my-opencode-slim 3.0.8 council section
// (council-section.md) with its v2 wording: the delegation tool is `subagent`,
// the seat selector is `agent`, a child id is `sessionID`. The DSH port keeps
// that vocabulary but names each seat's concrete tool, because this preset
// registers one subagent tool per role rather than a single generic one.

import { loadConfig, bindProfileContext, councilSeats, MIN_COUNCIL_SEATS } from './config.js';
import { ROLE_TABLE, isSubagent } from './roles.js';

export const name = 'omds-council-mode';
export const inject = ['systemPrompt', 'tools'];

/** The synthesizer tool every council dispatch targets. */
export const COUNCIL_TOOL_NAME = 'subagent_council';

/**
 * The upstream trigger matcher (extracted from oh-my-opencode-slim 3.0.8):
 * one case-insensitive alternation of English word-boundary terms and bare
 * multilingual keywords. The preset keeps it so a future trigger hook and the
 * card's wording can share one source instead of drifting apart.
 */
export const COUNCIL_TRIGGER_PATTERN = /\b(?:councillors?|councils?|consensus|second opinions?|roundtable|multiple opinions|multiple models|several models|multi-model|multi-?agents?|multiagent|panels?|deliberat\w*|diverse perspectives|sounding board)\b|议会|議會|評議会|協議会|顾问团|顧問團|圆桌|圓桌|円卓|共识|共識|合意|第二意见|第二意見|セカンドオピニオン|多方意见|多模型|多个模型|多個模型|几个模型|幾個模型|别的模型|別的模型|其他模型|多代理|多智能体|マルチエージェント|複数のモデル|평의회|위원회|원탁|합의|세컨드 오피니언|여러 모델|멀티에이전트|شورا|انجمن|میزگرد|اجماع|نظر دوم|چند مدل|چندعامله/i;

/** Whether a message's text asks for a council. */
export function matchesCouncilTrigger(text) {
  return typeof text === 'string' && COUNCIL_TRIGGER_PATTERN.test(text);
}

/**
 * The dynamic section text for a set of usable seats.
 * @param seats - role ids of the seats whose tools are actually mounted.
 */
export function councilModeText(seats) {
  const roster = seats.map((roleId) => {
    const row = ROLE_TABLE[roleId];
    return '- ' + row.seatName + ': ' + row.toolName;
  }).join('\n');
  return `## Council Mode

When the conversation calls for multi-model consensus, run this procedure:
1. Embed a brief summary of needed context into each seat prompt (seats receive only their prompt). Councillors are read-only over the codebase and have no network access; for codebase questions let them read the code themselves instead of pre-digesting it.
2. Dispatch the question to every seat in the council roster in parallel — one call per seat tool, in ONE assistant message; seats run their own preset models.
3. Collect all responses; retry an empty seat once; mark failed seats; do not wait on stragglers.
4. Call ${COUNCIL_TOOL_NAME} (agent='council', description='Council synthesis') with the question plus a final 'Seats: <id, id>' line listing each seat and its returned sessionID; the harness attaches their responses — do not paste them.
5. Present the council report verbatim: keep the Council Response / Per-Councillor Details / Council Summary sections and the consensus level intact; do not summarize, reorder, or drop the per-councillor details. Use seat names; optionally add one line mapping seats to models.

## Council roster
${roster}

If fewer than two seats return usable answers, present the result as a single view, not a consensus.`;
}

/**
 * The seats whose tools are visible in one assembly context, in roster order.
 * A configured seat whose tool failed to mount is not advertised.
 */
function visibleSeats(ctx, context, seats) {
  return seats.filter((roleId) => {
    const row = ROLE_TABLE[roleId];
    if (row === undefined) return false;
    try {
      return ctx.tools.get(row.toolName, context.scope) !== undefined;
    } catch {
      return false;
    }
  });
}

/** Cordis entry point: one section registration per preset composition. */
export async function apply(ctx, config = {}) {
  bindProfileContext(ctx, config.profileId);
  // One line per reason: a council that is configured active but unusable must
  // be visible in the host log, not look identical to "not enabled".
  const warned = new Set();
  const warnOnce = (key, message) => {
    if (warned.has(key)) return;
    warned.add(key);
    ctx.logger?.warn?.('dsh-omo-slim: ' + message);
  };
  ctx.systemPrompt.section({
    name: 'council-mode',
    order: 116.46,
    // The text is assembled from role ids only and carries no variables; keep
    // it literal so a host-side interpolation change can never abort a turn.
    interpolate: false,
    text: (context) => {
      // The section lives in the shared composition; only the top-level agent
      // is told to orchestrate a council.
      if (context?.agent === undefined || isSubagent(context.agent)) return '';
      let config;
      try {
        config = loadConfig(ctx);
      } catch {
        warnOnce('config', 'the council configuration is invalid; the Council Mode section is hidden (see the role-row error above)');
        return '';
      }
      const configured = councilSeats(config.roles);
      if (configured.length < MIN_COUNCIL_SEATS) return '';
      const seats = visibleSeats(ctx, context, configured);
      if (seats.length < MIN_COUNCIL_SEATS) {
        warnOnce('seats', 'council is configured active but only ' + String(seats.length) + ' of ' + String(configured.length) + ' seat tools are mounted; the Council Mode section is hidden');
        return '';
      }
      if (ctx.tools.get(COUNCIL_TOOL_NAME, context.scope) === undefined) {
        warnOnce('synth', 'council is configured active but the synthesizer tool is not mounted; the Council Mode section is hidden');
        return '';
      }
      return councilModeText(seats);
    },
  });
}
