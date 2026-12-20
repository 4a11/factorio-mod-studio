// A file's draft keeps the version that was on screen at the first edit.
export function draftFor(drafts, file) {
  if (!drafts.has(file)) drafts.set(file, { values: new Map(), version: null, colour: null });
  return drafts.get(file);
}

export function hasDrafts(drafts) {
  return [...drafts.values()].some(d => d.values.size || d.colour);
}

export function setValue(draft, block, property, value) {
  if (!draft.values.size) draft.version = block.version;
  if (value === property.value) draft.values.delete(property.key);
  else draft.values.set(property.key, value);
}

export function draftState(draft, block) {
  if (!draft.values.size) return 'ready';
  if ([...draft.values.keys()].some(key => !block.properties.some(p => p.key === key))) return 'missing';
  return draft.version === block.version ? 'ready' : 'conflict';
}

export function planMatches(rename, file) {
  const checked = rename?.checked;
  return !!rename?.plan && checked?.file === file && checked.name === rename.value.trim() &&
    checked.migration === rename.migration;
}

export function filterBlocks(blocks, query, kindTitle) {
  const q = query.trim().toLowerCase();
  return blocks.filter(b => !q || [b.title, b.id, b.file, kindTitle(b), b.copyOf]
    .some(x => x?.toLowerCase().includes(q)));
}
