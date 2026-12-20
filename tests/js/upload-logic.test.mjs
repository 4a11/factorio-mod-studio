import test from 'node:test';
import assert from 'node:assert/strict';
import { canUpload, outcomeKey, uploadRequest, listingDraft, canRetryUpload, recoveryRequest } from '../../src/FactorioModStudio.Server/wwwroot/upload-logic.js';

test('retry requires a verified ZIP, a compatible portal state and the correct mode', () => {
  const draft = { pending: true, create: false, simulated: true };
  const result = { pending: true, canRetry: true, integrity: 'ok', simulated: true, state: 'absent' };
  assert.ok(canRetryUpload(draft, result));
  for (const change of [{ pending: false }, { canRetry: false }, { simulated: false }, { integrity: 'missing' },
    { integrity: 'invalid' }, { state: 'unknown' }, { state: 'noPage' }, { state: 'different' }, { state: 'matched' }])
    assert.equal(canRetryUpload(draft, { ...result, ...change }), false);
  draft.create = true;
  assert.equal(canRetryUpload(draft, result), false);
  assert.ok(canRetryUpload(draft, { ...result, state: 'noPage' }));
});

test('only an explicit live retry carries the key and binds the previous archive', () => {
  const draft = { id: 'previous', simulated: false, create: true, sha256: 'digest' };
  for (const action of ['check', 'discard'])
    assert.deepEqual(recoveryRequest(draft, action, 'offline', 'private'), { id: 'previous', simulated: false, action });
  assert.equal(recoveryRequest(draft, 'retry', 'absent', ' '), null);
  assert.deepEqual(recoveryRequest(draft, 'retry', 'absent', ' k '), { ...draft, action: 'retry', key: 'k' });
  assert.equal(recoveryRequest({ ...draft, simulated: true }, 'retry', 'absent', 'private').key, undefined);
});

test('publication only opens for an intact, passing build', () => {
  const zip = { exists: true, integrity: 'ok', blocked: false, state: 'succeeded' };
  assert.equal(canUpload(zip), true);
  for (const change of [{ exists: false }, { integrity: 'missing' }, { integrity: 'invalid' }, { state: null },
    { state: 'cancelled' }, { state: 'failed' }, { blocked: true }]) assert.equal(canUpload({ ...zip, ...change }), false);
  assert.equal(canUpload({ ...zip, changed: true }), true);
});

test('confirmation binds the reviewed pack, checksum and test and isolates simulator inputs', () => {
  const target = { packId: 'p', smokeId: 's', sha256: 'digest', simulated: false };
  assert.equal(uploadRequest(target, '  ', 'ok'), null);
  assert.deepEqual(uploadRequest(target, ' key ', 'ok'), { ...target, key: 'key' });
  assert.deepEqual(uploadRequest({ ...target, simulated: true }, 'key', 'denied'), { ...target, simulated: true, scenario: 'denied' });
});

test('missing or simulated acknowledgements cannot imply real publication', () => {
  assert.equal(outcomeKey({ outcome: 'confirmed', simulated: true }, true), 'demoSuccess');
  assert.equal(outcomeKey({ outcome: 'confirmed', simulated: true }, false), 'uncertain');
  assert.equal(outcomeKey({ outcome: 'confirmed', simulated: false }, false), 'confirmed');
  assert.equal(outcomeKey({ simulated: false }, false), 'uncertain');
});

test('new page binds the reviewed ID and never sends an API key in demo mode', () => {
  const review = { packId: 'p', smokeId: 's', sha256: 'digest', simulated: true, name: 'copper-workshop' };
  const listing = { category: 'content', description: '## Example' };
  const body = uploadRequest(review, 'private', 'taken', listing);
  assert.equal(body.createMod, review.name);
  assert.equal(body.listing, listing);
  assert.equal(body.key, undefined);
  assert.equal(uploadRequest({ ...review, listed: true }, '', 'ok', listing), null);
  assert.equal(outcomeKey({ outcome: 'taken', simulated: true }, true), 'taken');
});

test('page draft keeps Markdown, custom license IDs and public source URLs', () => {
  const fields = { category: '', license: '', custom: '', sourceUrl: '', description: '    code\n' };
  assert.deepEqual(listingDraft(fields).listing, { category: '', license: '', sourceUrl: '', description: '    code' });
  assert.equal(listingDraft({ ...fields, license: 'custom', custom: '123' }).listing.license, 'custom_123');
  assert.equal(listingDraft({ ...fields, license: 'custom' }).error, 'license');
  for (const sourceUrl of ['file:///tmp/x', 'https://key@host.com', 'https:host', 'not a URL'])
    assert.equal(listingDraft({ ...fields, sourceUrl }).error, 'source');
  assert.equal(listingDraft({ ...fields, sourceUrl: ' https://example.org/a ' }).listing.sourceUrl, 'https://example.org/a');
});
