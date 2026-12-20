// The Resources tab uses the overview's file list, static usage flags and icon references.
import { t, formatNumber } from '/i18n.js';
import { parentOf, nameOf } from '/files-logic.js';
import { focusResources } from '/overview-logic.js';
import { createPlayback, iconUsers, orderedUsers, matchResources, soundLength } from '/resources-logic.js';

const MAX_TILES = 120;
const SIZES = ['s', 'm', 'l'];
const playback = createPlayback(url => new Audio(url));

export function stopResourceSound() {
  playback.stop();
  playback.listen(() => {});
}

export function renderResources(o, host) {
  const { el, state, openFile, fileUrl, formatSize, editable } = host;
  const byKind = { graphics: [], sound: [] };
  for (const f of o.files) if (f.category === 'graphics' || f.category === 'sound') byKind[f.category].push(f);
  state.resKind ||= !byKind.graphics.length && byKind.sound.length ? 'sound' : 'graphics';
  const graphics = state.resKind === 'graphics';
  const list = byKind[state.resKind];
  const unusedTotal = editable ? list.filter(f => f.unused === true).length : 0;
  if (!unusedTotal) state.resUnusedOnly = false;
  const users = iconUsers(o.prototypes);
  const rows = new Map();
  const status = el('span', { class: 'res-status small', role: 'status' });
  let timer;

  function switchKind(kind) {
    if (kind === state.resKind) return;
    stopResourceSound();
    focusResources(state, kind);
    const next = renderResources(o, host);
    root.replaceWith(next);
    next.querySelector('[data-kind][aria-pressed=true]')?.focus({ preventScroll: true });
  }

  const kindSwitch = el('div', { class: 'files-switch', role: 'group', 'aria-label': t('resources.kindAria'), 'data-testid': 'res-kind' },
    [['graphics', 'resources.kindGraphics', 'fi-image'], ['sound', 'resources.kindSounds', 'fi-sound']].map(([kind, key, icon]) =>
      el('button', { type: 'button', class: 'files-btn', 'data-kind': kind, 'aria-pressed': String(state.resKind === kind),
        onclick: () => switchKind(kind) },
      el('span', { class: `fi-icon ${icon}`, 'aria-hidden': 'true' }), el('span', { text: t(key) }),
      el('span', { class: 'files-count', text: String(byKind[kind].length) }))));

  const label = t(graphics ? 'resources.search' : 'resources.searchSound');
  const search = el('input', { type: 'search', class: 'proto-filter', placeholder: label, 'aria-label': label,
    value: state.resFilter, oninput: e => { state.resFilter = e.target.value; refresh(); } });
  const unusedBtn = unusedTotal > 0 && el('button', { type: 'button', class: 'files-toggle', 'data-testid': 'res-unused-only',
    title: t('files.badge.unusedTitle'), onclick: () => { state.resUnusedOnly = !state.resUnusedOnly; refresh(); } },
    el('span', { text: t('files.unusedOnly') }), el('span', { class: 'files-count', text: String(unusedTotal) }));
  const sizeSwitch = graphics && el('div', { class: 'files-switch res-size', role: 'group', 'aria-label': t('resources.sizeAria') },
    SIZES.map(size => el('button', { type: 'button', 'data-size': size, 'aria-label': t(`resources.size.${size}`),
      title: t(`resources.size.${size}`), onclick: () => {
        state.resSize = size;
        for (const grid of content.querySelectorAll('.res-grid')) grid.className = 'res-grid size-' + size;
        updateSizes();
      } }, el('span', { class: 'res-size-glyph ' + size, 'aria-hidden': 'true' }))));
  function updateSizes() {
    if (sizeSwitch) for (const btn of sizeSwitch.children) btn.setAttribute('aria-pressed', String(btn.dataset.size === state.resSize));
  }
  const foldersBtn = el('button', { type: 'button', class: 'files-toggle', onclick: () => {
    state.resFolders = !state.resFolders;
    refresh();
  } }, el('span', { class: 'fi-icon fi-folder', 'aria-hidden': 'true' }), t('resources.folders'));
  const clear = el('button', { type: 'button', class: 'linklike small', text: t('files.clear'), onclick: () => {
    focusResources(state, state.resKind);
    search.value = '';
    refresh();
    search.focus();
  } });
  const count = el('span', { class: 'muted small files-summary', 'data-testid': 'res-count', 'aria-live': 'polite' });
  const content = el('div', { class: 'res-content' });
  const root = el('div', { class: 'res-panel' },
    el('div', { class: 'files-viewbar proto-bar' }, kindSwitch, search, unusedBtn, sizeSwitch),
    el('div', { class: 'res-options' }, foldersBtn, clear, status, count), content);
  updateSizes();

  function copyButton(path) {
    const value = o.info?.name ? `__${o.info.name}__/${path}` : path;
    const hint = t('resources.copyPath', { path: value });
    return el('button', { type: 'button', class: 'res-copy', 'data-testid': 'res-copy', title: hint, 'aria-label': hint,
      text: '⧉', onclick: async () => {
        try {
          await navigator.clipboard.writeText(value);
          status.textContent = t('resources.copied');
        } catch { status.textContent = t('problems.copyFailed'); }
        clearTimeout(timer);
        timer = setTimeout(() => { status.textContent = ''; }, 2600);
      } });
  }

  const unusedBadge = f => editable && f.unused === true && el('span', { class: 'badge files-unused',
    title: t('files.badge.unusedTitle'), text: t('files.badge.unused') });
  const folderName = path => parentOf(path) ? parentOf(path) + '/' : '/';
  const location = f => !state.resFolders && el('span', { class: 'res-location muted small', title: f.path, text: folderName(f.path) });
  const openLabel = f => t('readiness.action.open', { file: f.path });

  function links(path) {
    if (!users.has(path)) return null;
    const refs = orderedUsers(users.get(path), state.resFilter);
    const link = p => {
      const title = t('resources.iconOf', { name: p.type + '/' + p.name }) + ' · ' + p.file + ':' + p.line;
      return el('button', { type: 'button', class: 'chip res-user mono', title, 'aria-label': title,
        onclick: () => openFile(p.file, p.line), text: p.name });
    };
    return el('div', { class: 'res-users' }, refs.slice(0, 2).map(link),
      refs.length > 2 && el('details', { class: 'res-more' },
        el('summary', { class: 'small', text: '+' + (refs.length - 2), 'aria-label': t('resources.more', { n: refs.length - 2 }) }),
        refs.slice(2).map(link)));
  }

  function tile(f) {
    const dims = el('span', { class: 'res-dims' });
    const img = el('img', { loading: 'lazy', alt: '', src: fileUrl(f.path) });
    img.addEventListener('load', () => { dims.textContent = img.naturalWidth + '×' + img.naturalHeight; });
    img.addEventListener('error', () => {
      img.replaceWith(el('span', { class: 'res-error small', text: t('resources.noPreview') }));
    });
    const preview = el('button', { type: 'button', class: 'res-preview', title: openLabel(f), 'aria-label': openLabel(f),
      onclick: () => openFile(f.path) }, img);
    return el('div', { class: 'res-tile', 'data-testid': 'res-tile', 'data-path': f.path },
      preview,
      el('div', { class: 'res-heading' }, el('span', { class: 'res-name mono', title: f.path, text: nameOf(f.path) }), copyButton(f.path)),
      location(f), el('div', { class: 'res-meta small' }, dims, el('span', { class: 'muted', text: formatSize(f.size) })),
      unusedBadge(f), links(f.path));
  }

  function soundRow(f) {
    const url = fileUrl(f.path);
    const name = nameOf(f.path);
    const duration = el('span', { class: 'muted small res-duration' });
    const error = el('span', { class: 'res-error small', role: 'status' });
    const play = el('button', { type: 'button', class: 'res-play', 'data-testid': 'res-play', onclick: () => playback.toggle(url) });
    let unreadable = false;
    const sync = () => {
      const active = playback.active() === url;
      play.textContent = active ? '❚❚' : '▶';
      play.setAttribute('aria-label', t(active ? 'resources.pause' : 'resources.play', { name }));
      play.classList.toggle('on', active);
      error.textContent = unreadable || playback.failed() === url ? t('resources.soundError') : '';
    };
    const probe = el('audio', { preload: 'metadata', hidden: true });
    probe.addEventListener('loadedmetadata', () => {
      const length = soundLength(probe.duration);
      duration.textContent = typeof length === 'number' ? t('recipes.seconds', { value: formatNumber(length) }) : length ?? '—';
    });
    probe.addEventListener('error', () => { unreadable = true; play.disabled = true; sync(); });
    probe.src = url;
    rows.set(url, sync);
    sync();
    return el('div', { class: 'res-sound', 'data-testid': 'res-sound', 'data-path': f.path },
      play, el('div', { class: 'res-track' },
        el('button', { type: 'button', class: 'res-sound-name mono', title: openLabel(f), text: name, onclick: () => {
          playback.stop();
          openFile(f.path);
        } }), location(f), error),
      unusedBadge(f), duration, el('span', { class: 'muted small files-size', text: formatSize(f.size) }), copyButton(f.path), probe);
  }

  function collection(files, key) {
    const grid = el('div', { class: graphics ? 'res-grid size-' + state.resSize : 'res-sounds' });
    const all = state.resAllRows.has(key);
    const build = graphics ? tile : soundRow;
    for (const file of all ? files : files.slice(0, MAX_TILES)) grid.append(build(file));
    if (files.length <= MAX_TILES || all) return grid;
    const more = el('div', { class: 'proto-more-rows' },
      el('span', { class: 'muted small', text: t('prototypes.showing', { shown: MAX_TILES, total: files.length }) }),
      el('button', { type: 'button', class: 'linklike small', text: t('prototypes.showAll'), onclick: () => {
        state.resAllRows.add(key);
        for (const f of files.slice(MAX_TILES)) grid.append(build(f));
        more.remove();
        grid.children[MAX_TILES].querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
      } }));
    return el('div', {}, grid, more);
  }

  function folderSection(folder, files, filtered) {
    const key = state.resKind + ':' + folder;
    const section = el('details', { class: 'proto-family res-folder', 'data-folder': folder,
      open: filtered || state.resExpanded.has(key) },
      el('summary', {}, el('span', { class: 'fi-icon fi-folder', 'aria-hidden': 'true' }),
        el('span', { class: 'mono', text: folder ? folder + '/' : '/' }),
        el('span', { class: 'ov-count', text: String(files.length) })));
    const mount = () => { if (section.childElementCount === 1) section.append(collection(files, key)); };
    if (section.open) mount();
    section.addEventListener('toggle', () => {
      if (!section.isConnected) return;
      if (section.open) mount();
      else if (!graphics && files.some(f => fileUrl(f.path) === playback.loaded())) playback.stop();
      if (filtered) return;
      if (section.open) state.resExpanded.add(key);
      else state.resExpanded.delete(key);
    });
    return section;
  }

  // Never leave playback running without a visible pause button.
  playback.listen(() => { for (const sync of rows.values()) sync(); });
  function refresh() {
    rows.clear();
    const filtered = !!state.resFilter.trim() || state.resUnusedOnly;
    const shown = matchResources(list, users, state.resFilter, state.resUnusedOnly);
    if (unusedBtn) unusedBtn.setAttribute('aria-pressed', String(state.resUnusedOnly));
    foldersBtn.setAttribute('aria-pressed', String(state.resFolders));
    clear.hidden = !filtered;
    count.textContent = t('count.file', { n: shown.length }) + (shown.length === list.length ? '' : ' / ' + list.length);
    if (!shown.length) {
      const key = list.length ? 'files.noMatch' : graphics ? 'resources.noImages' : 'resources.noSounds';
      content.replaceChildren(el('p', { class: 'muted ov-empty', text: t(key) }));
    } else if (!state.resFolders) {
      content.replaceChildren(collection(shown, state.resKind));
    } else {
      const folders = new Map();
      for (const f of shown) {
        const folder = parentOf(f.path);
        if (!folders.has(folder)) folders.set(folder, []);
        folders.get(folder).push(f);
      }
      content.replaceChildren(...[...folders].sort(([a], [b]) => a.localeCompare(b))
        .map(([folder, files]) => folderSection(folder, files, filtered)));
    }
    if (playback.loaded() && !rows.has(playback.loaded())) playback.stop();
  }

  refresh();
  return root;
}
