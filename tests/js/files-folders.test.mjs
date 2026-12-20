import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTree, flatten, occupiedPaths, expandParents, copyName } from '../../src/FactorioModStudio.Server/wwwroot/files-logic.js';

test('occupied paths include empty folders and parent folders without a separate directory list', () => {
  const files = [{ path: 'a/b/test.lua' }];
  const taken = occupiedPaths(files, ['empty', 'a/b/test-copy.lua']);
  assert.deepEqual([...taken].sort(), ['a', 'a/b', 'a/b/test-copy.lua', 'a/b/test.lua', 'empty']);
  assert.equal(copyName('a/b/test.lua', taken), 'test-copy-2.lua');
  assert.equal(occupiedPaths(files).has('a/b'), true);
});

test('revealing a write expands all parents without changing unrelated folders', () => {
  const expanded = new Set(['other']);
  const tree = buildTree([{ path: 'graphics/icons/x.png' }], ['graphics', 'graphics/icons', 'empty']);
  expandParents(expanded, 'graphics/icons/x.png');
  assert.deepEqual([...expanded].sort(), ['graphics', 'graphics/icons', 'other']);
  assert.deepEqual(flatten(tree, { expanded }).map(r => r.node.path), ['empty', 'graphics', 'graphics/icons', 'graphics/icons/x.png']);
  assert.deepEqual(flatten(tree, { name: 'x.png' }).map(r => r.node.path), ['graphics', 'graphics/icons', 'graphics/icons/x.png']);
});
