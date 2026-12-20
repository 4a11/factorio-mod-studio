import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestModName, nameProblem, firstModFile, createPortalCheck, alternativeIds } from '../../src/FactorioModStudio.Server/wwwroot/new-mod-logic.js';

test('a readable title suggests a portable mod folder', () => {
  for (const [title, expected] of [
    ['  Copper Workshop  ', 'copper-workshop'],
    ['Медный завод', 'mednyy-zavod'],
    ['Їжак і ґудзик', 'yizhak-i-gudzik'],
    ['Łódź / Énergie', 'lodz-energie'],
    ['iron_ore--2.0', 'iron_ore-2-0'],
    ['Щ'.repeat(100), 'shch'.repeat(12) + 's'],
  ]) {
    assert.equal(suggestModName(title), expected);
    assert.equal(nameProblem(expected), '');
  }
});

test('empty suggestions, unsafe paths and reserved names require a manual correction', () => {
  assert.equal(nameProblem(suggestModName('铜加工厂')), 'dialog.error.enter');
  assert.equal(nameProblem(suggestModName('CON')), 'dialog.error.reserved');
  assert.equal(nameProblem('Lpt9'), 'dialog.error.reserved');
  assert.equal(nameProblem('a'.repeat(101)), 'dialog.error.length');
  for (const id of ['../test', 'hello world', 'имя', 'v.2']) assert.equal(nameProblem(id), 'dialog.error.chars');
  assert.equal(nameProblem('My_Mod-2'), '');
});

test('manual IDs must fit the portal range and long automatic suggestions stay within it', () => {
  for (const n of [3, 50]) assert.equal(nameProblem('m'.repeat(n)), 'dialog.error.length');
  for (const n of [4, 49]) assert.equal(nameProblem('m'.repeat(n)), '');
  assert.equal(suggestModName('a'.repeat(48) + ' b'), 'a'.repeat(48));
});

test('the first editor tab matches the template and only opens files in the new project', () => {
  const files = ['data.lua', 'control.lua'].map(path => ({ path }));
  assert.equal(firstModFile(files, 'runtime-script'), 'control.lua');
  for (const template of ['empty', 'item-recipe', 'entity']) assert.equal(firstModFile(files, template), 'data.lua');
  assert.equal(firstModFile([files[0]], 'runtime-script'), 'data.lua');
  assert.equal(firstModFile([], 'empty'), undefined);
});

test('portal lookup waits for a pause and ignores invalid or unchanged IDs', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [], states = [];
  const check = createPortalCheck(async id => { calls.push(id); return { status: 'notFound' }; }, s => states.push(s));
  check('abc');
  check('bad id');
  check('COM1');
  check('a'.repeat(50));
  t.mock.timers.tick(1000);
  assert.deepEqual(states, []);
  check('demo');
  t.mock.timers.tick(599);
  check('demo-2');
  t.mock.timers.tick(599);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  await Promise.resolve();
  check('demo-2');
  t.mock.timers.tick(600);
  assert.deepEqual(calls, ['demo-2']);
  assert.equal(states.at(-1), 'notFound');
});

test('alternative IDs remain distinct and valid at the 49 character boundary', () => {
  for (const id of ['Demo', 'm'.repeat(49), 'a'.repeat(44) + '-plus', '_'.repeat(49)]) {
    const options = alternativeIds(id);
    assert.ok(options.length >= 3);
    assert.equal(new Set(options).size, options.length);
    assert.ok(!options.includes(id));
    for (const option of options) assert.equal(nameProblem(option), '');
  }
});

test('only a taken ID triggers alternatives, skipping workspace mods and replacing occupied choices', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [], states = [];
  const check = createPortalCheck(async id => {
    calls.push(id);
    return { status: ['Demo', 'Demo-plus'].includes(id) ? 'taken' : 'notFound' };
  }, (...args) => states.push(args), id => id === 'Demo-custom');
  check('Demo');
  t.mock.timers.tick(600);
  await new Promise(setImmediate);
  assert.deepEqual(calls, ['Demo', 'Demo-plus', 'Demo-2', 'Demo-extra', 'Demo-3']);
  assert.deepEqual(states.at(-1), ['taken', 'suggestions', ['Demo-2', 'Demo-extra', 'Demo-3']]);
  check('Demo-2');
  assert.deepEqual(states.at(-1), ['checking']);
  t.mock.timers.tick(600);
  await new Promise(setImmediate);
  assert.deepEqual(states.at(-1), ['notFound']);
});

test('alternative checks are bounded and never treat failed requests as available', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const mode of ['none', 'unavailable', 'partial']) {
    const calls = [], states = [];
    const check = createPortalCheck(async id => {
      calls.push(id);
      if (id === 'demo' || mode === 'none') return { status: 'taken' };
      if (id.endsWith('-plus')) throw new Error('offline');
      return { status: mode === 'partial' ? 'notFound' : 'unknown' };
    }, (...args) => states.push(args));
    check('demo');
    t.mock.timers.tick(600);
    await new Promise(setImmediate);
    assert.equal(calls.length, mode === 'none' ? 7 : 4);
    assert.deepEqual(states.at(-1), mode === 'partial'
      ? ['taken', 'suggestions', ['demo-custom', 'demo-2']] : ['taken', mode, []]);
  }
});

test('editing the ID cancels the entire suggestion batch and suppresses late replies', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = [], states = [];
  const check = createPortalCheck((id, signal) => id === 'demo' ? { status: 'taken' }
    : new Promise(resolve => pending.push({ resolve, signal })), (...args) => states.push(args));
  check('demo');
  t.mock.timers.tick(600);
  await new Promise(setImmediate);
  assert.equal(pending.length, 3);
  assert.deepEqual(states.at(-1), ['taken', 'searching']);
  check('another');
  for (const { resolve, signal } of pending) {
    assert.ok(signal.aborted);
    resolve({ status: 'notFound' });
  }
  await new Promise(setImmediate);
  assert.deepEqual(states.at(-1), ['checking']);
});

test('changing or clearing the ID cancels requests and discards late results', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = [], states = [];
  const check = createPortalCheck((id, signal) =>
    new Promise(resolve => pending.push({ signal, resolve })), s => states.push(s));
  check('first');
  t.mock.timers.tick(600);
  check('second');
  assert.ok(pending[0].signal.aborted);
  t.mock.timers.tick(600);
  pending[1].resolve({ status: 'notFound' });
  pending[0].resolve({ status: 'taken' });
  await Promise.resolve();
  assert.equal(states.at(-1), 'notFound');
  check('third');
  t.mock.timers.tick(600);
  check('');
  assert.ok(pending[2].signal.aborted);
  pending[2].resolve({ status: 'taken' });
  await Promise.resolve();
  assert.equal(states.at(-1), '');
});

test('a failed or unrecognised response never claims availability', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const states = [];
  const check = createPortalCheck(async id => {
    if (id === 'offline') throw new Error('offline');
    return { status: 'other' };
  }, s => states.push(s));
  for (const id of ['offline', 'unknown']) {
    check(id);
    t.mock.timers.tick(600);
    await Promise.resolve();
    assert.equal(states.at(-1), 'unknown');
  }
});
