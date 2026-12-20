import test from 'node:test';
import assert from 'node:assert/strict';
import { matchResources, iconUsers, orderedUsers, resetResources, soundLength, createPlayback } from '../../src/FactorioModStudio.Server/wwwroot/resources-logic.js';

const files = [{ path: 'a/gear.png', unused: false }, { path: 'b/gear.png', unused: true }];
const refs = Array.from({ length: 5 }, (_, i) => ({ icon: files[0].path, type: 'item', name: 'part-' + i, line: i + 2 }));
refs[4].displayName = 'Медная деталь';
const index = iconUsers(refs);

test('resource search uses full paths and all direct icon users', () => {
  assert.deepEqual(matchResources(files, index, ' B/Gear ', false), [files[1]]);
  assert.deepEqual(matchResources(files, index, 'МЕДНАЯ', false), [files[0]]);
  assert.deepEqual(matchResources(files, index, 'part-4', false), [files[0]]);
  assert.equal(orderedUsers(index.get('a/gear.png'), 'деталь')[0].line, 6);
  assert.equal(index.get('a/gear.png')[4].line, 6);
  assert.deepEqual(matchResources(files, index, 'gear', true), [files[1]]);
});

test('project switch resets queries, folders and limits but keeps layout and preview size', () => {
  const state = { resSize: 'l', resKind: 'sound', resUnusedOnly: true, resFolders: true, resFilter: 'old',
    resExpanded: new Set(['graphics:a']), resAllRows: new Set(['graphics:a']) };
  resetResources(state);
  assert.equal(state.resFilter, '');
  assert.equal(state.resUnusedOnly, false);
  assert.equal(state.resExpanded.size + state.resAllRows.size, 0);
  assert.equal(state.resSize, 'l');
  assert.equal(state.resFolders, true);
  assert.ok(!state.resKind);
});

test('short sounds retain nonzero duration and long sounds round across minute boundaries', () => {
  assert.equal(soundLength(0.18), 0.18);
  assert.equal(soundLength(0.0004), 0.001);
  assert.equal(soundLength(59.99), '1:00');
  assert.equal(soundLength(71.3), '1:11');
  assert.equal(soundLength(Infinity), null);
  assert.equal(soundLength(NaN), null);
});

function fakePlayer() {
  const audio = new EventTarget();
  audio.play = async () => { audio.dispatchEvent(new Event('playing')); };
  audio.pause = () => { audio.paused = true; };
  return audio;
}

test('failed decoding clears pause and late events cannot interrupt the next sound', async () => {
  const players = [];
  const playback = createPlayback(() => { const player = fakePlayer(); players.push(player); return player; });
  await playback.toggle('a');
  assert.equal(playback.active(), 'a');
  await playback.toggle('b');
  assert.ok(players[0].paused);
  players[0].dispatchEvent(new Event('error'));
  assert.equal(playback.active(), 'b');
  players[1].dispatchEvent(new Event('error'));
  assert.equal(playback.active(), null);
  assert.equal(playback.failed(), 'b');
});

test('a rejected play, pause, resume, ended and stop leave the correct playback state', async () => {
  const player = fakePlayer();
  const playback = createPlayback(() => player);
  await playback.toggle('ok');
  await playback.toggle('ok');
  assert.equal(playback.active(), null);
  await playback.toggle('ok');
  assert.equal(playback.active(), 'ok');
  player.dispatchEvent(new Event('ended'));
  assert.equal(playback.active(), null);
  player.play = () => Promise.reject(new Error('unsupported'));
  await playback.toggle('broken');
  assert.equal(playback.failed(), 'broken');
  assert.equal(playback.active(), null);
  playback.stop();
  assert.equal(playback.failed(), null);
});

test('only confirmed playback shows pause, and a late start after navigation stays stopped', async () => {
  const player = fakePlayer();
  let resolve;
  player.play = () => new Promise(done => { resolve = done; });
  const playback = createPlayback(() => player);
  const pending = playback.toggle('slow');
  assert.equal(playback.active(), null);
  assert.equal(playback.loaded(), 'slow');
  playback.stop();
  resolve();
  await pending;
  assert.equal(playback.active(), null);
  assert.equal(playback.loaded(), null);
});
