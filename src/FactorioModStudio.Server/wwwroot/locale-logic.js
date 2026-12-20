// A row is identified within its section, including when two sections share a key.
export const idOf = (section, key) => `${section}\u0000${key}`;

export function draftRow(row, edits, sourceView) {
  const value = edits.get(idOf(row.section, row.key));
  if (value === undefined) return row;
  const status = row.status === 'extra' || sourceView ? row.status : value.trim() ? 'translated' : 'untranslated';
  const identical = !sourceView && status === 'translated' && value === row.source;
  return { ...row, target: value, status, identical, marked: false };
}

export function containsText(row, needle) {
  return !needle || [row.section, row.key, row.source, row.target].some(text => text?.toLowerCase().includes(needle));
}

// The progress denominator is the original key set. Search narrows only the filter counts.
// A staged removal remains in Extra so it can still be undone.
export function metrics(rows, edits, sourceView, needle, problemsOf) {
  const summary = { total: 0, translated: 0, identical: 0, untranslated: 0 };
  const counts = { all: 0, untranslated: 0, identical: 0, extra: 0, problems: 0 };
  const sections = new Map();
  for (const original of rows) {
    const row = draftRow(original, edits, sourceView);
    if (!sections.has(row.section)) sections.set(row.section, { total: 0, done: 0, extra: 0 });
    const section = sections.get(row.section);
    if (row.status === 'extra') section.extra++;
    else {
      section.total++;
      summary.total++;
      if (row.status === 'untranslated') summary.untranslated++;
      else { section.done++; summary.translated++; }
      if (row.identical) summary.identical++;
    }
    if (!containsText(row, needle)) continue;
    counts.all++;
    if (row.status === 'untranslated') counts.untranslated++;
    if (row.status === 'extra') counts.extra++;
    if (row.identical) counts.identical++;
    if (problemsOf(original)) counts.problems++;
  }
  return { summary, counts, sections };
}

// Core removes one definition at a time. Never automatically delete a newly exposed duplicate.
export function checkSaved(table, revision, changes) {
  if (!table || table.revision !== revision) return { verified: false };
  const rows = new Map(table.rows.map(row => [idOf(row.section, row.key), row]));
  const remaining = [];
  for (const change of changes) {
    const row = rows.get(idOf(change.section, change.key));
    if (change.value === null) {
      if (row?.status === 'extra') remaining.push(row);
      else if (row) return { verified: false };
    } else if (!row || row.marked || row.target !== change.value) return { verified: false };
  }
  return { verified: true, remaining };
}

// The revision describes the target folder only. A source change can also invalidate a draft.
export function tableChanged(previous, next) {
  if (!previous || !next) return previous !== next;
  if (next.revision !== previous.revision || next.sourceLanguage !== previous.sourceLanguage ||
      next.rows.length !== previous.rows.length) return true;
  return next.rows.some((row, i) => {
    const old = previous.rows[i];
    return row.section !== old.section || row.key !== old.key || row.source !== old.source || row.sourceFile !== old.sourceFile;
  });
}
