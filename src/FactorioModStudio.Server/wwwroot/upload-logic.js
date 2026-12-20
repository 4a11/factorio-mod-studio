export function canUpload(zip) {
  return zip?.exists === true && !zip.blocked && zip.integrity === 'ok' && zip.state === 'succeeded';
}

export function canRetryUpload(draft, result) {
  return draft?.pending === true && result?.pending === true && result.simulated === draft.simulated &&
    result.canRetry === true && result.integrity === 'ok' &&
    result.state === (draft.create ? 'noPage' : 'absent');
}

export function recoveryRequest(draft, action, scenario, key = '') {
  const { id, simulated, create, sha256 } = draft;
  const data = { id, simulated, action };
  if (simulated && action !== 'discard') data.scenario = scenario;
  if (action === 'retry') {
    if (!simulated && !key.trim()) return null;
    if (!simulated) data.key = key.trim();
    Object.assign(data, { create, sha256 });
  }
  return data;
}

export function uploadRequest(review, key, scenario, listing = null) {
  const { packId, smokeId, sha256, simulated } = review;
  const target = { packId, smokeId, sha256, simulated };
  if (listing !== null) {
    if (!review.name || review.listed || review.confirmed) return null;
    target.createMod = review.name;
    target.listing = listing;
  }
  if (simulated === true) return { ...target, scenario };
  if (simulated !== false || !key.trim()) return null;
  return { ...target, key: key.trim() };
}

export function outcomeKey(result, simulated) {
  if (!result || result.simulated !== simulated) return 'uncertain';
  if (result.outcome === 'confirmed') return simulated ? 'demoSuccess' : 'confirmed';
  return ['denied', 'occupied', 'taken', 'missing', 'unavailable', 'rejected'].includes(result.outcome)
    ? result.outcome : 'uncertain';
}

export function listingDraft({ category, license, custom, description, sourceUrl }) {
  const source = sourceUrl.trim();
  if (source) {
    try {
      const url = new URL(source);
      if (!/^https?:\/\//i.test(source) || /[\s\\]/.test(source) || url.username || url.password)
        return { error: 'source' };
    } catch { return { error: 'source' }; }
  }
  if (license === 'custom') {
    if (!/^[\w-]{1,93}$/.test(custom.trim())) return { error: 'license' };
    license = 'custom_' + custom.trim();
  }
  return { listing: { category, license, description: description.trimEnd(), sourceUrl: source } };
}
