import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolvePresets } from '../resolve.js';

test('linear extends chain accumulates agents', () => {
  const resolved = resolvePresets({
    presets: {
      base: { agents: { oracle: { model: 'a/b' } } },
      middle: { extends: 'base', agents: { fixer: { model: 'c/d' } } },
      top: { extends: 'middle', agents: { designer: { model: 'e/f' } } },
    },
  });
  assert.deepEqual(Object.keys(resolved.top.agents).sort(), ['designer', 'fixer', 'oracle']);
  assert.equal(resolved.top.agents.oracle.model, 'a/b');
});

test('diamond extends resolves without duplicating work', () => {
  const resolved = resolvePresets({
    presets: {
      D: { agents: { oracle: { model: 'd/d', temperature: 0.1 } } },
      B: { extends: 'D', agents: { fixer: { model: 'b/b' } } },
      C: { extends: 'D', agents: { designer: { model: 'c/c' } } },
      A: { extends: ['B', 'C'], agents: { explorer: { model: 'a/a' } } },
    },
  });
  assert.deepEqual(Object.keys(resolved.A.agents).sort(), ['designer', 'explorer', 'fixer', 'oracle']);
  assert.equal(resolved.A.agents.oracle.temperature, 0.1);
});

test('multiple parents merge left to right, later parent wins', () => {
  const resolved = resolvePresets({
    presets: {
      left: { agents: { oracle: { model: 'left/left' } } },
      right: { agents: { oracle: { model: 'right/right', variant: 'high' } } },
      child: { extends: ['left', 'right'], agents: {} },
    },
  });
  assert.equal(resolved.child.agents.oracle.model, 'right/right');
  assert.equal(resolved.child.agents.oracle.variant, 'high');
});

test('self-cycle throws PRESET_CYCLE', () => {
  assert.throws(
    () => resolvePresets({ presets: { a: { extends: 'a', agents: {} } } }),
    (error) => error.code === 'PRESET_CYCLE' && /a -> a/.test(error.message),
  );
});

test('indirect cycle throws PRESET_CYCLE with the chain', () => {
  assert.throws(
    () => resolvePresets({
      presets: { a: { extends: 'b', agents: {} }, b: { extends: 'c', agents: {} }, c: { extends: 'a', agents: {} } },
    }),
    (error) => error.code === 'PRESET_CYCLE' && /a -> b -> c -> a/.test(error.message),
  );
});

test('missing parent throws PRESET_MISSING_PARENT', () => {
  assert.throws(
    () => resolvePresets({ presets: { a: { extends: 'ghost', agents: {} } } }),
    (error) => error.code === 'PRESET_MISSING_PARENT' && /ghost/.test(error.message),
  );
});

test('legacy preset shape (bare agent map) is accepted', () => {
  const resolved = resolvePresets({ presets: { legacy: { oracle: { model: 'x/y' } } } });
  assert.equal(resolved.legacy.agents.oracle.model, 'x/y');
});
