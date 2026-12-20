import test from 'node:test';
import assert from 'node:assert/strict';
import { groupByName, groupByFamily, indexRecipes, matchesPrototype, prototypeStats, typeCounts }
  from '../../src/FactorioModStudio.Server/wwwroot/prototypes-logic.js';

const item = { type: 'item', name: 'copper-box', displayName: 'Медный сундук', file: 'items.lua', line: 12, details: { stackSize: 50 } };
const chest = { type: 'container', name: 'copper-box', file: 'entities.lua', line: 1, details: { inventorySize: 48, maxHealth: 350 } };
const recipe = { type: 'recipe', name: 'copper-box', file: 'recipe.lua', line: 2 };
const parsed = { ...recipe, ingredients: [{ name: 'copper-plate' }], results: [{ name: 'copper-box' }] };

test('one card keeps all source targets, with the item as its primary action', () => {
  const list = [recipe, chest, item];
  const cards = groupByName(list);
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0].items, [item, recipe, chest]);
  assert.deepEqual(prototypeStats(cards[0]), [['stackSize', 50], ['inventorySize', 48], ['maxHealth', 350]]);
  assert.deepEqual(groupByFamily(list).map(f => f.id), ['items', 'recipes', 'entities']);
  assert.deepEqual(typeCounts(list), [['item', 1], ['recipe', 1], ['container', 1]]);
});

test('same name recipes in different files or on different lines retain their own ingredients', () => {
  const other = { ...parsed, file: 'other.lua', ingredients: [{ name: 'stone' }] };
  const later = { ...parsed, line: 4, ingredients: [{ name: 'wood' }] };
  const find = indexRecipes([parsed, other, later]);
  assert.equal(find(recipe), parsed);
  assert.equal(find(other), other);
  assert.equal(find(later), later);
  assert.equal(find(item), undefined);
  assert.equal(find({ ...recipe, line: 3 }), undefined);
  assert.equal(matchesPrototype(recipe, 'stone', find(recipe)), false);
  assert.equal(matchesPrototype(recipe, 'plate', find(recipe)), true);
  assert.equal(matchesPrototype(recipe, 'copper-box', find(recipe)), true);
});

test('search accepts localised names, type, file, copy source and outputs', () => {
  assert.ok(matchesPrototype(item, 'медный'));
  assert.ok(matchesPrototype(chest, 'container'));
  assert.ok(matchesPrototype(item, 'items.lua'));
  assert.ok(matchesPrototype({ ...item, copyOf: 'iron-box' }, 'iron'));
  assert.ok(matchesPrototype(recipe, 'extra', { ingredients: [], results: [{ name: 'extra' }] }));
  assert.equal(matchesPrototype(chest, 'wood'), false);
});

test('unknown or conflicting stats are not shown as a single known value', () => {
  assert.deepEqual(prototypeStats({ items: [item, { details: { stackSize: 10 } }] }), []);
  assert.deepEqual(prototypeStats({ items: [{}, { details: { stackSize: null } }] }), []);
});
