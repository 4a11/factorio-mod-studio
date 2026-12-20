// Share notes between alternative new versions. Existing sections have their own drafts.
export function draftKey(choice) {
  return choice.existingBody == null ? 'new' : choice.version;
}

// Keep context out of the changed lines. A new section always begins with its own divider.
export function entryDiff(previous, next) {
  const split = value => value == null ? [] : value.split(/\r?\n/);
  const a = split(previous), b = split(next);
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a[a.length - end - 1] === b[b.length - end - 1]) end++;
  const rows = (items, sign) => items.map(text => ({ sign, text }));
  return [...rows(a.slice(0, start), ''), ...rows(a.slice(start, a.length - end), '-'),
    ...rows(b.slice(start, b.length - end), '+'), ...rows(b.slice(b.length - end), '')];
}
