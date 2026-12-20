import test from 'node:test';
import assert from 'node:assert/strict';
import { draftFor, setValue, draftState, hasDrafts, filterBlocks, planMatches } from '../../src/FactorioModStudio.Server/wwwroot/blocks-logic.js';

const item = { key: '12:chest.max_health:value', value: '300' };
const block = { version: 'v1', properties: [item] };

test('property drafts and colour stay with their own Lua file', () => {
  const drafts = new Map();
  const a = draftFor(drafts, 'a.lua');
  const b = draftFor(drafts, 'b.lua');
  setValue(a, block, item, '320');
  assert.equal(draftFor(drafts, 'a.lua').values.get(item.key), '320');
  assert.equal(b.values.size, 0);
  assert.ok(hasDrafts(drafts));
  setValue(a, block, item, '300');
  assert.equal(hasDrafts(drafts), false);
  b.colour = '#00ff00';
  assert.ok(hasDrafts(drafts));
});

test('a later read cannot silently rebase a draft onto changed or moved Lua', () => {
  const draft = draftFor(new Map(), 'block.lua');
  setValue(draft, block, item, '340');
  assert.equal(draftState(draft, block), 'ready');
  const changed = { ...block, version: 'v2' };
  setValue(draft, changed, item, '341');
  assert.equal(draftState(draft, changed), 'conflict');
  assert.equal(draftState(draft, { ...changed, properties: [] }), 'missing');
  assert.equal(draft.values.get(item.key), '341');
  setValue(draft, changed, item, '300');
  assert.equal(draftState(draft, changed), 'ready');
});

test('a rename preview is valid only for the exact ID, file and migration flag', () => {
  const rename = { value: 'new', migration: true, checked: { name: 'new', file: 'a.lua', migration: true }, plan: {} };
  assert.ok(planMatches(rename, 'a.lua'));
  assert.ok(!planMatches(rename, 'b.lua'));
  assert.ok(!planMatches({ ...rename, value: 'other' }, 'a.lua'));
  assert.ok(!planMatches({ ...rename, migration: false }, 'a.lua'));
  assert.ok(!planMatches({ ...rename, plan: null }, 'a.lua'));
});

test('filter searches the visible block and source path without changing selection', () => {
  const blocks = [{ file: 'prototypes/box.lua', title: 'Сундук', copyOf: 'iron-chest' }];
  for (const q of [' СУН ', 'IRON-CHEST', 'box.lua', 'container']) {
    assert.equal(filterBlocks(blocks, q, () => 'container').length, 1);
  }
  assert.equal(filterBlocks(blocks, 'absent', () => null).length, 0);
});
