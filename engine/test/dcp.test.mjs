// The dcp block: strategies resolve into host policy, custom prompts become
// orchestrator guidance, and a typo never hides behind a default.
import test from 'node:test';
import assert from 'node:assert/strict';

import { DCP_DEFAULTS, compactionBasicConfig, dcpGuidanceText, dshDcpConfig, patchRows, resolveDcpConfig } from '../dcp.js';

test('the defaults match the host compaction threshold', () => {
  const resolved = resolveDcpConfig({});
  assert.equal(resolved.thresholdRatio, DCP_DEFAULTS.thresholdRatio);
  assert.equal(resolved.thresholdRatio, 0.8);
  assert.equal(resolved.dedup, true);
  assert.deepEqual([...resolved.protectedTools], ['write', 'edit', 'apply_patch']);
});

test('an unknown key fails loudly', () => {
  assert.throws(() => resolveDcpConfig({ threshold: 0.5 }), /unknown key/);
});

test('the values are validated by their own rule', () => {
  assert.throws(() => resolveDcpConfig({ thresholdRatio: 2 }), /thresholdRatio/);
  assert.throws(() => resolveDcpConfig({ dedup: 'yes' }), /dedup/);
  assert.throws(() => resolveDcpConfig({ maxItems: -1 }), /maxItems/);
  assert.throws(() => resolveDcpConfig({ language: 'fr' }), /language/);
  assert.throws(() => resolveDcpConfig({ customPrompts: { keep: 42 } }), /customPrompts\.keep/);
});

test('only the host compaction knob is forwarded to compaction-basic', () => {
  const resolved = resolveDcpConfig({ thresholdRatio: 0.7, dedup: false });
  assert.deepEqual(compactionBasicConfig(resolved), { thresholdRatio: 0.7 });
});

test('the dcp backend gets the strategy knobs', () => {
  const resolved = resolveDcpConfig({ maxItems: 5, notice: true });
  const config = dshDcpConfig(resolved);
  assert.equal(config.maxItems, 5);
  assert.equal(config.notice, true);
  assert.equal(config.thresholdRatio, 0.8);
});

test('the patch rows name the backend the profile installs', () => {
  const resolved = resolveDcpConfig({ thresholdRatio: 0.75 });
  assert.deepEqual(patchRows(resolved), [{
    id: 'compaction-basic',
    name: '@deepseek-ai/dsh-compaction-basic',
    config: { thresholdRatio: 0.75 },
  }]);
  assert.equal(patchRows(resolved, { backend: 'dsh-dcp' })[0].name, '@aiwayds/dsh-dcp');
  assert.throws(() => patchRows(resolved, { backend: 'nope' }), /unknown backend/);
});

test('custom prompts become guidance, and no prompts mean no guidance', () => {
  assert.equal(dcpGuidanceText(resolveDcpConfig({})), '');
  const text = dcpGuidanceText(resolveDcpConfig({ customPrompts: { expiry: 'Drop stale tool output first.' } }));
  assert.match(text, /expiry: Drop stale tool output first\./);
  assert.match(text, /deterministic/);
});
