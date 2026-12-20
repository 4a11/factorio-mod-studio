import test from 'node:test';
import assert from 'node:assert/strict';
import { focusPrototypes, focusResources, groupChecks } from '../../src/FactorioModStudio.Server/wwwroot/overview-logic.js';
import { buildTree, flatten, fileMatches } from '../../src/FactorioModStudio.Server/wwwroot/files-logic.js';

test('Prototypes clears a previous shortcut and hidden filters without changing the layout', () => {
  const state = { protoCollapsed: new Set(['items']), protoView: 'name', protoFilter: 'old', protoMissingOnly: true };
  focusPrototypes(state, { mode: 'touched', type: 'item' });
  assert.equal(state.protoMode, 'touched');
  assert.equal(state.protoType, 'item');
  assert.equal(state.protoMissingOnly, false);
  focusPrototypes(state, { family: 'recipes' });
  assert.equal(state.protoFamily, 'recipes');
  assert.equal(state.protoType, '');
  focusPrototypes(state);
  assert.equal(state.protoMode, 'defined');
  assert.equal(state.protoFamily, '');
  assert.equal(state.protoFilter, '');
  assert.equal(state.protoCollapsed.size, 0);
  assert.equal(state.protoView, 'name');
});

test('resource shortcuts show the whole category and preserve preview size', () => {
  const state = { resFilter: 'missing', resKind: 'sound', resUnusedOnly: true, resSize: 's' };
  focusResources(state, 'graphics');
  assert.deepEqual(state, { resFilter: '', resKind: 'graphics', resUnusedOnly: false, resSize: 's' });
});

test('Lua shortcut matches the inspector category in tree and grouped views', () => {
  const files = [{ path: 'a/b.LUA', category: 'script' }, { path: 'a/b.lua.bak', category: 'other' }, { path: 'control.lua', category: 'script' }];
  const filter = { category: 'script' };
  const expected = ['a/b.LUA', 'control.lua'];
  assert.deepEqual(files.filter((file) => fileMatches(file, filter)).map((file) => file.path), expected);
  const rows = flatten(buildTree(files), filter);
  assert.deepEqual(rows.filter(({ node }) => node.kind === 'file').map(({ node }) => node.path), expected);
  assert.equal(fileMatches(files[1], { name: '.lua' }), true);
});

test('readiness puts failures first, keeps all checks and leaves the API order intact', () => {
  const checks = ['ok', 'warn', 'info', 'fail', 'warn', 'fail', 'ok'].map((status, id) => ({ status, id }));
  const { passed, pending } = groupChecks(checks);
  assert.deepEqual(passed.map(c => c.id), [0, 6]);
  assert.deepEqual(pending.map(c => c.id), [3, 5, 1, 4, 2]);
  assert.deepEqual(checks.map(c => c.id), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(groupChecks(passed).pending, []);
  assert.deepEqual(groupChecks(pending).passed, []);
});
