import test from 'node:test';
import assert from 'node:assert/strict';
import { draftKey, entryDiff } from '../../src/FactorioModStudio.Server/wwwroot/release-logic.js';

test('new versions share notes without overwriting existing sections', () => {
  assert.equal(draftKey({version: '1.0.1'}), draftKey({version: '2.0.0', existingBody: null}));
  assert.notEqual(draftKey({version: '1.0.1'}), draftKey({version: '1.0.0', existingBody: ''}));
  assert.notEqual(draftKey({version: '1.0.1', existingBody: 'a'}), draftKey({version: '1.0.0', existingBody: 'b'}));
});

test('preview distinguishes new sections from changed lines and keeps surrounding context', () => {
  assert.deepEqual(entryDiff(null, 'Version: 1.0.0\r\n  Changes:').map(r => r.sign), ['+', '+']);
  assert.deepEqual(entryDiff('a\r\nb\r\nc', 'a\nB\nc'), [
    {sign:'', text:'a'}, {sign:'-', text:'b'}, {sign:'+', text:'B'}, {sign:'', text:'c'},
  ]);
  assert.deepEqual(entryDiff('a\nb', 'a\nb').map(r => r.sign), ['', '']);
  assert.deepEqual(entryDiff('a\nb\nc', 'a\nc').map(r => r.sign), ['', '-', '']);
});
