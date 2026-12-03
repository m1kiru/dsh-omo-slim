// R5: top-level OMO Slim settings in the card. Exercises the dirty/write
// contract (buildDraft → planUserOps → draftToConfig → buildDraft), JSON and
// timeout validation, and the inert OpenCode-only notices. The card bundle is
// materialized under the same mocked window/host as client-card.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const clientPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'client', 'client.js');
const source = readFileSync(clientPath, 'utf8');

const mockReact = { createElement: (type, props, ...children) => ({ type, props, children }) };
const primitives = {
  Button: {}, Input: {}, Toast: {}, Modal: {},
  IconCheckOutline16: {}, IconWarningOutline16: {}, IconChevronDownOutline14: {},
};

function loadCard() {
  const registrations = [];
  globalThis.window = { __ModuleLoader__: { load: (registration) => registrations.push(registration) } };
  try {
    new Function(source)();
  } finally {
    delete globalThis.window;
  }
  const bundle = registrations[0];
  return bundle.factory((spec) => {
    if (spec === 'react') return mockReact;
    if (spec === '@deepseek-ai/dsh-client-ui-primitives') return primitives;
    throw new Error(`unexpected require("${spec}")`);
  });
}

const card = loadCard();
const BASE = {
  preset: 'p',
  presets: {
    p: {
      oracle: { enabled: true, provider: 'prov', model: 'm1', effort: 'high' },
      observer: { enabled: false },
    },
  },
  advanced: { roles: {} },
};
const draftFor = (patchSettings = {}, patchValue = {}) => {
  const value = { ...JSON.parse(JSON.stringify(BASE)), ...patchValue };
  const draft = card.buildDraft(value, value.advanced, BASE);
  draft.settings = { ...draft.settings, ...patchSettings,
    lists: { ...draft.settings.lists, ...(patchSettings.lists ?? {}) },
    booleans: { ...draft.settings.booleans, ...(patchSettings.booleans ?? {}) },
    json: { ...draft.settings.json, ...(patchSettings.json ?? {}) } };
  return draft;
};
const topLevelOps = (ops) => ops.filter((op) => op.path.length === 1);

test('buildDraft exposes every requested top-level field', () => {
  const draft = card.buildDraft(BASE, BASE.advanced, BASE);
  for (const field of card.SETTINGS_LIST_FIELDS) assert.equal(draft.settings.lists[field], '');
  for (const field of card.SETTINGS_BOOLEAN_FIELDS) assert.equal(draft.settings.booleans[field], undefined);
  assert.equal(draft.settings.questionTimeoutMs, '');
  for (const field of card.SETTINGS_JSON_FIELDS) assert.equal(draft.settings.json[field], '');
  assert.deepEqual(card.SETTINGS_JSON_FIELDS, ['multiplexer', 'interview', 'backgroundJobs', 'fallback', 'council', 'companion', 'acpAgents', 'marketplace']);
});

test('effective values populate the draft and a clean draft plans no top-level op', () => {
  const value = {
    ...BASE,
    disabled_agents: ['observer'],
    setDefaultAgent: true,
    questionTimeoutMs: 30000,
    council: { seats: [] },
  };
  const draft = card.buildDraft(value, value.advanced, BASE);
  assert.equal(draft.settings.lists.disabled_agents, 'observer');
  assert.equal(draft.settings.booleans.setDefaultAgent, true);
  assert.equal(draft.settings.questionTimeoutMs, '30000');
  assert.match(draft.settings.json.council, /"seats"/);
  const ops = card.planUserOps(BASE, {
    disabled_agents: ['observer'], setDefaultAgent: true, questionTimeoutMs: 30000, council: { seats: [] },
  }, draft);
  assert.deepEqual(topLevelOps(ops), []);
});

test('list, boolean, timeout and JSON edits plan top-level set ops', () => {
  const draft = draftFor({
    lists: { disabled_tools: 'bash, read\ngrep' },
    booleans: { compactSidebar: true },
    questionTimeoutMs: '2500',
    json: { fallback: '{"maxRetries": 2}' },
  });
  const ops = topLevelOps(card.planUserOps(BASE, {}, draft));
  const byName = Object.fromEntries(ops.map((op) => [op.path[0], op]));
  assert.deepEqual(byName.disabled_tools.value, ['bash', 'read', 'grep']);
  assert.equal(byName.compactSidebar.value, true);
  assert.equal(byName.questionTimeoutMs.value, 2500);
  assert.deepEqual(byName.fallback.value, { maxRetries: 2 });
  assert.ok(byName.disabled_tools && byName.compactSidebar && byName.questionTimeoutMs && byName.fallback);
});

test('clearing a value plans unset for a user layer that had it', () => {
  const user = { disabled_agents: ['observer'], setDefaultAgent: true, questionTimeoutMs: 10, council: { seats: [] } };
  const draft = draftFor({});
  const ops = topLevelOps(card.planUserOps(BASE, user, draft));
  const unset = ops.filter((op) => op.op === 'unset').map((op) => op.path[0]).sort();
  assert.deepEqual(unset, ['council', 'disabled_agents', 'questionTimeoutMs', 'setDefaultAgent']);
  assert.ok(ops.every((op) => op.op === 'unset'));
});

test('switching a boolean back off clears the override instead of storing false', () => {
  const draft = draftFor({ booleans: { setDefaultAgent: false } });
  const ops = topLevelOps(card.planUserOps(BASE, { setDefaultAgent: true }, draft));
  assert.deepEqual(ops, [{ op: 'unset', path: ['setDefaultAgent'] }]);
  assert.equal(card.settingsDraftInvalid(draft.settings), false);
});

test('an empty list is inherit, not an explicit empty override', () => {
  const draft = draftFor({ lists: { disabled_agents: '   ' } });
  assert.deepEqual(topLevelOps(card.planUserOps(BASE, {}, draft)), []);
  const cleared = topLevelOps(card.planUserOps(BASE, { disabled_agents: ['x'] }, draft));
  assert.deepEqual(cleared, [{ op: 'unset', path: ['disabled_agents'] }]);
});

test('invalid JSON and a negative timeout block saving', () => {
  for (const raw of ['{oops', '[1,2]', '42', '"text"']) {
    const draft = draftFor({ json: { fallback: raw } });
    assert.equal(card.settingsDraftInvalid(draft.settings), true, raw + ' must be rejected');
    assert.deepEqual(topLevelOps(card.planUserOps(BASE, {}, draft)), [], raw + ' plans no write');
  }
  for (const raw of ['-1', 'abc', 'Infinity']) {
    const draft = draftFor({ questionTimeoutMs: raw });
    assert.equal(card.settingsDraftInvalid(draft.settings), true, raw + ' must be rejected');
  }
  assert.equal(card.parseJsonField('').ok, true);
  assert.equal(card.parseJsonField('').value, undefined);
  assert.equal(card.parseQuestionTimeout('').value, undefined);
  assert.equal(card.parseQuestionTimeout('0').value, 0);
});

test('draftToConfig keeps top-level overrides and omits inherited defaults', () => {
  const draft = draftFor({
    lists: { disabled_hooks: 'tool-loop-guard' },
    booleans: { liveConfigRefresh: true },
    questionTimeoutMs: '1000',
    json: { interview: '{"enabled": false}' },
  });
  const doc = card.draftToConfig(draft, {}, BASE);
  assert.deepEqual(doc.disabled_hooks, ['tool-loop-guard']);
  assert.equal(doc.liveConfigRefresh, true);
  assert.equal(doc.questionTimeoutMs, 1000);
  assert.deepEqual(doc.interview, { enabled: false });
  const clean = card.draftToConfig(card.buildDraft(BASE, BASE.advanced, BASE), {}, BASE);
  for (const field of [...card.SETTINGS_LIST_FIELDS, ...card.SETTINGS_BOOLEAN_FIELDS, 'questionTimeoutMs', ...card.SETTINGS_JSON_FIELDS]) {
    assert.equal(clean[field], undefined, field + ' must not be written when it matches the base');
  }
});

test('round-trip draft → config → draft preserves new fields', () => {
  const draft = draftFor({
    lists: { disabled_mcps: 'exa, gh_grep' },
    booleans: { stripOrchestratorModel: true },
    questionTimeoutMs: '4200',
    json: { backgroundJobs: '{"mode": "native"}' },
  });
  const doc = card.draftToConfig(draft, {}, BASE);
  const effective = card.mergeProfileConfig(BASE, doc);
  const back = card.buildDraft(effective, effective.advanced, BASE);
  assert.equal(back.settings.lists.disabled_mcps, 'exa, gh_grep');
  assert.equal(back.settings.booleans.stripOrchestratorModel, true);
  assert.equal(back.settings.questionTimeoutMs, '4200');
  assert.deepEqual(card.parseJsonField(back.settings.json.backgroundJobs).value, { mode: 'native' });
  assert.deepEqual(topLevelOps(card.planUserOps(BASE, {}, back)), topLevelOps(card.planUserOps(BASE, {}, draft)));
});

test('inert OpenCode-only fields are marked, applied fields are not', () => {
  for (const field of ['multiplexer', 'interview', 'backgroundJobs', 'fallback', 'companion', 'acpAgents', 'marketplace']) {
    assert.equal(card.SETTINGS_INERT_JSON.has(field), true, field + ' must be marked inert');
  }
  assert.equal(card.SETTINGS_INERT_JSON.has('council'), false, 'council is consumed by DSH compile');
  assert.deepEqual([...card.SETTINGS_INERT_SWITCHES].sort(), ['autoUpdate', 'sidebar', 'tui']);
  for (const field of card.SETTINGS_INERT_SWITCHES) {
    assert.equal(card.SETTINGS_BOOLEAN_FIELDS.includes(field), false, field + ' is inert and has no control');
  }
  assert.match(source, /inertOpenCodeOnly/, 'the inert notice is rendered from a locale key');
  assert.match(source, /settingsJsonInvalid/, 'invalid JSON has a locale error key');
});

test('DSH compiler pipeline consumes only the documented active list fields', () => {
  const presetSource = readFileSync(new URL('../preset/config.js', import.meta.url), 'utf8');
  const compileSource = readFileSync(new URL('../engine/compile.js', import.meta.url), 'utf8');
  for (const field of ['disabled_agents', 'disabled_mcps', 'disabled_tools', 'disabled_skills']) {
    assert.match(compileSource, new RegExp(field), field + ' is consumed by engine compile');
  }
  assert.match(presetSource, /export function hookGating[\s\S]*disabled_hooks/, 'disabled_hooks are used by the DSH hook gate');
  assert.match(presetSource, /Array\.isArray\(user\.disabled_hooks\)/, 'disabled_hooks are forwarded to preset hook gating');
  assert.doesNotMatch(presetSource, /topLevelOverrides[\s\S]{0,800}disabled_commands/, 'disabled_commands are retained but not passed to engine compile');
  for (const field of card.SETTINGS_BOOLEAN_FIELDS) {
    assert.doesNotMatch(presetSource, new RegExp(`['"]${field}['"]`), field + ' has no DSH runtime consumer');
  }
  assert.doesNotMatch(compileSource, /questionTimeoutMs/, 'questionTimeoutMs is not consumed by engine compile');
  assert.match(presetSource, /const userCouncil = user\.council/, 'council is handled by the preset adapter');
});

test('the top-level section is mounted in the card body', () => {
  assert.match(source, /const topLevelSettings = React\.createElement\(TopLevelSettings/);
  assert.match(source, /roleRows,\n\s+topLevelSettings,/);

  // Render the section directly: four groups, one inert notice per inert JSON
  // field plus the three inert switches, and an error line only for bad JSON.
  const flatten = (node, out = []) => {
    if (node === null || node === undefined || typeof node !== 'object') return out;
    if (Array.isArray(node)) { for (const child of node) flatten(child, out); return out; }
    out.push(node);
    flatten(node.children, out);
    return out;
  };
  const textOf = (node) => {
    if (typeof node === 'string') return node;
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (node && typeof node === 'object') return textOf(node.children);
    return '';
  };
  const draft = card.buildDraft(BASE, BASE.advanced, BASE);
  const texts = flatten(card.TopLevelSettings({ settings: draft.settings, writable: true, onChange: () => {}, t: (key) => key }))
    .map(textOf);
  assert.ok(texts.includes('settingsBehavior') && texts.includes('settingsSwitches') && texts.includes('settingsJson'));
  assert.equal(texts.filter((text) => text === 'inertOpenCodeOnly').length, card.SETTINGS_INERT_SWITCHES.length, 'each inert switch carries the notice');
  const inertJsonLabels = flatten(card.TopLevelSettings({ settings: draft.settings, writable: true, onChange: () => {}, t: (key) => key }))
    .map((node) => node.props?.label)
    .filter((label) => typeof label === 'string' && label.endsWith(' — inertOpenCodeOnly'));
  assert.deepEqual(inertJsonLabels.map((label) => label.replace(' — inertOpenCodeOnly', '')),
    [...card.SETTINGS_INERT_JSON].map((field) => 'settings_' + field), 'each inert JSON field is labelled');
  assert.equal(texts.filter((text) => text === 'settingsJsonInvalid').length, 0, 'valid JSON shows no error');
  assert.equal(texts.filter((text) => text === 'settingsTimeoutInvalid').length, 0, 'an empty timeout is valid');

  const broken = card.buildDraft(BASE, BASE.advanced, BASE);
  broken.settings.json.fallback = '{oops';
  broken.settings.questionTimeoutMs = '-5';
  const errors = flatten(card.TopLevelSettings({ settings: broken.settings, writable: true, onChange: () => {}, t: (key) => key }))
    .map(textOf);
  assert.ok(errors.includes('settingsJsonInvalid'), 'invalid JSON renders its error');
  assert.ok(errors.includes('settingsTimeoutInvalid'), 'an invalid timeout renders its error');
});

test('ru and en both define every new settings key', () => {
  const keys = [
    'settingsBehavior', 'settingsBehaviorHint', 'settingsSwitches', 'settingsSwitchesHint',
    'settingsNumeric', 'settingsQuestionTimeoutHint', 'settingsTimeoutInvalid',
    'settingsJson', 'settingsJsonHint', 'settingsJsonInvalid', 'inertOpenCodeOnly', 'settingsCouncilHint',
    'settingsHooksHint', 'settingsCommandsHint',
    ...card.SETTINGS_LIST_FIELDS.map((field) => 'settings_' + field),
    ...card.SETTINGS_BOOLEAN_FIELDS.map((field) => 'settings_' + field),
    ...card.SETTINGS_INERT_SWITCHES.map((field) => 'settings_' + field),
    ...card.SETTINGS_JSON_FIELDS.map((field) => 'settings_' + field),
    'settings_questionTimeoutMs',
  ];
  const { ru, en } = (() => {
    const ruMatch = source.match(/const ru = \{([\s\S]*?)\n    \};/);
    const enMatch = source.match(/const en = \{([\s\S]*?)\n    \};/);
    assert.ok(ruMatch && enMatch);
    return { ru: ruMatch[1], en: enMatch[1] };
  })();
  for (const key of keys) {
    assert.ok(new RegExp(`\\b${key}:`).test(ru), 'ru is missing ' + key);
    assert.ok(new RegExp(`\\b${key}:`).test(en), 'en is missing ' + key);
  }
});
