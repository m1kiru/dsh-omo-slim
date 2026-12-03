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
export const COUNCIL_TRIGGER_PATTERN = /\b(?:councillors?|councils?|consensus|second opinions?|roundtable|multiple opinions|multiple models|several models|multi-model|multi-?agents?|multiagent|panels?|deliberat\w*|diverse perspectives|sounding board)\b|\u8bae\u4f1a|\u8b70\u6703|\u8a55\u8b70\u4f1a|\u5354\u8b70\u4f1a|\u987e\u95ee\u56e2|\u9867\u554f\u5718|\u5706\u684c|\u5713\u684c|\u5186\u5353|\u5171\u8bc6|\u5171\u8b58|\u5408\u610f|\u7b2c\u4e8c\u610f\u89c1|\u7b2c\u4e8c\u610f\u898b|セカンドオピニオン|\u591a\u65b9\u610f\u89c1|\u591a\u6a21\u578b|\u591a\u4e2a\u6a21\u578b|\u591a\u500b\u6a21\u578b|\u51e0\u4e2a\u6a21\u578b|\u5e7e\u500b\u6a21\u578b|\u522b\u7684\u6a21\u578b|\u5225\u7684\u6a21\u578b|\u5176\u4ed6\u6a21\u578b|\u591a\u4ee3\u7406|\u591a\u667a\u80fd\u4f53|マルチエージェント|\u8907\u6570のモデル|평의회|위원회|원탁|합의|세컨드 오피니언|여러 모델|멀티에이전트|شورا|انجمن|میزگرد|اجماع|نظر دوم|چند مدل|چندعامله/i;

/** Whether a message's text asks for a council. */
export function matchesCouncilTrigger(text) {
  return typeof text === 'string' && COUNCIL_TRIGGER_PATTERN.test(text);
}

/**
 * The dynamic section text for a set of usable seats.
 * @param seats - role ids of the seats whose tools are actually mounted.
 */
export function councilModeText(seats) {
  const list = seats.map((roleId) => ROLE_TABLE[roleId].seatName + ' (' + ROLE_TABLE[roleId].toolName + ')').join(', ');
  return `## Council Mode
Enabled council seats: ${list}
The council has a synthesis-only agent: ${COUNCIL_TOOL_NAME}

Use this procedure ONLY when the user explicitly asks for a council, a multi-model review, or multiple independent opinions (e.g. "use the council", "multi-model review", "have several models look at it"). Do not use it for ordinary questions, single-fact lookups, or when the user says not to use it. When the user names specific seats, dispatch only those.

Procedure:
1. For codebase questions, let the councillors read the code themselves. Do not dispatch separate exploration lanes first unless the material is external (PR, URL, issue, external docs) or otherwise unavailable to the seats; in that case fetch and summarize it yourself and put it in their prompts. Councillors are read-only over the codebase and have no network access.
2. Dispatch the same complete question and context to every selected councillor in ONE assistant message, in parallel. Do not split the dispatches across steps. Give each a self-contained prompt; optionally add seat-specific focus.
3. Wait until every councillor has settled. Do not call ${COUNCIL_TOOL_NAME} before that. If a seat fails or returns no closing message, retry that seat once with the same prompt; if it still fails, carry its failure status into the synthesis.
4. Call ${COUNCIL_TOOL_NAME} with the original question, the expected seat list, and every seat's raw closing message (or failure status), labeled by seat name. Do not paraphrase or filter the replies.
5. Present the council report from ${COUNCIL_TOOL_NAME} as the final answer, verbatim: keep the Council Response / Per-Councillor Details / Council Summary sections and the consensus level intact; do not summarize, reorder, or drop the per-councillor details. Use seat names; optionally add one line mapping seats to models.

When enabled, seat tools are:
${seats.map((roleId) => '- ' + ROLE_TABLE[roleId].seatName + ': ' + ROLE_TABLE[roleId].toolName).join('\n')}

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
  if (config.disabledHooks?.includes('council-inject')) return;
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
