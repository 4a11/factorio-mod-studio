import test from 'node:test';
import assert from 'node:assert/strict';
import { idOf, draftRow, checkSaved, metrics, tableChanged } from '../../src/FactorioModStudio.Server/wwwroot/locale-logic.js';

const row = { section: 'item', key: 'gear', source: 'Gear', target: null, status: 'untranslated', marked: true };
const recipe = { ...row, section: 'recipe', marked: false, target: 'Gear', status: 'translated', identical: true };
const extra = { ...recipe, section: 'old', status: 'extra', identical: false };
const id = idOf(row.section, row.key);
const stats = (edits, query = '') => metrics([row, recipe, extra], edits, false, query, r => r === recipe);

test('typing changes language and section totals without mutating the saved row', () => {
  const edits = new Map([[id, 'Шестерня']]);
  const { summary, sections, counts } = stats(edits);
  assert.deepEqual(summary, { total: 2, translated: 2, identical: 1, untranslated: 0 });
  assert.equal(sections.get('item').done, 1);
  assert.equal(counts.extra, 1);
  assert.equal(draftRow(row, edits, false).marked, false);
  assert.equal(stats(new Map()).counts.untranslated, 1);
  assert.equal(row.marked, true);
});

test('same key in another section is independent and whitespace remains untranslated', () => {
  const edits = new Map([[id, 'Gear'], [idOf('recipe', 'gear'), '  ']]);
  assert.equal(draftRow(row, edits, false).identical, true);
  assert.equal(draftRow(recipe, edits, false).identical, false);
  assert.equal(stats(edits).sections.get('recipe').done, 0);
  assert.equal(stats(edits).counts.untranslated, 1);
});

test('search counts matching draft values without shrinking overall progress', () => {
  const { counts, summary } = stats(new Map([[id, 'Шестерня']]), 'шест');
  assert.deepEqual(counts, { all: 1, untranslated: 0, identical: 0, extra: 0, problems: 0 });
  assert.equal(summary.total, 2);
  assert.equal(stats(new Map(), 'recipe').counts.problems, 1);
});

test('original and extra rows retain their status while being edited', () => {
  assert.equal(draftRow({ ...recipe, section: 'item' }, new Map([[id, '']]), true).status, 'translated');
  assert.equal(draftRow(extra, new Map([[idOf('old', 'gear'), '']]), false).status, 'extra');
});

test('read-back must match the new revision, unmarked value and section', () => {
  const changes = [{ ...row, value: 'Gear' }];
  const table = { revision: 'new', rows: [recipe, { ...row, target: 'Gear', marked: false }] };
  assert.equal(checkSaved(table, 'new', changes).verified, true);
  assert.equal(checkSaved(table, 'old', changes).verified, false);
  for (const rows of [[recipe], [{ ...row, target: 'Gear' }], [{ ...row, marked: false, target: 'Other' }]])
    assert.equal(checkSaved({ ...table, rows }, 'new', changes).verified, false);
});

test('removing the first of two definitions reports the surviving duplicate', () => {
  const changes = [{ ...extra, value: null }];
  const verify = rows => checkSaved({ revision: 'new', rows }, 'new', changes);
  assert.deepEqual(verify([recipe]).remaining, []);
  assert.deepEqual(verify([recipe, extra]).remaining, [extra]);
  assert.equal(verify([{ ...extra, status: 'translated' }]).verified, false);
});

test('a change to the original matters even with the same target revision', () => {
  const table = { revision: 'same', sourceLanguage: 'en', rows: [row] };
  assert.equal(tableChanged(table, { ...table }), false);
  assert.equal(tableChanged(table, { ...table, rows: [{ ...row, source: 'New gear' }] }), true);
  assert.equal(tableChanged(table, null), true);
  assert.equal(tableChanged(null, null), false);
});
