import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../src/FactorioModStudio.Server/wwwroot/editor-tabs.js', import.meta.url), 'utf8');
const handlers = source.slice(source.indexOf('  async function save('), source.indexOf('  // ------------------------------------------------------------ events'));
function setup({ api = async () => ({ etag: 'saved' }), fetch = async () => diskResponse() } = {}) {
  const tab = { kind: 'text', modId: 'demo', path: 'data.lua', original: 'before', area: { value: 'mine', setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; } }, etag: 'opened' };
  const requests = [];
  const context = vm.createContext({
    active: tab, isEditable: () => true, confirm: () => true, t: key => key, isDirty: t => t.area.value !== t.original, fileUrl: path => path, fetch,
    api(url, options) { requests.push(options); return api(url, options); },
    setStatus() {}, setBanner(t, key) { t.banner = key; },
    updateEditorState() {}, updateTabEl() {}, onSaved() {}, getModId: () => 'demo',
    afterTextChange() {},
  });
  vm.runInContext(handlers, context);
  return { tab, requests, save: () => context.save(), overwrite: () => context.overwriteWithMine(tab), revert: () => context.revert(), reload: force => context.reloadFromDisk(tab, force) };
}

function diskResponse(text = async () => 'external') {
  return { ok: true, status: 200, headers: { get: () => 'external-tag' }, text };
}

test('repeated Save cannot overwrite a conflict, but explicit overwrite uses the latest disk ETag', async () => {
  const h = setup({ api: async (_, { headers }) => {
    if (headers['If-Match'] !== 'external-tag') throw Object.assign(new Error('conflict'), { status: 409, body: { etag: 'external-tag' } });
    return { etag: 'saved' };
  } });
  await h.save();
  await h.save();
  assert.equal(h.requests.length, 1);
  assert.equal(h.tab.etag, 'opened');
  assert.equal(h.tab.area.value, 'mine');
  assert.equal(h.tab.banner, 'editor.conflict');
  await h.overwrite();
  assert.equal(h.requests[1].headers['If-Match'], 'external-tag');
  assert.equal(h.tab.original, 'mine');
  assert.equal(h.tab.conflict, false);
});

test('saving an earlier buffer keeps subsequent edits dirty and avoids overlapping writes', async () => {
  let complete;
  const h = setup({ api: () => new Promise(resolve => { complete = resolve; }) });
  const pending = h.save();
  h.tab.area.value = 'new typing';
  await h.save();
  complete({ etag: 'saved' });
  await pending;
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].body, 'mine');
  assert.equal(h.tab.original, 'mine');
  assert.equal(h.tab.area.value, 'new typing');
});

test('a background reload cannot replace typing that starts while its response body is pending', async () => {
  let finishRead;
  let startRead;
  const started = new Promise(resolve => { startRead = resolve; });
  const h = setup({ fetch: async () => diskResponse(() => new Promise(resolve => { finishRead = resolve; startRead(); })) });
  h.tab.area.value = 'before';
  const pending = h.reload();
  await started;
  h.tab.area.value = 'typed while loading';
  finishRead('external');
  await pending;
  assert.equal(h.tab.original, 'before');
  assert.equal(h.tab.area.value, 'typed while loading');
  assert.equal(h.tab.conflict, true);
});

test('reverting a conflict reads the disk version instead of marking a stale buffer saved', async () => {
  const h = setup();
  await h.reload();
  await h.revert();
  assert.equal(h.tab.area.value, 'external');
  assert.equal(h.tab.original, 'external');
  assert.equal(h.tab.etag, 'external-tag');
});

test('older disk responses cannot roll back a newer reload or lose selection', async () => {
  let finish;
  let call = 0;
  const h = setup({ fetch: () => ++call === 1 ? new Promise(resolve => { finish = resolve; }) : diskResponse() });
  Object.assign(h.tab.area, { value: 'before', selectionStart: 2, selectionEnd: 4 });
  const slow = h.reload();
  await h.reload();
  finish({ ...diskResponse(async () => 'old'), headers: { get: () => 'older' } });
  await slow;
  assert.equal(h.tab.area.value, 'external');
  assert.equal(h.tab.area.selectionStart, 2);
  assert.equal(h.tab.area.selectionEnd, 4);
});

test('a failed manual reload keeps the draft and reports the failure', async () => {
  const h = setup({ fetch: async () => ({ status: 500, ok: false }) });
  await h.reload(true);
  assert.equal(h.tab.area.value, 'mine');
  assert.equal(h.tab.banner, 'editor.reloadFailed');
});

test('no saved status without a returned version', async () => {
  const h = setup({ api: async () => ({}) });
  await h.save();
  assert.equal(h.tab.original, 'before');
  assert.equal(h.tab.banner, 'editor.saveFailed');
});

test('restoring a missing file cannot replace an intervening creation', async () => {
  let deleted = true;
  const h = setup({ fetch: async () => deleted ? { status: 404 } : diskResponse() });
  await h.reload();
  assert.equal(h.tab.missing, true);
  deleted = false;
  await h.overwrite();
  assert.equal(h.requests.length, 0);
  assert.equal(h.tab.banner, 'editor.conflict');
  assert.equal(h.tab.area.value, 'mine');
});

test('an overwrite is refused if the disk changed again before confirmation', async () => {
  let tag = 'first';
  const h = setup({ fetch: async () => ({ ...diskResponse(), headers: { get: () => tag } }) });
  await h.reload();
  tag = 'second';
  await h.overwrite();
  assert.equal(h.requests.length, 0);
  assert.equal(h.tab.conflict, true);
});

test('a later read wins even if the earlier response body is still pending', async () => {
  let finish, started;
  const reading = new Promise(resolve => { started = resolve; });
  let calls = 0;
  const h = setup({ fetch: async () => ++calls === 1
    ? diskResponse(() => new Promise(resolve => { finish = resolve; started(); }))
    : diskResponse(async () => 'newest') });
  h.tab.area.value = 'before';
  const early = h.reload();
  await reading;
  await h.reload();
  finish('stale');
  await early;
  assert.equal(h.tab.area.value, 'newest');
});

test('a returning project with the same bytes unlocks the existing draft', async () => {
  const h = setup({ fetch: async () => ({ ...diskResponse(), headers: { get: () => 'opened' } }) });
  Object.assign(h.tab, { conflict: true, unavailable: true });
  await h.save();
  assert.equal(h.requests.length, 0);
  await h.reload();
  assert.equal(h.tab.unavailable, false);
  assert.equal(h.tab.conflict, false);
  assert.equal(h.tab.area.value, 'mine');
  await h.save();
  assert.equal(h.requests[0].headers['If-Match'], 'opened');
});

test('restoring a missing file is create-only and explicitly confirmed', async () => {
  const h = setup({ fetch: async () => ({ status: 404 }) });
  await h.reload();
  await h.save();
  assert.equal(h.requests.length, 0);
  await h.overwrite();
  assert.equal(h.requests[0].headers['If-None-Match'], '*');
  assert.equal(h.tab.missing, false);
});

test('a change event arriving during a save is checked after the write finishes', async () => {
  let complete;
  const h = setup({ api: () => new Promise(resolve => { complete = resolve; }) });
  const pending = h.save();
  await h.reload();
  h.tab.area.value = 'new typing';
  complete({ etag: 'saved' });
  await pending;
  assert.equal(h.tab.original, 'mine');
  assert.equal(h.tab.area.value, 'new typing');
  assert.equal(h.tab.conflict, true);
});
