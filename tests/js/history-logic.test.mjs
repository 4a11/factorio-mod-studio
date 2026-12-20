import test from 'node:test';
import assert from 'node:assert/strict';
import { compareIssues, historyPair, historyState, modRows } from '../../src/FactorioModStudio.Server/wwwroot/history-logic.js';

const issue = { severity: 'error', code: 'FMS030', file: 'data.lua', line: 2, message: 'missing.png' };
const a = { id: 'a', kind: 'smoke', state: 'failed', errors: 2, issues: [issue, issue], mods: [{name:'lib', version:'1.0.0'}] };
const b = { id: 'b', kind: 'smoke', state: 'succeeded', errors: 0, issues: [], mods: [{name:'lib', version:'1.2.0'}, {name:'extra',version:'1.0.0'}] };

test('diagnostics track repeated errors, file moves and changed severities', () => {
  const moved = { ...issue, line: 42 };
  const different = { ...issue, file: 'control.lua' };
  const warn = { ...issue, severity: 'warning' };
  assert.deepEqual(compareIssues(a, { ...b, issues: [moved, different, warn] }),
    { added: [different, warn], removed: [issue], unchanged: [moved] });
  assert.equal(compareIssues(a, b).removed.length, 2);
});

test('missing, partial and cancelled results never count as a fix', () => {
  for (const patch of [{ state: 'cancelled' }, { truncated: true }, { errors: null }, { kind: 'run' }, { id: 'a' }, { preflightOnly: true }])
    assert.equal(compareIssues(a, { ...b, ...patch }), null);
  assert.equal(historyState({ ...b, errors: 1 }), 'withErrors');
  assert.equal(historyState(a), 'failed');
});

test('comparison selects only older tasks of the same kind and has a single-result mode', () => {
  const rows = [b, { ...b, kind: 'run', id: 'c' }, a];
  assert.deepEqual(historyPair(rows, 'b', 'c'), {later:b, earlier:[a], baseline:a});
  assert.equal(historyPair(rows, 'a', 'b').baseline, undefined);
  assert.equal(historyPair(rows, 'stale').baseline, a);
});

test('dependency versions and additions compare independently of ordering or an unavailable profile', () => {
  assert.deepEqual(modRows(a, b), [
    {name:'extra', from:undefined, to:'1.0.0', changed:true},
    {name:'lib', from:'1.0.0', to:'1.2.0', changed:true},
  ]);
  assert.equal(modRows({...a, mods:null}, b).some(r => r.changed), false);
});
