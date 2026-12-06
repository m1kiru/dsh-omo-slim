// model-router.js - omo-slim model settings on the DSH model-selection API.
//
// Applies three things the role tools cannot: the orchestrator preset route,
// `variant` as the reasoning effort, and the per-role model chains with the
// root `fallback` block.
//
// A step's route is fixed before `agent/request` runs (the loop throws if a
// listener changes it), so routes go through `agent.model.select()`. Retries
// reuse the selection object `agent/pre-step` handed out, which is why a
// failover rewrites that object: it is the only way to move the retried
// request, and a delegated child, onto the next chain entry.

import { loadConfig, bindProfileContext } from './config.js';
import { isSubagent, roleIdForAgent } from './roles.js';
import { hostImport } from './bridge.js';

export const name = 'omds-model-router';
export const inject = ['loader'];

/** Failures another model cannot fix. */
const NO_FAILOVER = new Set([
  'ABORTED', 'CONTEXT_WINDOW_EXCEEDED', 'IMAGE_OFFLOAD_REQUIRED', 'INVALID_TOOL_ARGUMENTS',
  'INVALID_REPLAY_STATE', 'MODEL_SWITCH_COMPACTION_FAILED',
]);

const text = (value) => typeof value === 'string' && value !== '';
const routeKey = (route) => route.provider + '/' + route.model;

/** The configured chain and effort for one agent, or undefined when unrouted. */
export function agentPlan(loaded, agent) {
  const child = isSubagent(agent);
  const roleId = child ? roleIdForAgent(agent) : 'orchestrator';
  if (roleId === undefined) return undefined;
  const role = child ? loaded.roles[roleId] : loaded.orchestrator;
  if (role === undefined) return undefined;
  if (!child && loaded.stripOrchestratorModel) return undefined;
  let chain = loaded.chains?.[roleId] ?? [];
  if (!chain.length && text(role.provider) && text(role.model)) {
    chain = [{ provider: role.provider, model: role.model, variant: role.variant }];
  }
  if (!chain.length) return undefined;
  const effort = role.effort;
  return {
    roleId,
    child,
    chain: chain.map((entry) => ({
      provider: entry.provider,
      model: entry.model,
      effort: text(effort) ? effort : entry.variant,
    })),
  };
}

/**
 * A selection the host will accept: undefined when the route cannot be
 * resolved, without an effort the model does not offer.
 */
export async function usableSelection(llm, entry) {
  const selection = { provider: entry.provider, model: entry.model };
  let info;
  try {
    info = await llm?.resolveModelInfo?.(entry.provider, entry.model);
  } catch {
    return undefined;
  }
  const efforts = (info?.reasoning?.efforts ?? []).map((item) => (typeof item === 'string' ? item : item.id));
  if (text(entry.effort) && efforts.includes(entry.effort)) selection.reasoningEffort = entry.effort;
  return selection;
}

function currentRoute(agent) {
  return agent.model?.current?.();
}

/** Router state machine, exported for tests. */
export function createRouter(ctx, { load = () => loadConfig(ctx), sleep } = {}) {
  const states = new WeakMap();
  const wait = sleep ?? ((ms, signal) => new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  }));
  const llm = (agent) => agent.ctx?.get?.('llm') ?? ctx.get?.('llm') ?? ctx.llm;

  async function firstUsable(agent, chain, skip = new Set()) {
    for (const entry of chain) {
      if (skip.has(routeKey(entry))) continue;
      const selection = await usableSelection(llm(agent), entry);
      if (selection !== undefined) return selection;
      skip.add(routeKey(entry));
    }
    return undefined;
  }

  /** The user picked a model for this session, so the preset must not replace it. */
  function userChose(agent) {
    const fallback = ctx.get?.('agentDefaultModel')?.currentSelection?.();
    const current = currentRoute(agent);
    return fallback !== undefined && current !== undefined && routeKey(fallback) !== routeKey(current);
  }

  async function created(agent) {
    if (typeof agent.model?.select !== 'function') return;
    // A resumed session keeps the route it already runs.
    if (agent.session?.requestHeader?.() !== undefined) return;
    const plan = agentPlan(load(), agent);
    if (plan === undefined) return;
    const state = stateOf(agent);
    state.plan = JSON.stringify(plan.chain);
    if (!plan.child && userChose(agent)) return;
    const selection = await firstUsable(agent, plan.chain);
    if (selection !== undefined) agent.model.select(selection);
  }

  function stateOf(agent) {
    let state = states.get(agent);
    if (!state) states.set(agent, state = { tried: new Set(), retries: 0 });
    return state;
  }

  /** Remember the step's selection object and apply a configuration edit. */
  async function preStep({ agent, step, turn, modelSelection }) {
    const state = stateOf(agent);
    const position = turn + ':' + step;
    if (state.position !== position) {
      state.position = position;
      state.tried = new Set();
      state.retries = 0;
    }
    state.selection = modelSelection;
    if (typeof agent.model?.select !== 'function') return;
    const plan = agentPlan(load(), agent);
    if (plan === undefined) return;
    const next = JSON.stringify(plan.chain);
    if (state.plan !== undefined && state.plan !== next) {
      const selection = await firstUsable(agent, plan.chain);
      if (selection !== undefined) {
        agent.model.select(selection);
        rewrite(modelSelection, selection);
      }
    }
    state.plan = next;
  }

  function rewrite(target, selection) {
    if (!target || Object.isFrozen(target)) return false;
    delete target.reasoningEffort;
    Object.assign(target, selection);
    return true;
  }

  async function requestError(payload, next) {
    const decision = await next();
    const { agent, failure, signal } = payload;
    const loaded = load();
    const policy = loaded.fallback;
    if (!policy || policy.enabled === false || signal?.aborted || NO_FAILOVER.has(failure?.code)) return decision;
    const plan = agentPlan(loaded, agent);
    const state = stateOf(agent);
    if (plan === undefined || plan.chain.length < 2 || !state.selection) return decision;
    const maxRetries = policy.maxRetries ?? 3;
    // Host retries are tolerated up to the budget before the chain advances.
    if (decision?.kind === 'retry' && state.retries < maxRetries) {
      state.retries += 1;
      return decision;
    }
    state.tried.add(routeKey(state.selection));
    const selection = await firstUsable(agent, plan.chain, state.tried);
    if (selection === undefined || !rewrite(state.selection, selection)) return decision;
    state.retries = 0;
    agent.model?.select?.(selection);
    ctx.logger?.warn?.('dsh-omo-slim: role "%s": %s, switching to %s', plan.roleId,
      String(failure?.code), routeKey(selection));
    const delay = policy.retryDelayMs ?? 500;
    if (delay > 0) await wait(delay, signal);
    return signal?.aborted ? decision : { kind: 'retry' };
  }

  return { created, preStep, requestError };
}

export async function apply(ctx, config = {}) {
  bindProfileContext(ctx, config.profileId);
  const scope = await hostImport(ctx, '@deepseek-ai/dsh-scope');
  const owner = scope.scopeOf(ctx);
  const mine = (agent) => owner !== undefined && agent?.ctx !== undefined
    && scope.scopeChainOf(scope.scopeOf(agent.ctx)).includes(owner);
  const router = createRouter(ctx);
  const report = (error) => ctx.logger?.warn?.('dsh-omo-slim: model routing failed: %s', String(error?.message ?? error));
  ctx.effect(() => ctx.on('agent/created', async ({ agent }) => {
    if (mine(agent)) await router.created(agent).catch(report);
  }, { global: true }), 'omds-model-router: agent/created');
  ctx.effect(() => ctx.on('agent/pre-step', async (payload, next) => {
    if (mine(payload.agent)) await router.preStep(payload).catch(report);
    return next();
  }, { global: true }), 'omds-model-router: agent/pre-step');
  ctx.effect(() => ctx.on('agent/request-error', (payload, next) => (
    mine(payload.agent) ? router.requestError(payload, next) : next()
  ), { global: true }), 'omds-model-router: agent/request-error');
}
