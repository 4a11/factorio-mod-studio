// Explicit Overview shortcuts start a fresh query. Ordinary tab switches keep the user's filters.
export function focusPrototypes(state, { mode = 'defined', family = '', type = '' } = {}) {
  Object.assign(state, {
    protoMode: mode, protoFamily: family, protoType: type, protoFilter: '',
    protoMissingOnly: false, protoTypesExpanded: false,
  });
  state.protoCollapsed.clear();
}

export function focusResources(state, kind) {
  Object.assign(state, { resKind: kind, resFilter: '', resUnusedOnly: false });
}

export function groupChecks(checks) {
  const passed = checks.filter((c) => c.status === 'ok');
  const pending = checks.filter((c) => c.status !== 'ok');
  const rank = { fail: 0, warn: 1, info: 2 };
  pending.sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3));
  return { passed, pending };
}
