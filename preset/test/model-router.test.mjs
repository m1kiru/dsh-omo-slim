// Preset routes, `variant` and fallback chains on the model-selection API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter, agentPlan } from '../model-router.js';
import { keepSelection } from '../subagent-roles.js';

const chain = [
  { provider: 'a', model: 'one', variant: 'high' },
  { provider: 'a', model: 'two', variant: 'low' },
  { provider: 'b', model: 'three' },
];
const loaded = {
  roles: {},
  orchestrator: { provider: 'a', model: 'one', variant: 'high' },
  chains: { orchestrator: chain },
  fallback: { enabled: true, maxRetries: 1, retryDelayMs: 7 },
};
const llm = { resolveModelInfo: async (_provider, model) => ({ reasoning: { efforts: model === 'two' ? [] : [{ id: 'high' }, { id: 'low' }] } }) };

function agent(current = { provider: 'z', model: 'default' }) {
  const selected = [];
  return {
    selected,
    ctx: { get: () => llm },
    options: {},
    session: { header: {}, events: [], requestHeader: () => undefined },
    model: { current: () => current, select: (selection) => selected.push(selection) },
  };
}

const router = (extra = {}, config = loaded) => {
  const sleeps = [];
  const instance = createRouter({ get: () => undefined, ...extra }, { load: () => config, sleep: async (ms) => { sleeps.push(ms); } });
  return { ...instance, sleeps };
};

test('a new session takes the preset route with variant as the effort', async () => {
  const subject = agent();
  await router().created(subject);
  assert.deepEqual(subject.selected, [{ provider: 'a', model: 'one', reasoningEffort: 'high' }]);
});

test('a model the user picked and a resumed session are left alone', async () => {
  const picked = agent({ provider: 'z', model: 'picked' });
  await router({ get: (key) => (key === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'z', model: 'default' }) } : undefined) }).created(picked);
  assert.deepEqual(picked.selected, []);
  const resumed = agent();
  resumed.session.requestHeader = () => ({ config: {} });
  await router().created(resumed);
  assert.deepEqual(resumed.selected, []);
});

test('stripOrchestratorModel and an unrouted role yield no plan', () => {
  assert.equal(agentPlan({ ...loaded, stripOrchestratorModel: true }, agent()), undefined);
  assert.equal(agentPlan({ ...loaded, orchestrator: {}, chains: {} }, agent()), undefined);
});

test('after the host retry budget the retried request moves down the chain', async () => {
  const subject = agent();
  const { preStep, requestError, sleeps } = router();
  const selection = { provider: 'a', model: 'one', reasoningEffort: 'high' };
  await preStep({ agent: subject, turn: 1, step: 1, modelSelection: selection });
  const failed = { agent: subject, failure: { code: 'RATE_LIMIT' }, signal: new AbortController().signal };
  const hostRetry = async () => ({ kind: 'retry' });

  assert.deepEqual(await requestError(failed, hostRetry), { kind: 'retry' });
  assert.equal(selection.model, 'one', 'within maxRetries the host keeps the model');
  assert.deepEqual(await requestError(failed, hostRetry), { kind: 'retry' });
  assert.deepEqual(selection, { provider: 'a', model: 'two' }, 'unsupported effort is dropped');
  assert.deepEqual(await requestError(failed, async () => undefined), { kind: 'retry' });
  assert.deepEqual(selection, { provider: 'b', model: 'three' });
  assert.equal(await requestError(failed, async () => undefined), undefined, 'an exhausted chain surfaces the error');
  assert.deepEqual(sleeps, [7, 7]);
});

test('no failover when disabled or when another model cannot help', async () => {
  for (const [config, code] of [[{ ...loaded, fallback: { enabled: false } }, 'RATE_LIMIT'], [loaded, 'CONTEXT_WINDOW_EXCEEDED']]) {
    const subject = agent();
    const { preStep, requestError } = router({}, config);
    await preStep({ agent: subject, turn: 1, step: 1, modelSelection: { provider: 'a', model: 'one' } });
    assert.equal(await requestError({ agent: subject, failure: { code } }, async () => undefined), undefined);
  }
});

test('agent/request keeps the fixed route and effort on selection-API hosts', () => {
  const resolved = { provider: 'a', model: 'two', maxTokens: 100 };
  assert.deepEqual(
    keepSelection({ provider: 'a', model: 'one', reasoningEffort: 'high', maxTokens: 9, temperature: 0.1 }, resolved),
    { provider: 'a', model: 'two', maxTokens: 100, temperature: 0.1 });
});

test('the bundled preset ships the orchestrator permissions', async () => {
  const { loadConfig } = await import('../config.js');
  const loaded = loadConfig();
  assert.equal(loaded.permissions.orchestrator.edit, 'deny');
  assert.equal(loaded.permissions.orchestrator.shell, 'deny');
});
