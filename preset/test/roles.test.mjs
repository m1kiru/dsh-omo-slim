import '../../test/isolate-env.mjs';
// preset/test/roles.test.mjs — the compiled omo-slim roster.
//
// These tests read the preset's public surface: the eight personas, the role
// ids, the compiled rows from config.js, and the engine-only facts (protected
// roles, session inheritance, MCP scoping, council seats) that the rows encode.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { PERSONAS } from '../personas.js';
import {
  COUNCILLOR_ROLE_IDS, COUNCIL_ROLE_ID, COUNCIL_SEATS, DEFAULT_DISABLED, MIN_COUNCIL_SEATS,
  PROTECTED, ROLE_IDS, ROLE_TOOLS, ROSTER, UPSTREAM_ROLE_IDS,
} from '../role-ids.js';
import { councilActive, councilSeats, loadConfig, mountRoleRows, resetConfigForTests } from '../config.js';
import { compilePatch, resolveConfig } from '../../engine/index.js';

const ROLES = ['orchestrator', 'explorer', 'oracle', 'designer', 'fixer', 'observer', 'council', 'councillor'];

function engineConfig(overrides = {}) {
  const base = {
    preset: 'omo-slim',
    presets: { 'omo-slim': { agents: {} } },
    mcpServers: {
      context7: { transport: 'streamable-http', url: 'https://mcp.context7.com/mcp' },
      gh_grep: { transport: 'streamable-http', url: 'https://mcp.grep.app' },
    },
  };
  return { ...base, ...overrides };
}

function compile(config) {
  const resolved = resolveConfig(config);
  assert.equal(resolved.valid !== false, true, JSON.stringify(resolved.errors ?? []));
  return compilePatch(resolved.resolvedConfig, {
    effectiveAgents: resolved.effectiveAgents,
    personas: PERSONAS,
    presetId: 'omo-slim',
    presetName: 'OMO Slim',
    // Tests exercise the document-shaped path; the real host passes its live
    // registry and `preset/config.js` supplies it from `mcpManager.list()`.
    availableMcps: Object.keys(resolved.resolvedConfig.mcpServers ?? {}),
  });
}

test('personas cover the eight omo-slim roles', () => {
  assert.deepEqual(Object.keys(PERSONAS).sort(), [...ROLES].sort());
  for (const roleId of ROLES) {
    assert.equal(typeof PERSONAS[roleId], 'string');
    assert.ok(PERSONAS[roleId].length > 0, roleId + ' persona is empty');
  }
});

test('roster order, tools and default-disabled/protected sets', () => {
  assert.deepEqual([...ROSTER], [
    'orchestrator', 'explorer', 'oracle', 'designer', 'fixer', 'observer', 'council', 'councillor',
  ]);
  assert.equal(ROSTER.length, 8);
  assert.deepEqual([...DEFAULT_DISABLED], ['observer']);
  assert.deepEqual([...PROTECTED], ['orchestrator', 'councillor']);
  assert.equal(MIN_COUNCIL_SEATS, 2);
  assert.deepEqual(ROLE_TOOLS, {
    explorer: 'subagent_explorer', oracle: 'subagent_oracle', designer: 'subagent_designer',
    fixer: 'subagent_fixer', observer: 'subagent_observer',
    'councillor-alpha': 'subagent_councillor_alpha',
    'councillor-beta': 'subagent_councillor_beta',
    'councillor-gamma': 'subagent_councillor_gamma', 'councillor-delta': 'subagent_councillor_delta', council: 'subagent_council',
  });
  assert.equal(ROLE_TOOLS.orchestrator, undefined);
  assert.deepEqual([...COUNCILLOR_ROLE_IDS], [...COUNCIL_SEATS]);
});

test('the bundled default config compiles the whole roster', () => {
  resetConfigForTests();
  const loaded = loadConfig();
  assert.deepEqual(Object.keys(loaded.roles).sort(), [
    'orchestrator', 'explorer', 'oracle', 'designer', 'fixer', 'observer', 'council', 'councillor',
    ...COUNCILLOR_ROLE_IDS,
  ].sort());
  assert.equal(ROSTER.length, 8);
  assert.equal(ROSTER.includes('councillor'), true);
  assert.equal(loaded.roles.orchestrator.enabled, true);
  assert.equal(loaded.roles.explorer.enabled, true);
  assert.equal(loaded.roles.oracle.enabled, true);
  assert.equal(loaded.roles.designer.enabled, true);
  assert.equal(loaded.roles.fixer.enabled, true);
  assert.equal(loaded.roles.observer.enabled, false);
  assert.equal(loaded.roles.councillor.enabled, false);
  assert.deepEqual(Object.keys(loaded.roles.councillor.seats).sort(), [...COUNCILLOR_ROLE_IDS].sort());
  for (const seatId of COUNCILLOR_ROLE_IDS) assert.equal(loaded.roles[seatId].enabled, false);
  // Observer ships disabled: it is the one role without a tool.
  assert.equal(loaded.roles.council.enabled, false);
  assert.deepEqual(councilSeats(loaded.roles), []);
  assert.equal(councilActive(loaded.roles), false);
});

test('mounted rows carry one tool per non-orchestrator role', () => {
  const rows = mountRoleRows();
  assert.deepEqual(rows.map((row) => row.id), [
    'explorer', 'oracle', 'designer', 'fixer', 'observer',
    ...COUNCILLOR_ROLE_IDS, COUNCIL_ROLE_ID, 'media-gen',
  ]);
  assert.equal(rows.some((row) => row.id === 'orchestrator'), false);
  for (const row of rows) {
    assert.equal(row.disabled, undefined);
    assert.equal(row.config.definition.roleId, row.id);
    assert.equal(typeof row.config.definition.persona, 'string');
    assert.ok(row.config.definition.persona.length > 0);
    if (row.id === 'media-gen') {
      assert.equal(row.config.definition.custom, true);
      assert.equal(row.config.definition.toolName, 'subagent_media_gen');
      assert.equal(row.config.model, undefined, 'custom shell rows are route-free');
    }
  }
});

test('bundled custom agents mount as route-free shells', () => {
  const rows = mountRoleRows();
  const mediaGen = rows.find((row) => row.id === 'media-gen');
  assert.equal(mediaGen.config.definition.custom, true);
  assert.equal(mediaGen.config.definition.toolName, 'subagent_media_gen');
  assert.equal(mediaGen.config.model, undefined, 'the live route is resolved per request, not pinned at mount');
  assert.equal(mediaGen.config.definition.route, undefined, 'a pinned definition route would shadow the live profile');
});

test('protected roles stay enabled even when listed in disabled_agents', () => {
  const rows = compile(engineConfig({ disabled_agents: ['orchestrator', 'councillor', 'observer'] }));
  const byId = new Map(rows.map((row) => [row.id, row]));
  assert.notEqual(byId.get('orchestrator').disabled, true);
  assert.notEqual(byId.get('explorer').disabled, true);
  assert.equal(byId.get('observer').disabled, true);
  for (const seatId of COUNCILLOR_ROLE_IDS) assert.equal(byId.get(seatId).disabled, true);
});

test('inheritModelFrom: session compiles to no route', () => {
  const rows = compile(engineConfig({
    presets: {
      'omo-slim': {
        agents: { oracle: { inheritModelFrom: 'session' }, explorer: { model: 'acme/fast' } },
      },
    },
  }));
  const oracle = rows.find((row) => row.id === 'oracle');
  assert.equal(oracle.config.model, undefined);
  assert.equal(oracle.config.definition.inheritModelFrom, 'session');
  assert.equal(oracle.config.definition.route, undefined);
  const explorer = rows.find((row) => row.id === 'explorer');
  assert.equal(explorer.config.model, 'acme/fast');
});

test('inheritModelFrom: orchestrator copies the orchestrator route', () => {
  const rows = compile(engineConfig({
    presets: {
      'omo-slim': {
        agents: {
          orchestrator: { model: 'acme/main' },
          oracle: { inheritModelFrom: 'orchestrator' },
        },
      },
    },
  }));
  const oracle = rows.find((row) => row.id === 'oracle');
  assert.equal(oracle.config.definition.inheritModelFrom, 'orchestrator');
  assert.deepEqual(oracle.config.definition.route, { provider: 'acme', model: 'main' });
});

test('mcps are filtered against the configured server roster', () => {
  const rows = compile(engineConfig({
    presets: {
      'omo-slim': {
        agents: {
          explorer: { mcps: ['context7', 'gh_grep', 'missing'] },
          oracle: { mcps: ['context7'] },
        },
      },
    },
  }));
  const explorer = rows.find((row) => row.id === 'explorer');
  assert.deepEqual(explorer.config.mcps, ['context7', 'gh_grep']);
  assert.deepEqual(rows.find((row) => row.id === 'oracle').config.mcps, ['context7']);
  // Council roles never mount MCP tools, even when a row asks for them.
  const seats = rows.filter((row) => COUNCILLOR_ROLE_IDS.includes(row.id));
  for (const seat of seats) assert.equal(seat.config.mcps, undefined);
});

test('the council synthesizer mounts only from two active seats', () => {
  const oneSeat = compile(engineConfig({
    presets: { 'omo-slim': { agents: { 'councillor-alpha': { enabled: true } } } },
  }));
  assert.equal(oneSeat.some((row) => row.id === COUNCIL_ROLE_ID), false);

  const twoSeats = compile(engineConfig({
    presets: {
      'omo-slim': {
        agents: { 'councillor-alpha': { enabled: true }, 'councillor-beta': { enabled: true } },
      },
    },
  }));
  const council = twoSeats.find((row) => row.id === COUNCIL_ROLE_ID);
  assert.notEqual(council, undefined);
  assert.deepEqual(council.config.tools, []);
  assert.deepEqual(council.config.deny, ['*']);
  assert.equal(twoSeats.find((row) => row.id === 'councillor-alpha').disabled, undefined);
});

test('ROSTER stays eight roles while compile expands councillor into seats', () => {
  // The roster is the logical surface; the engine compiles the `councillor`
  // family into concrete seat rows. Both must hold at once.
  assert.equal(ROSTER.length, 8);
  assert.equal(ROSTER.includes('councillor'), true);
  assert.equal(ROSTER.includes('councillor-alpha'), false);

  const rows = compile(engineConfig({
    presets: {
      'omo-slim': {
        agents: {
          councillor: { model: 'acme/seat' },
          'councillor-alpha': { enabled: true },
          'councillor-beta': { enabled: true },
        },
      },
    },
  }));
  const ids = rows.map((row) => row.id);
  for (const seatId of COUNCILLOR_ROLE_IDS) assert.equal(ids.includes(seatId), true, seatId + ' row missing');
  assert.equal(ids.includes(COUNCIL_ROLE_ID), true);
  assert.deepEqual(ROSTER, ['orchestrator', ...UPSTREAM_ROLE_IDS, COUNCIL_ROLE_ID, 'councillor']);

  // config.js links the concrete seats back to the single roster role: the seat
  // keys stay addressable, and `councillor` carries them and reflects the seats.
  const dir = mkdtempSync(join(tmpdir(), 'omds-seats-'));
  const path = join(dir, 'config.json');
  const previous = process.env.OH_MY_DSH_SLIM_CONFIG;
  try {
    writeFileSync(path, JSON.stringify({
      preset: 'omo-slim',
      presets: {
        'omo-slim': {
          councillor: { model: 'acme/seat' },
          'councillor-alpha': { enabled: true },
          'councillor-beta': { enabled: true },
        },
      },
    }));
    process.env.OH_MY_DSH_SLIM_CONFIG = path;
    resetConfigForTests();
    const loaded = loadConfig();
    assert.equal(loaded.roles.councillor.enabled, true);
    assert.deepEqual(Object.keys(loaded.roles.councillor.seats).sort(), [...COUNCILLOR_ROLE_IDS].sort());
    assert.deepEqual(councilSeats(loaded.roles), ['councillor-alpha', 'councillor-beta']);
    assert.equal(councilActive(loaded.roles), true);
  } finally {
    if (previous === undefined) delete process.env.OH_MY_DSH_SLIM_CONFIG;
    else process.env.OH_MY_DSH_SLIM_CONFIG = previous;
    resetConfigForTests();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a user document overrides the bundled defaults through the adapter', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omds-roles-'));
  const path = join(dir, 'config.json');
  const previous = process.env.OH_MY_DSH_SLIM_CONFIG;
  try {
    writeFileSync(path, JSON.stringify({
      preset: 'omo-slim',
      presets: {
        'omo-slim': {
          orchestrator: { model: 'acme/main', effort: 'high' },
          oracle: { provider: 'acme', model: 'slow', temperature: 0.3 },
          'councillor-alpha': { enabled: true },
          'councillor-beta': { enabled: true },
        },
      },
    }));
    process.env.OH_MY_DSH_SLIM_CONFIG = path;
    resetConfigForTests();
    const loaded = loadConfig();
    assert.equal(loaded.source, path);
    assert.equal(loaded.roles.orchestrator.effort, 'high');
    assert.equal(loaded.roles.oracle.provider, 'acme');
    assert.equal(loaded.roles.oracle.model, 'slow');
    assert.equal(loaded.roles.oracle.temperature, 0.3);
    assert.deepEqual(councilSeats(loaded.roles), ['councillor-alpha', 'councillor-beta']);
    assert.equal(councilActive(loaded.roles), true);
    assert.equal(loaded.roles.council.enabled, true);
  } finally {
    if (previous === undefined) delete process.env.OH_MY_DSH_SLIM_CONFIG;
    else process.env.OH_MY_DSH_SLIM_CONFIG = previous;
    resetConfigForTests();
    rmSync(dir, { recursive: true, force: true });
  }
});
