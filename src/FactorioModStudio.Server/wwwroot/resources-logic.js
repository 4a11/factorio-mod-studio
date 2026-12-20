// The same path may exist in different mods. Only presentation preferences carry over.
export function resetResources(state) {
  Object.assign(state, { resKind: '', resFilter: '', resUnusedOnly: false });
  state.resExpanded.clear();
  state.resAllRows.clear();
}

export function iconUsers(prototypes) {
  const index = new Map();
  for (const p of prototypes) {
    if (!p.icon) continue;
    if (!index.has(p.icon)) index.set(p.icon, []);
    index.get(p.icon).push(p);
  }
  return index;
}

const matchesUser = (p, query) => p.name.toLowerCase().includes(query) || p.displayName?.toLowerCase().includes(query);

// Bring a matching prototype out of the collapsed list without changing the order of other uses.
export function orderedUsers(users, search) {
  const query = search.trim().toLowerCase();
  if (!query || users.length < 3) return users;
  return [...users].sort((a, b) => Number(!!matchesUser(b, query)) - Number(!!matchesUser(a, query)));
}

export function matchResources(files, users, search, unusedOnly) {
  const query = search.trim().toLowerCase();
  const matches = text => text?.toLowerCase().includes(query);
  return files.filter(f => (!unusedOnly || f.unused === true) && (!query || matches(f.path) ||
    users.get(f.path)?.some(p => matchesUser(p, query))));
}

// Return fractional seconds for localisation, otherwise a clock time.
export function soundLength(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 1) return seconds === 0 ? 0 : Math.max(0.001, Math.round(seconds * 1000) / 1000);
  const s = Math.round(seconds);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

// A media event from a superseded request must never change the active row.
export function createPlayback(makeAudio) {
  let current = null;
  let error = null;
  let notify = () => {};

  function stop() {
    const old = current;
    current = null;
    error = null;
    old?.audio.pause();
    notify();
  }

  async function toggle(url) {
    if (current?.url === url && (current.running || current.pending)) {
      current.request++;
      current.pending = current.running = false;
      current.audio.pause();
      notify();
      return;
    }
    if (current?.url !== url) {
      stop();
      const entry = { url, running: false, pending: false, request: 0, audio: makeAudio(url) };
      current = entry;
      entry.audio.addEventListener('ended', () => { if (entry === current) stop(); });
      entry.audio.addEventListener('error', () => fail(entry));
      entry.audio.addEventListener('pause', () => {
        if (entry === current && entry.audio.paused && entry.running) { entry.running = false; notify(); }
      });
    }
    const entry = current;
    const request = ++entry.request;
    entry.pending = true;
    try {
      await entry.audio.play();
      if (current !== entry || request !== entry.request) return;
      entry.pending = false;
      entry.running = true;
      notify();
    } catch { if (request === entry.request) fail(entry); }
  }

  function fail(entry) {
    if (current !== entry) return;
    current = null;
    entry.audio.pause();
    error = entry.url;
    notify();
  }

  return { toggle, stop, active: () => current?.running ? current.url : null,
    loaded: () => current?.url ?? null, failed: () => error, listen: fn => { notify = fn; } };
}
