// The same diagnostic may occur more than once. Ignore line moves but consume each occurrence only once.
export function compareIssues(before, after) {
  if (!before || !after || before.kind !== after.kind || before.id === after.id ||
      !!before.preflightOnly !== !!after.preflightOnly ||
      [before, after].some(r => r.truncated || r.errors == null || r.state === 'cancelled')) return null;
  const key = i => JSON.stringify([i.severity, i.code, i.file, i.message]);
  const remaining = [...before.issues];
  const added = [], unchanged = [];
  for (const issue of after.issues) {
    const index = remaining.findIndex(i => key(i) === key(issue));
    if (index < 0) added.push(issue);
    else { remaining.splice(index, 1); unchanged.push(issue); }
  }
  return { added, removed: remaining, unchanged };
}

export function modRows(before, after) {
  const versions = r => new Map((r?.mods ?? []).map(m => [m.name, m.version ?? '?']));
  const a = versions(before), b = versions(after);
  return [...new Set([...a.keys(), ...b.keys()])].sort().map(name => ({
    name, from: a.get(name), to: b.get(name),
    changed: before?.mods != null && after?.mods != null && a.get(name) !== b.get(name),
  }));
}

export function historyState(entry) {
  return entry.state === 'succeeded' && entry.errors > 0 ? 'withErrors' : entry.state;
}

// The newer run sets the upper bound. Never compare a task with itself or a different kind.
export function historyPair(entries, newerId, olderId) {
  const index = Math.max(0, entries.findIndex(e => e.id === newerId));
  const later = entries[index];
  const earlier = entries.slice(index + 1).filter(e => e.kind === later.kind);
  return { later, earlier, baseline: earlier.find(e => e.id === olderId) ?? earlier[0] };
}
