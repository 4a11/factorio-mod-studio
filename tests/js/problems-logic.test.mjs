// Tests for wwwroot/problems-logic.js: counting, filtering, grouping and copying the validator's issues.
import test from 'node:test';
import assert from 'node:assert/strict';

const { problemResults, countBySeverity, issueMatches, sortIssues, filterIssues, groupIssues, issuesAsText } =
  await import('../../src/FactorioModStudio.Server/wwwroot/problems-logic.js');

const issue = (severity, code, message, file, line) => ({ severity, code, message, ...(file ? { file } : {}), ...(line ? { line } : {}) });
const sample = [
  issue('warning', 'FMS044', 'Language "de" is missing 3 keys', 'locale/de/a.cfg'),
  issue('error', 'FMS040', 'Malformed locale line', 'locale/fr/a.cfg', 1),
  issue('info', 'FMS012', 'no changelog.txt'),
  issue('error', 'FMS032', 'require("x") does not match', 'control.lua', 12),
  issue('error', 'FMS040', 'Malformed locale line', 'locale/de/a.cfg', 1),
  issue('warning', 'FMS043', 'missing key', 'control.lua', 3),
];

test('countBySeverity counts each severity and ignores the rest', () => {
  assert.deepEqual(countBySeverity([...sample, { severity: 'odd' }, null]), { error: 3, warning: 2, info: 1 });
  assert.deepEqual(countBySeverity(undefined), { error: 0, warning: 0, info: 0 });
});

test('issueMatches looks at code, message and file:line, every word, any case', () => {
  const i = sample[3];
  assert.ok(issueMatches(i, 'fms032'));
  assert.ok(issueMatches(i, 'CONTROL.lua:12'));
  assert.ok(issueMatches(i, 'require control'));
  assert.ok(!issueMatches(i, 'require locale'));
  assert.ok(issueMatches(i, '   '));
});

test('sortIssues: errors first, then code, file and line', () => {
  assert.deepEqual(sortIssues(sample).map((i) => `${i.code} ${i.file ?? ''}`), [
    'FMS032 control.lua', 'FMS040 locale/de/a.cfg', 'FMS040 locale/fr/a.cfg', 'FMS043 control.lua', 'FMS044 locale/de/a.cfg', 'FMS012 ',
  ]);
});

test('filterIssues drops hidden severities and what the text does not match', () => {
  assert.equal(filterIssues(sample, { hidden: new Set(['error']) }).length, 3);
  assert.deepEqual(filterIssues(sample, { text: 'locale/de' }).map((i) => i.code), ['FMS044', 'FMS040']);
});

test('groupIssues by rule: one group per code, worst first', () => {
  const groups = groupIssues(sample, 'rule');
  assert.deepEqual(groups.map((g) => [g.key, g.severity, g.items.length]), [
    ['FMS032', 'error', 1], ['FMS040', 'error', 2], ['FMS043', 'warning', 1], ['FMS044', 'warning', 1], ['FMS012', 'info', 1],
  ]);
});

test('groupIssues by file: worst file first, issues without a file last, rows by line', () => {
  const groups = groupIssues(sample, 'file');
  assert.deepEqual(groups.map((g) => g.key), ['control.lua', 'locale/de/a.cfg', 'locale/fr/a.cfg', '']);
  assert.deepEqual(groups[0].items.map((i) => i.line), [3, 12]);
  assert.equal(groups[0].severity, 'error');
});

test('groupIssues list: one flat sorted group, none when empty', () => {
  const [all] = groupIssues(sample, 'list');
  assert.equal(all.items.length, sample.length);
  assert.equal(all.items[0].code, 'FMS032');
  assert.deepEqual(groupIssues([], 'list'), []);
});

test('issuesAsText: one line per issue with severity, code and place', () => {
  assert.equal(issuesAsText([sample[3], sample[2]]),
    'error FMS032 control.lua:12 require("x") does not match\ninfo FMS012 no changelog.txt');
});

const similar = [
  issue('error', 'FMS032', 'Missing module', 'control.lua', 3),
  issue('error', 'FMS032', 'Missing module', 'scripts/control.lua', 2),
  issue('warning', 'FMS043', 'Missing key', 'control.lua', 4),
  issue('info', 'FMS047', 'See control.lua and FMS032', 'locale/en/a.cfg', 1),
];

test('only this file compares the whole path, while free text searches all fields', () => {
  const scope = { file: 'control.lua' };
  const exact = problemResults(similar, { scope });
  assert.deepEqual(exact.shown, [similar[0], similar[2]]);
  assert.deepEqual(exact.counts, { error: 1, warning: 1, info: 0 });
  assert.equal(problemResults(similar, { text: 'control.lua' }).shown.length, 4);
  assert.equal(problemResults(similar, { scope: { file: 'Control.lua' } }).shown.length, 0);
});

test('rule scope excludes references in another message and allows a second search', () => {
  const scope = { code: 'FMS032' };
  assert.deepEqual(problemResults(similar, { scope }).shown, similar.slice(0, 2));
  assert.deepEqual(problemResults(similar, { scope, text: 'scripts' }).shown, [similar[1]]);
});

test('severity counts reflect the query and can restore disabled levels', () => {
  const result = problemResults(similar, { text: 'missing', hidden: new Set(['error']) });
  assert.deepEqual(result.counts, { error: 2, warning: 1, info: 0 });
  assert.deepEqual(result.shown, [similar[2]]);
  assert.equal(issuesAsText(result.shown), 'warning FMS043 control.lua:4 Missing key');
});

test('copy uses all matching rows beyond the rendering limit', () => {
  const rows = Array.from({ length: 225 }, (_, i) => issue('error', 'FMS032', 'x', 'control.lua', i + 1));
  assert.equal(issuesAsText(problemResults(rows, {}).shown).split('\n').length, 225);
});
