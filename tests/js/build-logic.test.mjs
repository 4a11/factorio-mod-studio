import test from 'node:test';
import assert from 'node:assert/strict';
import { displayState, replacedArchive, smokeInputs, gameActions, launchModState, archiveStatus, archiveLocks } from '../../src/FactorioModStudio.Server/wwwroot/build-logic.js';

test('ZIP controls explain why each action is locked and keep passed builds publishable without a local game', () => {
  const zip = { exists: true, integrity: 'ok' };
  const locks = (options = {}, record = zip) => archiveLocks(archiveStatus(record), { gameReason: null, ...options });
  assert.deepEqual(locks({ gameReason: 'zip.needsGame' }), { test: 'zip.needsGame', publish: 'zip.publishAfterTest' });
  assert.deepEqual(locks(), { test: null, publish: 'zip.publishAfterTest' });
  assert.deepEqual(locks({ publishable: true }), { test: null, publish: null });
  assert.deepEqual(locks({ publishable: true, gameReason: 'zip.needsGame' }), { test: 'zip.needsGame', publish: null });
  assert.equal(locks({ recovery: true, publishable: true }).publish, 'recovery.title');
  for (const [options, change, reason] of [
    [{ busy: true }, {}, 'build.busy'], [{ checking: true }, {}, 'content.loading'],
    [{}, { integrity: 'missing' }, 'zip.missing'], [{}, { integrity: 'invalid' }, 'zip.invalid'],
    [{}, { blocked: true }, 'zip.blocked'],
  ]) assert.deepEqual(locks(options, { ...zip, ...change }), { test: reason, publish: reason });
});

test('ZIP verdict belongs to the archive, never the updated sources or replacement bytes', () => {
  const pass = { exists: true, integrity: 'ok', state: 'succeeded', changed: true };
  assert.deepEqual(archiveStatus(pass), { key: 'zip.passed', warning: 'zip.changed', disabled: false });
  assert.equal(archiveStatus(pass, true).key, 'build.state.running');
  for (const integrity of ['missing', 'invalid'])
    assert.deepEqual(archiveStatus({ ...pass, integrity }), { key: 'zip.' + integrity, disabled: true });
  assert.equal(archiveStatus({ ...pass, blocked: true }).disabled, true);
  assert.equal(archiveStatus({ ...pass, state: null }).key, 'zip.untested');
  assert.equal(archiveStatus({ ...pass, state: 'cancelled' }).key, 'build.state.cancelled');
  assert.equal(archiveStatus({ ...pass, changed: null }).warning, 'zip.unknown');
});

test('only explicit extra mods can be toggled, automatic dependencies disappear when no longer needed', () => {
  assert.deepEqual(launchModState(true, false, false), { locked: true, checked: true, marker: 'launch.profile' });
  assert.deepEqual(launchModState(false, true, false), { locked: true, checked: true, marker: 'ui.theme.auto' });
  assert.deepEqual(launchModState(false, false, true), { locked: false, checked: true, marker: '' });
  assert.deepEqual(launchModState(false, false, false), { locked: false, checked: false, marker: '' });
});

const pack = { id: 'one', kind: 'pack', state: 'succeeded', result: { archive: 'gear_1.0.0.zip' } };

test('packing with validation errors preserves the API success but shows a warning', () => {
  const forced = { ...pack, result: { ...pack.result, issues: [{ severity: 'error' }] } };
  assert.equal(displayState(forced), 'withErrors');
  assert.equal(forced.state, 'succeeded');
  assert.equal(displayState({ ...forced, state: 'failed' }), 'failed');
  assert.equal(displayState({ ...pack, result: { issues: [{ severity: 'warning' }] } }), 'succeeded');
});

test('zero exit code does not hide game errors or change a cancellation', () => {
  const run = { kind: 'run', state: 'succeeded', result: { exitCode: 0, errorCount: 1 } };
  assert.equal(displayState(run), 'withErrors');
  assert.equal(displayState({ ...run, state: 'cancelled' }), 'cancelled');
});

test('only a newer successful pack of the same archive replaces the download', () => {
  const latest = { ...pack, id: 'two' };
  assert.equal(replacedArchive(pack, [latest, pack]), true);
  assert.equal(replacedArchive(latest, [latest, pack]), false);
  assert.equal(replacedArchive(pack, [{ ...latest, state: 'failed' }, pack]), false);
  assert.equal(replacedArchive(pack, [{ ...latest, result: { archive: 'gear_1.1.0.zip' } }, pack]), false);
});

test('smoke test accepts the full server range including the minimum signed seed', () => {
  assert.deepEqual(smokeInputs('1', '-2147483648').body, { kind: 'smoke', ticks: 1, seed: -2147483648 });
  assert.equal(smokeInputs('216000', '2147483647').body.seed, 2147483647);
  for (const ticks of ['0', '216001', '', '1.2']) assert.equal(smokeInputs(ticks, '1').error, 'build.error.ticks');
  for (const seed of ['2147483648', '-2147483649', '', '0.5']) assert.equal(smokeInputs('1', seed).error, 'build.error.seed');
});

test('a headless installation can smoke but cannot start either interactive mode', () => {
  const env = { found: true, resolution: { chosenId: 'server', modVersion: '2.0' } };
  const choices = [{ id: 'server', headless: true }, { id: 'game', headless: false }];
  const options = gameActions(env, choices);
  assert.equal(options.smoke, true);
  assert.equal(options.run, false);
  assert.equal(options.try, false);
  assert.equal(gameActions(null, choices).smoke, false);
});

test('quick try is unavailable for 1.1 mods even if the chosen game is newer', () => {
  const env = { found: true };
  assert.equal(gameActions(env, [], '1.1').run, true);
  assert.equal(gameActions(env, [], '1.1').try, false);
  assert.equal(gameActions(env, [], '2.1').try, true);
});
