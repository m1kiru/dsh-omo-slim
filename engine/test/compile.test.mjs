import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compilePatch, roleToolName, customAgentIds, routeFromModel, SEAT_ROLE_IDS } from '../compile.js';

const servers = { context7: {}, gh_grep: {}, exa: {} };

const byId = (rows) => Object.fromEntries(rows.map((row) => [row.id, row]));

const baseConfig = () => ({
  mcpServers: servers,
  agents: {
    orchestrator: { model: 'deepseek/v4' },
    explorer: { model: 'deepseek/fast' },
    oracle: { model: 'deepseek/pro' },
  },
});

test('compilePatch emits one row per base role plus council rows', () => {
  const rows = compilePatch({
    ...baseConfig(),
    council: { seats: [{ id: 'alpha' }, { id: 'beta' }] },
  });
  assert.deepEqual(rows.map((row) => row.id), [
    'orchestrator', 'explorer', 'oracle', 'designer', 'fixer', 'observer',
    ...SEAT_ROLE_IDS, 'council',
  ]);
  for (const row of rows) {
    assert.equal(row.name, 'dsh-omo-slim/roles');
    assert.equal(row.config.provider, 'spawn');
    assert.equal(row.config.backgroundMode, 'continuable');
    assert.equal(row.config.maxDepth, 1);
  }
});

test('an inactive council emits seats but no synthesizer', () => {
  const rows = compilePatch(baseConfig());
  assert.equal(rows.some((row) => row.id === 'council'), false);
  assert.equal(rows.filter((row) => row.id.startsWith('councillor-')).length, 3);
});

test('compilePatch exposes registry metadata on the array', () => {
  const rows = compilePatch({}, { presetId: 'mine', presetName: 'Mine' });
  assert.equal(rows.definition.id, 'mine');
  assert.equal(rows.definition.name, 'Mine');
  assert.equal(rows.definition.plugins.length, rows.length);
  assert.ok(Array.isArray(rows.warnings));
  assert.equal(typeof rows.personas, 'object');
});

test('model "provider/model" stays a single validated route string', () => {
  const row = byId(compilePatch(baseConfig())).oracle;
  assert.equal(row.config.provider, 'spawn');
  assert.equal(row.config.model, 'deepseek/pro');
  assert.deepEqual(row.config.definition.route, { provider: 'deepseek', model: 'pro' });
});

test('model array with variant object keeps variant', () => {
  const rows = compilePatch({
    agents: { oracle: { model: ['deepseek/pro', { id: 'kimi/k2', variant: 'high' }] } },
  });
  const row = byId(rows).oracle;
  assert.equal(row.config.model, 'deepseek/pro');
});

test('a variant object alone provides the route and variant', () => {
  const rows = compilePatch({
    agents: { oracle: { model: [{ id: 'kimi/k2', variant: 'high' }] } },
  });
  const row = byId(rows).oracle.config;
  assert.equal(row.model, 'kimi/k2');
  assert.equal(row.variant, 'high');
});

test('model without a provider prefix warns and inherits', () => {
  const rows = compilePatch({ agents: { oracle: { model: 'justamodel' } } });
  assert.equal(byId(rows).oracle.config.model, undefined);
  assert.ok(rows.warnings.some((w) => w.path === 'agents.oracle.model'));
});

test('temperature, effort and maxTokens are forwarded', () => {
  const rows = compilePatch({
    agents: { oracle: { model: 'a/b', temperature: 0.3, effort: 'high', maxTokens: 4096 } },
  });
  const row = byId(rows).oracle.config;
  assert.equal(row.temperature, 0.3);
  assert.equal(row.reasoningEffort, 'high');
  assert.equal(row.maxTokens, 4096);
});

test('maxTokens without model metadata is preserved without an invented fallback clamp', () => {
  const rows = compilePatch({ agents: { oracle: { model: 'a/b', maxTokens: 100000 } } });
  assert.equal(byId(rows).oracle.config.maxTokens, 100000);
  assert.equal(rows.warnings.some((w) => /clamped/.test(w.message)), false);
});

test('maxTokens above the model limit is clamped with a warning', () => {
  const rows = compilePatch(
    { agents: { oracle: { model: 'a/b', maxTokens: 100000 } } },
    { modelMaxTokens: { 'a/b': 32000 } },
  );
  assert.equal(byId(rows).oracle.config.maxTokens, 32000);
  assert.ok(rows.warnings.some((w) => /clamped/.test(w.message)));
});

test('disable lists and defaults reach the rows', () => {
  const rows = compilePatch({
    ...baseConfig(),
    disabled_agents: ['fixer'],
    disabled_tools: ['bash'],
  });
  const map = byId(rows);
  assert.equal(map.fixer.disabled, true);
  assert.equal(map.explorer.disabled, undefined);
});

test('observer is disabled by default and re-enableable', () => {
  assert.equal(byId(compilePatch(baseConfig())).observer.disabled, true);
  const rows = compilePatch({ ...baseConfig(), agents: { ...baseConfig().agents, observer: { enabled: true } } });
  assert.equal(byId(rows).observer.disabled, undefined);
});

test('protected roles cannot be disabled', () => {
  const rows = compilePatch({ ...baseConfig(), disabled_agents: ['orchestrator'] });
  assert.equal(byId(rows).orchestrator.disabled, undefined);
  assert.ok(rows.warnings.some((w) => w.path === 'disabled_agents.orchestrator'));
});

test('mcps filter resolves against the host roster when one is supplied', () => {
  const rows = compilePatch({
    mcpServers: servers,
    agents: {
      explorer: { mcps: ['*', '!exa'] },
      oracle: { mcps: ['context7'] },
      fixer: { mcps: ['ghost'] },
    },
  }, { availableMcps: Object.keys(servers) });
  const map = byId(rows);
  assert.deepEqual(map.explorer.config.mcps, ['context7', 'gh_grep']);
  assert.deepEqual(map.oracle.config.mcps, ['context7']);
  assert.equal(map.fixer.config.mcps, undefined);
  assert.ok(rows.warnings.some((w) => /ghost/.test(w.message)));
});

test('MCP names use the host roster when available, otherwise fail open without weakening restrictions', () => {
  const requested = ['graph-indexer', 'context7', 'camoufox', 'gh_grep'];
  const configured = compilePatch({
    mcpServers: {},
    disabled_mcps: ['camoufox'],
    agents: { explorer: { mcps: requested }, 'councillor-alpha': { mcps: requested } },
    council: { seats: [{ id: 'alpha' }] },
  }, { availableMcps: ['graph-indexer', 'context7', 'camoufox', 'gh_grep'] });
  assert.deepEqual(byId(configured).explorer.config.mcps, ['graph-indexer', 'context7', 'gh_grep']);
  assert.equal(byId(configured)['councillor-alpha'].config.mcps, undefined);

  const unavailable = compilePatch({
    mcpServers: {},
    disabled_mcps: ['camoufox'],
    agents: { explorer: { mcps: requested }, 'councillor-alpha': { mcps: requested } },
    council: { seats: [{ id: 'alpha' }] },
  });
  assert.deepEqual(byId(unavailable).explorer.config.mcps, ['graph-indexer', 'context7', 'gh_grep']);
  assert.equal(byId(unavailable)['councillor-alpha'].config.mcps, undefined);
});

test('global disabled_mcps removes a server everywhere', () => {
  const rows = compilePatch({
    mcpServers: servers,
    disabled_mcps: ['exa'],
    agents: { explorer: { mcps: ['*'] } },
  }, { availableMcps: Object.keys(servers) });
  assert.deepEqual(byId(rows).explorer.config.mcps, ['context7', 'gh_grep']);
});

test('council seats are read-only and tool-less when inactive', () => {
  const rows = compilePatch({ mcpServers: servers, agents: { explorer: { mcps: ['*'] } } });
  const seat = byId(rows)['councillor-alpha'];
  assert.equal(seat.disabled, true);
  assert.deepEqual(seat.config.tools, ['read', 'glob', 'grep']);
  assert.equal(seat.config.mcps, undefined);
});

test('council seat tools cannot be escalated beyond read/glob/grep', () => {
  const rows = compilePatch({
    council: { seats: [{ id: 'alpha' }, { id: 'beta' }] },
    agents: { councillor: { tools: ['read', 'bash', 'grep'] } },
  });
  assert.deepEqual(byId(rows)['councillor-alpha'].config.tools, ['read', 'grep']);
  assert.ok(rows.warnings.some((w) => /read-only/.test(w.message)));
});

test('two enabled seats produce a synthesis-only council row', () => {
  const rows = compilePatch({
    council: { seats: [{ id: 'alpha' }, { id: 'beta' }, { id: 'gamma', enabled: false }] },
    agents: { council: { model: 'deepseek/judge' } },
  });
  const map = byId(rows);
  assert.equal(map['councillor-alpha'].disabled, undefined);
  assert.equal(map['councillor-beta'].disabled, undefined);
  assert.equal(map['councillor-gamma'].disabled, true);
  assert.deepEqual(map.council.config.tools, []);
  assert.deepEqual(map.council.config.deny, ['*']);
  assert.equal(map.council.config.model, 'deepseek/judge');
});

test('fewer than two seats omit the council row', () => {
  const rows = compilePatch({ council: { seats: [{ id: 'alpha' }] } });
  assert.equal(byId(rows).council, undefined);
  assert.equal(rows.filter((row) => row.id === 'council').length, 0);
});

test('council row never mounts MCP servers', () => {
  const rows = compilePatch({
    mcpServers: servers,
    council: { seats: [{ id: 'alpha' }, { id: 'beta' }] },
    agents: { council: { mcps: ['context7'] } },
  });
  assert.equal(byId(rows).council.config.mcps, undefined);
  assert.ok(rows.warnings.some((w) => /cannot mount MCP/.test(w.message)));
});

test('per-seat model override wins over the shared councillor config', () => {
  const rows = compilePatch({
    council: { seats: [{ id: 'alpha', model: 'kimi/k2' }] },
    agents: { councillor: { model: 'deepseek/base' } },
  });
  assert.equal(byId(rows)['councillor-alpha'].config.model, 'kimi/k2');
});

test('inheritModelFrom orchestrator copies the orchestrator route', () => {
  const rows = compilePatch({
    agents: {
      orchestrator: { model: 'deepseek/v4', variant: 'max' },
      oracle: { model: 'ignored/route', inheritModelFrom: 'orchestrator' },
    },
  });
  const row = byId(rows).oracle.config;
  assert.equal(row.model, 'deepseek/v4');
  assert.equal(row.variant, 'max');
  assert.equal(row.definition.inheritModelFrom, 'orchestrator');
});

test('inheritModelFrom session emits no route at all', () => {
  const rows = compilePatch({
    agents: { orchestrator: { model: 'deepseek/v4' }, oracle: { model: 'ignored/route', inheritModelFrom: 'session' } },
  });
  const row = byId(rows).oracle.config;
  assert.equal(row.model, undefined);
  assert.equal(row.variant, undefined);
  assert.equal(row.definition.inheritModelFrom, 'session');
});

test('personas are attached to rows and reported', () => {
  const rows = compilePatch(baseConfig(), { personas: { oracle: 'You are the oracle.' } });
  assert.equal(byId(rows).oracle.config.persona, 'You are the oracle.');
  assert.equal(rows.personas.oracle, 'You are the oracle.');
  assert.equal(rows.personas.fixer, null);
});

test('compilePatch does not mutate the input config', () => {
  const config = baseConfig();
  const snapshot = JSON.parse(JSON.stringify(config));
  compilePatch(config);
  assert.deepEqual(config, snapshot);
});

test('routeFromModel handles the supported shapes', () => {
  assert.deepEqual(routeFromModel('x', { model: 'p/m' }), { provider: 'p', model: 'm' });
  assert.deepEqual(routeFromModel('x', { model: 'p/m', variant: 'low' }), { provider: 'p', model: 'm', variant: 'low' });
  assert.deepEqual(routeFromModel('x', { model: [{ id: 'p/m', variant: 'high' }] }), { provider: 'p', model: 'm', variant: 'high' });
  assert.equal(routeFromModel('x', {}), null);
});

test('roleToolName normalizes separators and drops other characters', () => {
  assert.equal(roleToolName('media-gen'), 'subagent_media_gen');
  assert.equal(roleToolName('Media.Gen'), 'subagent_media_gen');
  assert.equal(roleToolName('a--b'), 'subagent_a_b');
  assert.equal(roleToolName('a b/c'), 'subagent_a_b_c');
  assert.equal(roleToolName('UPPER'), 'subagent_upper');
});

test('customAgentIds keeps non-empty root definitions outside the fixed roster', () => {
  assert.deepEqual(customAgentIds({
    'media-gen': { model: 'p/m' },
    oracle: { model: 'p/m' },
    council: { model: 'p/m' },
    councillor: { model: 'p/m' },
    empty: {},
    list: [],
  }), ['media-gen']);
});

test('compilePatch emits a custom role row after the council rows', () => {
  const rows = compilePatch({
    mcpServers: servers,
    council: { seats: [{ id: 'alpha' }, { id: 'beta' }] },
    agents: {
      orchestrator: { model: 'p/main' },
      'media-gen': {
        model: 'p/image',
        temperature: 0.2,
        description: 'Image generation',
        prompt: 'You are media-gen.',
        mcps: ['context7'],
      },
    },
  });
  const ids = rows.map((row) => row.id);
  assert.equal(ids.at(-1), 'media-gen');
  const row = byId(rows)['media-gen'].config;
  assert.equal(row.definition.custom, true);
  assert.equal(row.definition.toolName, 'subagent_media_gen');
  assert.equal(row.definition.description, 'Image generation');
  assert.equal(row.persona, 'You are media-gen.', 'the prompt is the persona');
  assert.equal(row.model, 'p/image');
  assert.equal(row.temperature, 0.2);
  assert.deepEqual(row.mcps, ['context7']);
});

test('a custom role falls back to its description when no prompt is given', () => {
  const rows = compilePatch({ agents: { 'media-gen': { description: 'Image generation' } } });
  assert.equal(byId(rows)['media-gen'].config.persona, 'Image generation');
});
