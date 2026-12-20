// "Localization" tab of the mod page: a translation table (source language next to one target language) with live
// placeholder checks, filters, a local translation memory and optimistic-concurrency saving.
// Top: one chip per language with its progress, a segmented progress bar of the chosen language and filter chips with counts.
// Bottom: a sticky save bar that appears while there are unsaved changes (Ctrl/Cmd+S saves while focus is in the tab).
// The table is grouped by locale section ([item-name], [entity-name], ...) with per-section progress; complete sections start
// collapsed. Placeholder chips show only on the row being edited. Enter moves to the next string, Shift+Enter inserts a line
// break (stored as \n), Alt+Down / Alt+Up jump to the next / previous untranslated string.
//
// The view owns one persistent DOM subtree (`element`) and its state lives outside the DOM, so the host page can detach and
// re-attach it (it redraws the whole mod page on live updates) without losing unsaved edits.
// Mod content (keys, strings) is untrusted: it is only ever set with textContent / value / attributes, never as HTML.

import { idOf, draftRow, containsText, metrics, checkSaved, tableChanged } from '/locale-logic.js';
import { t, getLanguage } from '/i18n.js';
import { compare, extract } from '/locale-placeholders.js';

const CHUNK = 200; // rows rendered per section at once; "show more" adds another chunk
const FILTERS = ['all', 'untranslated', 'identical', 'extra', 'problems'];
const CODE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const RELOAD_DELAY_MS = 300;
const STATUS_MS = 5000; // how long "Saved" / "Created" stay in the save bar
const TOKEN_LABEL_LIMIT = 48;

const enc = encodeURIComponent;

/**
 * @param {{ api: (url: string, options?: object) => Promise<any>, el: (tag: string, props?: object, ...children: any[]) => HTMLElement, openFile: (path: string, line?: number) => Promise<boolean> }} host
 */
// The locale folders Factorio itself ships (data/base/locale): picking one of these avoids "es" where the game wants "es-ES".
const FACTORIO_LANGUAGES = ['af', 'ar', 'be', 'bg', 'ca', 'cs', 'da', 'de', 'el', 'eo', 'es-ES', 'et', 'eu', 'fa', 'fi', 'fil', 'fr',
  'fy-NL', 'ga-IE', 'he', 'hr', 'hu', 'id', 'is', 'it', 'ja', 'ka', 'kk', 'ko', 'lt', 'lv', 'nl', 'no', 'pl', 'pt-BR', 'pt-PT', 'ro',
  'ru', 'sk', 'sl', 'sq', 'sr', 'sv-SE', 'th', 'tr', 'uk', 'vi', 'zh-CN', 'zh-TW'];

export function createLocaleView({ api, el, openFile }) {
  const s = {
    modId: null,
    editable: false,
    info: null, // { sourceLanguage, editable, languages }
    lang: null,
    table: null, // LocaleTable of s.lang
    byId: new Map(), // id -> row
    edits: new Map(), // id -> edited text
    removals: new Set(), // ids of Extra rows staged for removal
    filter: 'all',
    search: '',
    limits: new Map(), // section -> rows shown (CHUNK unless "show more" was used)
    open: new Map(), // section -> expanded, when the user toggled it (otherwise: open unless complete)
    status: null, // { key, params } | { text } | null
    conflict: false,
    saving: false,
    loading: false,
    error: null, // server text
    seq: 0,
    pending: false, // watcher change during a foreground operation
    filteredOpen: new Map(),
    reloadTimer: 0,
    statusTimer: 0,
  };

  const labels = []; // [node, key] pairs retranslated on a language switch
  const placeholders = []; // [node, key]
  const rowRefs = new Map(); // id -> { tr, area, slot, row, remove }
  const refs = {};

  const label = (node, key) => { labels.push([node, key]); node.textContent = t(key); return node; };
  const withPlaceholder = (node, key) => { placeholders.push([node, key]); node.setAttribute('placeholder', t(key)); return node; };
  const base = () => `/api/mods/${enc(s.modId)}/locale`;
  const sourceLang = () => s.info?.sourceLanguage ?? null;
  const isSourceView = () => !!s.lang && s.lang === sourceLang();
  const dirtyCount = () => { const ids = new Set([...s.edits.keys(), ...s.removals]); return ids.size; };
  const originalOf = (row) => row.target ?? '';
  const currentOf = (row) => { const id = idOf(row.section, row.key); return s.edits.has(id) ? s.edits.get(id) : originalOf(row); };

  // ------------------------------------------------------------ static structure

  const root = el('div', { class: 'locale-panel', 'data-testid': 'locale-panel' });

  refs.readonly = label(el('div', { class: 'note', 'data-testid': 'locale-readonly', role: 'note' }), 'locale.readonly');
  refs.empty = label(el('div', { class: 'empty', 'data-testid': 'locale-empty' }), 'locale.empty');
  refs.error = el('div', { class: 'note locale-error', 'data-testid': 'locale-error', role: 'alert' });
  refs.loading = label(el('div', { class: 'muted', 'data-testid': 'locale-loading' }), 'locale.loading');

  // Languages: one chip each (code, percent, a small bar); the original language is marked and has no percent.
  refs.langs = el('div', { class: 'locale-langs', role: 'group', 'data-testid': 'locale-lang' });
  refs.newLang = el('button', { type: 'button', class: 'files-btn', 'data-testid': 'locale-new-lang' },
    el('span', { class: 'files-btn-icon', 'aria-hidden': 'true', text: '+' }), label(el('span'), 'locale.newLanguage'));
  refs.newLang.addEventListener('click', openNewLanguage);

  // Progress of the chosen language: translated / same as original / untranslated as segments of one bar.
  refs.progressBar = el('div', { class: 'locale-segments', 'aria-hidden': 'true' });
  refs.progressText = el('span', { class: 'locale-progress-text' });
  refs.progress = el('div', { class: 'locale-progress', 'data-testid': 'locale-progress', 'data-percent': '0', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, refs.progressBar, refs.progressText);

  refs.filter = el('div', { class: 'locale-filters', role: 'group', 'data-testid': 'locale-filter' });
  refs.search = withPlaceholder(el('input', { type: 'search', class: 'locale-search', 'data-testid': 'locale-search', autocomplete: 'off', spellcheck: 'false' }), 'locale.search');
  refs.search.addEventListener('input', () => { s.search = refs.search.value; s.filteredOpen.clear(); s.limits.clear(); renderRows(); });
  refs.clear = label(el('button', { type: 'button', class: 'files-btn', onclick: clearFilters }), 'files.clear');
  refs.draft = label(el('span', { class: 'locale-draft small' }), 'locale.draft');
  refs.saveFirst = label(el('span', { class: 'muted small' }), 'locale.saveFirst');

  refs.dirty = el('span', { class: 'locale-dirty', 'data-testid': 'locale-dirty' });
  refs.save = label(el('button', { type: 'button', class: 'primary', 'data-testid': 'locale-save' }), 'locale.save');
  refs.save.setAttribute('aria-keyshortcuts', 'Control+S');
  refs.save.addEventListener('click', save);
  refs.discard = label(el('button', { type: 'button', 'data-testid': 'locale-discard' }), 'locale.discard');
  refs.discard.addEventListener('click', discardAll);
  refs.status = el('span', { class: 'locale-status small', 'data-testid': 'locale-status', role: 'status', 'aria-live': 'polite' });

  refs.conflictText = label(el('span'), 'locale.conflict');
  refs.reload = label(el('button', { type: 'button', 'data-testid': 'locale-reload' }), 'locale.reload');
  refs.reload.addEventListener('click', discardAll);
  refs.conflict = el('div', { class: 'banner locale-conflict', 'data-testid': 'locale-conflict', role: 'alert' }, refs.conflictText, refs.reload);

  refs.noRows = label(el('p', { class: 'muted ov-empty', 'data-testid': 'locale-norows' }), 'locale.noRows');
  refs.keysHint = label(el('p', { class: 'muted small locale-keys-hint', 'data-testid': 'locale-keys-hint' }), 'locale.keysHint');

  // One <tbody> per section, each starting with its header row.
  const head = (key) => label(el('th', { scope: 'col' }), key);
  refs.thead = el('thead', {}, el('tr', {}, head('locale.colKey'), head('locale.colSource'), head('locale.colTarget')));
  refs.table = el('table', { class: 'locale-table' }, refs.thead);

  // Shown while there are unsaved changes, or briefly after a save; sticks to the bottom of the page while the table scrolls.
  refs.saveBar = el('div', { class: 'locale-savebar', 'data-testid': 'locale-savebar' },
    refs.dirty, refs.status, el('span', { class: 'locale-savebar-actions' }, refs.discard, refs.save));

  refs.main = el('div', { class: 'locale-main' },
    el('div', { class: 'locale-bar' }, refs.langs, refs.newLang, refs.saveFirst),
    el('div', { class: 'locale-bar' }, refs.progress, refs.draft),
    el('div', { class: 'locale-bar' }, refs.filter, refs.search, refs.clear),
    refs.conflict,
    refs.keysHint,
    refs.table, refs.noRows,
    refs.saveBar);

  // Ctrl/Cmd+S while focus is in the tab saves the translations (and keeps the editor tabs' Ctrl+S from firing).
  root.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
    e.preventDefault();
    save();
  });

  window.addEventListener('beforeunload', e => {
    if (dirtyCount()) { e.preventDefault(); e.returnValue = ''; }
  });

  // New language dialog
  refs.dialog = el('dialog', { class: 'locale-dialog', 'aria-labelledby': 'locale-dialog-heading' });
  refs.newCode = withPlaceholder(el('input', { type: 'text', 'data-testid': 'locale-new-code', maxlength: '12', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-describedby': 'locale-new-hint', list: 'locale-new-codes' }), 'locale.newCodePlaceholder');
  refs.newCodes = el('datalist', { id: 'locale-new-codes' });
  refs.newError = el('p', { class: 'locale-new-error small', 'data-testid': 'locale-new-error', role: 'alert' });
  refs.newConfirm = label(el('button', { type: 'button', class: 'primary', 'data-testid': 'locale-new-confirm' }), 'locale.create');
  refs.newCancel = label(el('button', { type: 'button', 'data-testid': 'locale-new-cancel' }), 'locale.cancel');
  refs.dialog.append(
    label(el('h2', { id: 'locale-dialog-heading' }), 'locale.newTitle'),
    label(el('p', { class: 'small muted', id: 'locale-new-hint' }), 'locale.newHint'),
    refs.newCode, refs.newCodes, refs.newError,
    el('div', { class: 'nm-actions' }, refs.newCancel, refs.newConfirm));

  /** The suggestions: Factorio's languages the mod does not have yet, named in the interface language. */
  function fillLanguageSuggestions(existing) {
    let names = null;
    try { names = new Intl.DisplayNames([getLanguage()], { type: 'language' }); } catch { /* old engine: codes only */ }
    const name = (code) => { try { return names?.of(code) || ''; } catch { return ''; } };
    refs.newCodes.replaceChildren(...FACTORIO_LANGUAGES.filter((code) => !existing.has(code))
      .map((code) => el('option', { value: code, label: name(code) })));
  }
  refs.dialog.addEventListener('cancel', e => { if (s.saving) e.preventDefault(); });
  refs.newCancel.addEventListener('click', () => refs.dialog.close());
  refs.newConfirm.addEventListener('click', createLanguage);
  refs.newCode.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); createLanguage(); } });
  refs.newCode.addEventListener('input', () => { refs.newError.textContent = ''; refs.newError.hidden = true; });

  root.append(refs.readonly, refs.empty, refs.error, refs.loading, refs.main, refs.dialog);

  // ------------------------------------------------------------ rendering

  /** A status line in the save bar; success messages disappear after a while, errors stay until the next action. */
  function setStatus(key, params) {
    clearTimeout(s.statusTimer);
    s.status = key ? { key, params } : null;
    if (key) s.statusTimer = setTimeout(() => { s.status = null; renderStatus(); renderControls(); }, STATUS_MS);
    renderStatus();
    renderControls();
  }
  function setStatusText(text) { clearTimeout(s.statusTimer); s.status = text ? { text } : null; renderStatus(); renderControls(); }
  function renderStatus() {
    const spec = s.status;
    refs.status.textContent = !spec ? '' : spec.key ? t(spec.key, spec.params) : spec.text;
    refs.status.classList.toggle('bad', !!spec?.text);
  }

  const percentOf = l => l.total ? Math.floor(l.translated * 100 / l.total) : 0;
  const needle = () => s.search.trim().toLowerCase();
  const draft = row => draftRow(row, s.edits, isSourceView());
  const statsOf = () => metrics(s.table?.rows ?? [], s.edits, isSourceView(), needle(), problemsOf);
  const expanded = () => s.filter === 'all' && !needle() ? s.open : s.filteredOpen;

  // Filter chips with counts; empty filters are hidden, except the chosen one (so fixing the last problem does not jump away).
  function renderFilterOptions(counts = statsOf().counts) {
    refs.filter.setAttribute('aria-label', t('locale.filterLabel'));
    refs.clear.hidden = s.filter === 'all' && !s.search;
    refs.search.setAttribute('aria-label', t('locale.search'));
    refs.filter.replaceChildren(...FILTERS.filter((f) => f === 'all' || counts[f] > 0 || s.filter === f).map((f) => el('button', {
      type: 'button', class: `chip proto-chip locale-filter-chip ${f}`, 'data-filter': f, 'aria-pressed': s.filter === f ? 'true' : 'false',
      onclick: () => { s.filter = f; s.limits.clear(); s.filteredOpen.clear(); renderRows(); refs.filter.querySelector('[aria-pressed=true]')?.focus(); },
    }, el('span', { text: t(`locale.filter.${f}`) }), el('span', { class: 'ov-count', text: String(counts[f]) }))));
  }

  function renderLanguageSelect(summary) {
    const languages = s.info?.languages ?? [];
    refs.langs.setAttribute('aria-label', t('locale.language'));
    let names;
    try { names = new Intl.DisplayNames([getLanguage()], { type: 'language' }); } catch { /* codes only */ }
    refs.langs.replaceChildren(...languages.map(language => {
      const l = language.code === s.lang ? { ...language, ...summary } : language;
      let name = '';
      try { name = names?.of(l.code) ?? ''; } catch { /* custom locale */ }
      const source = l.code === sourceLang();
      const percent = percentOf(l);
      const fill = el('span', { class: 'locale-lang-fill' });
      fill.style.setProperty('width', `${percent}%`); // CSSOM, allowed under the strict CSP
      return el('button', {
        type: 'button', class: `chip proto-chip locale-lang-chip${source ? ' source' : ''}${percent === 100 ? ' done' : ''}`, 'data-lang': l.code,
        'aria-pressed': l.code === s.lang ? 'true' : 'false',
        title: source ? t('locale.sourceOption', { code: l.code }) : t('locale.progress', { percent, translated: l.translated, total: l.total }),
        onclick: () => switchLanguage(l.code),
      },
      name && name !== l.code && el('span', { class: 'locale-lang-name', text: name }),
      el('span', { class: 'mono muted small', text: l.code }),
      source
        ? el('span', { class: 'muted small', text: t('locale.originalTag') })
        : [el('span', { class: 'locale-lang-pct', text: l.total ? `${percent}%` : '—' }), el('span', { class: 'locale-lang-bar', 'aria-hidden': 'true' }, fill)]);
    }));
  }

  function renderSections() {
    const hasLocale = !!s.info && !!sourceLang() && (s.info.languages?.length ?? 0) > 0;
    const showMain = hasLocale && !!s.table;
    refs.readonly.hidden = s.editable;
    refs.empty.hidden = !(s.info && !hasLocale);
    refs.error.hidden = !s.error;
    refs.error.textContent = s.error || '';
    refs.loading.hidden = !(s.loading && !s.info && !s.error);
    refs.main.hidden = !showMain;
    refs.conflict.hidden = !s.conflict;

    // Creating a language needs an existing language to copy the file layout from.
    refs.newLang.hidden = !s.editable || (!hasLocale && !!s.info); // read-only: the note above says why nothing can be added
  }

  function renderSummary(sum) {
    const percent = percentOf(sum);
    refs.progress.setAttribute('data-percent', String(percent));
    refs.progress.setAttribute('aria-valuenow', String(percent));
    refs.progressText.textContent = sum.total ? t('locale.progress', { percent, translated: sum.translated, total: sum.total }) : t('locale.noSourceKeys');
    refs.progress.setAttribute('aria-label', refs.progressText.textContent);
    refs.progressBar.hidden = !sum.total;
    // Identical rows count as translated on the server; the bar shows them as their own (blue) segment.
    const segments = [['ok', sum.translated - sum.identical, 'locale.legend.translated'], ['identical', sum.identical, 'locale.filter.identical'],
      ['untranslated', sum.untranslated, 'locale.filter.untranslated']];
    refs.progressBar.replaceChildren(...segments.filter(([, n]) => n > 0).map(([kind, n, key]) => {
      const part = el('span', { class: kind, title: `${t(key)}: ${n}` });
      part.style.setProperty('flex-grow', String(n));
      return part;
    }));
  }

  function renderControls() {
    const dirty = dirtyCount();
    refs.dirty.textContent = dirty ? t('locale.dirty', { n: dirty }) : '';
    refs.saveFirst.hidden = refs.draft.hidden = dirty === 0;
    refs.newLang.disabled = dirty > 0 || !s.editable || !s.table;
    refs.main.inert = s.saving;
    refs.save.disabled = s.conflict || !s.editable || dirty === 0 || s.saving;
    refs.save.title = t('locale.saveTitle');
    refs.discard.disabled = dirty === 0 || s.saving;
    refs.discard.hidden = dirty === 0;
    refs.save.hidden = dirty === 0;
    refs.saveBar.hidden = dirty === 0 && !s.status;
    refs.saveBar.classList.toggle('dirty', dirty > 0);
    refs.conflict.hidden = !s.conflict;
  }

  function renderMetrics(stats = statsOf()) {
    renderLanguageSelect(stats.summary);
    renderSummary(stats.summary);
    renderFilterOptions(stats.counts);
    for (const body of refs.table.tBodies) {
      const st = stats.sections.get(body.dataset.section);
      if (!st) continue;
      const button = body.querySelector('.locale-section-toggle');
      button.classList.toggle('done', !!st.total && st.done === st.total);
      button.querySelector('.locale-section-count').textContent = st.total ? st.done + '/' + st.total : '—';
      button.querySelector('.locale-lang-fill').style.width = percentOf({ total: st.total, translated: st.done }) + '%';
    }
  }

  const problemsOf = (row) => {
    if (row.status === 'extra' || isSourceView()) return null;
    const id = idOf(row.section, row.key);
    if (!s.edits.has(id)) {
      const missing = row.placeholderMissing || [];
      const unexpected = row.placeholderUnexpected || [];
      return missing.length || unexpected.length ? { missing, unexpected } : null;
    }
    const text = s.edits.get(id);
    if (text.trim() === '') return null;
    const diff = compare(row.source, text);
    return diff.isEmpty ? null : diff;
  };

  function warningText(problems) {
    const parts = [];
    if (problems.missing.length) parts.push(t('locale.warnMissing', { tokens: problems.missing.join(' ') }));
    if (problems.unexpected.length) parts.push(t('locale.warnUnexpected', { tokens: problems.unexpected.join(' ') }));
    return parts.join(' · ');
  }

  function updateRow(ref) {
    const { tr, row, slot } = ref;
    const id = idOf(row.section, row.key);
    const removing = s.removals.has(id);
    const dirty = removing || s.edits.has(id);

    if (dirty) tr.setAttribute('data-dirty', 'true'); else tr.removeAttribute('data-dirty');
    tr.classList.toggle('removing', removing);
    if (ref.area) ref.area.disabled = removing;
    if (ref.remove) ref.remove.textContent = removing ? t('locale.undoRemove') : t('locale.remove');

    const current = draft(row);
    tr.dataset.status = current.status;
    ref.identical.hidden = !current.identical;
    if (ref.marked) ref.marked.hidden = !current.marked;
    const problems = removing ? null : problemsOf(row);
    let warn = slot.querySelector('[data-testid="locale-warn"]');
    if (!problems) { warn?.remove(); return; }
    if (!warn) {
      warn = el('div', { class: 'locale-warn small', 'data-testid': 'locale-warn', role: 'alert' });
      slot.append(warn);
    }
    warn.textContent = warningText(problems);
  }

  function insertToken(area, token) {
    if (area.readOnly || area.disabled) return;
    area.focus();
    const start = area.selectionStart ?? area.value.length;
    const end = area.selectionEnd ?? start;
    area.setRangeText(token, start, end, 'end');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function setEdit(row, text, area) {
    const id = idOf(row.section, row.key);
    if (text === originalOf(row)) s.edits.delete(id); else s.edits.set(id, text);
    if (s.status && !s.conflict) setStatus(null);
    if (area && area.value !== text) area.value = text;
    const ref = rowRefs.get(id);
    if (ref) updateRow(ref);
    renderMetrics();
    renderControls();
  }

  function autosize(area) {
    const lines = area.value.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 56)), 0);
    area.rows = Math.min(8, Math.max(2, lines));
  }

  function buildRow(row) {
    const id = idOf(row.section, row.key);
    const tr = el('tr', {
      'data-testid': 'locale-row', 'data-section': row.section, 'data-key': row.key, 'data-status': row.status,
    });

    const path = row.targetFile || row.sourceFile;
    const where = row.targetFile ? path + ':' + row.targetLine : path;
    const identical = el('span', { class: 'badge info locale-identical', title: t('locale.identicalHint'), text: t('locale.identical') });
    const marked = row.marked && el('span', { class: 'badge info locale-marked', 'data-testid': 'locale-marked', title: t('locale.markedHint'), text: t('locale.marked') });
    const keyCell = el('td', { class: 'locale-key', 'data-label': t('locale.colKey') },
      el('div', { class: 'mono locale-key-name', title: where || null, text: row.key }),
      where && el('button', {
        type: 'button', class: 'locale-file mono', title: where, 'aria-label': where + ' · ' + row.key,
        text: where.split('/').slice(1).join('/'), onclick: () => openFile(path, row.targetLine ?? undefined),
      }),
      identical, marked,
      row.status === 'extra' && el('span', { class: 'badge warning', title: t('locale.extraHint'), text: t('locale.extra') }));

    // Source cell
    const tokens = row.status === 'extra' || isSourceView() ? [] : extract(row.source);
    const sourceCell = el('td', { class: 'locale-src', 'data-label': t('locale.colSource') },
      el('div', { class: 'locale-source', 'data-testid': 'locale-source', text: row.source }));

    // Target cell
    const area = el('textarea', {
      class: 'locale-target', 'data-testid': 'locale-target', spellcheck: 'false', rows: '2',
      // With the section: "mod-name.x" and "mod-description.x" are different strings with the same key.
      'aria-label': t('locale.targetAria', { key: row.section ? `${row.section}.${row.key}` : row.key }),
      readonly: !s.editable,
    });
    area.value = currentOf(row);
    autosize(area);
    area.addEventListener('input', () => {
      let text = area.value;
      if (/[\r\n]/.test(text)) { // a value is one line; line breaks are written as the two characters \n
        const caret = area.selectionStart ?? text.length;
        const before = text.slice(0, caret).replace(/\r\n|\r|\n/g, '\\n');
        text = text.replace(/\r\n|\r|\n/g, '\\n');
        area.value = text;
        area.setSelectionRange(before.length, before.length);
      }
      autosize(area);
      setEdit(row, text, null);
    });
    area.addEventListener('keydown', (e) => {
      if (e.isComposing) return; // Enter confirms an IME composition (Chinese, Japanese, ...), it must not move on
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); jump(row, 1, () => true); }
      else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); jump(row, e.key === 'ArrowDown' ? 1 : -1, isOpen); }
    });

    const slot = el('div', { class: 'locale-slot' });
    const ref = { tr, area, slot, row, identical, marked, remove: null };

    const chips = tokens.map((token) => el('button', {
      type: 'button', class: 'chip locale-chip', 'data-testid': 'locale-chip', title: token, disabled: !s.editable,
      onclick: () => insertToken(area, token),
    }, token.length > TOKEN_LABEL_LIMIT ? `${token.slice(0, TOKEN_LABEL_LIMIT - 1)}…` : token));

    const actions = [];
    if (row.status === 'untranslated' && row.suggestion) {
      // The remembered translation is shown, not hidden in a tooltip.
      actions.push(el('span', { class: 'locale-suggestion small' },
        el('span', { class: 'muted', text: t('locale.fromMemory') }),
        el('span', { class: 'locale-suggestion-text', text: row.suggestion }),
        el('button', {
          type: 'button', class: 'locale-suggest', 'data-testid': 'locale-suggest', disabled: !s.editable,
          onclick: () => { setEdit(row, row.suggestion, area); autosize(area); },
        }, t('locale.useSuggestion'))));
    }
    if (row.status === 'extra') {
      ref.remove = el('button', {
        type: 'button', class: 'locale-remove', 'data-testid': 'locale-remove', disabled: !s.editable,
        onclick: () => {
          if (s.removals.has(id)) s.removals.delete(id); else s.removals.add(id);
          if (s.status && !s.conflict) setStatus(null);
          updateRow(ref);
          renderControls();
        },
      }, t('locale.remove'));
      actions.push(ref.remove);
    }

    const targetCell = el('td', { class: 'locale-tgt', 'data-label': t(isSourceView() ? 'locale.colSource' : 'locale.colTarget') },
      area,
      chips.length > 0 && el('div', { class: 'locale-chips' }, chips),
      actions.length > 0 && el('div', { class: 'locale-row-actions' }, actions),
      slot);

    tr.append(keyCell, sourceCell, targetCell);
    rowRefs.set(id, ref);
    updateRow(ref);
    return tr;
  }

  function matches(original) {
    const row = draft(original);
    if (!containsText(row, needle())) return false;
    if (s.filter === 'problems') return !!problemsOf(original);
    if (s.filter === 'identical') return row.identical;
    return s.filter === 'all' || row.status === s.filter;
  }

  /** The rows that pass the filters, grouped by section in table order: Map section -> rows. */
  function visibleGroups() {
    const groups = new Map();
    for (const row of s.table ? s.table.rows : []) {
      if (!matches(row)) continue;
      if (!groups.has(row.section)) groups.set(row.section, []);
      groups.get(row.section).push(row);
    }
    return groups;
  }

  function sectionOpen(section, st) {
    return expanded().get(section) ?? (isSourceView() || s.filter !== 'all' || !!needle() || st.done < st.total || st.extra > 0);
  }

  function sectionHeader(section, st, open, shown) {
    const fill = el('span', { class: 'locale-lang-fill' });
    return el('tr', { class: 'locale-section-head' }, el('th', { colspan: '3', scope: 'rowgroup' },
      el('button', {
        type: 'button', class: 'locale-section-toggle', 'aria-expanded': open ? 'true' : 'false', 'data-testid': 'locale-section',
        onclick: () => { expanded().set(section, !open); renderRows(); focusSection(section); },
      },
      el('span', { class: 'files-twisty', 'aria-hidden': 'true', text: open ? '▾' : '▸' }),
      el('span', { class: 'mono', text: `[${section}]` }),
      el('span', { class: 'locale-section-count' }),
      el('span', { class: 'locale-lang-bar', 'aria-hidden': 'true' }, fill),
      shown < st.total + st.extra && el('span', { class: 'muted small', text: t('locale.sectionShown', { n: shown }) }))));
  }

  function focusSection(section) {
    const body = [...refs.table.tBodies].find(b => b.dataset.section === section);
    body?.querySelector('.locale-section-toggle')?.focus({ preventScroll: true });
  }

  function renderRows() {
    rowRefs.clear();
    const groups = visibleGroups();
    const stats = statsOf();
    const headers = refs.thead.rows[0].cells;
    headers[1].textContent = t('locale.colSource') + ' · ' + (sourceLang() ?? '');
    headers[2].textContent = t(isSourceView() ? 'locale.colSource' : 'locale.colTarget') + ' · ' + (s.lang ?? '');
    refs.table.classList.toggle('locale-source-mode', isSourceView());
    const bodies = [...groups].map(([section, rows]) => {
      const st = stats.sections.get(section);
      const open = sectionOpen(section, st);
      const limit = s.limits.get(section) ?? CHUNK;
      const rest = rows.length - limit;
      return el('tbody', { 'data-section': section },
        sectionHeader(section, st, open, rows.length),
        open ? rows.slice(0, limit).map(buildRow) : null,
        open && rest > 0 && el('tr', { class: 'locale-more-row' }, el('td', { colspan: '3' }, el('button', {
          type: 'button', class: 'locale-more', 'data-testid': 'locale-more',
          onclick: () => { s.limits.set(section, limit + CHUNK); renderRows(); },
        }, t('locale.showMore', { n: Math.min(rest, CHUNK), total: rest })))));
    });
    refs.table.replaceChildren(refs.thead, ...bodies);
    refs.noRows.hidden = groups.size > 0;
    refs.table.hidden = groups.size === 0;
    refs.keysHint.hidden = !s.editable || isSourceView() || groups.size === 0;
    renderMetrics(stats);
    renderControls();
  }

  /** Still needs a translation, counting unsaved edits. */
  const isOpen = (row) => draft(row).status === 'untranslated';

  /**
   * Moves the focus from `row` to the next (dir 1) or previous (dir -1) visible row that satisfies `want`, opening its section
   * and showing more rows when it is not drawn yet.
   */
  function jump(row, dir, want) {
    const order = s.table.rows.filter(r => r === row || (matches(r) && !s.removals.has(idOf(r.section, r.key))));
    let i = order.indexOf(row) + dir;
    while (i >= 0 && i < order.length && !want(order[i])) i += dir;
    const target = order[i];
    if (!target) return;
    const id = idOf(target.section, target.key);
    if (!rowRefs.has(id) || !matches(row)) {
      expanded().set(target.section, true);
      const index = visibleGroups().get(target.section).indexOf(target);
      if (index >= (s.limits.get(target.section) ?? CHUNK)) s.limits.set(target.section, Math.ceil((index + 1) / CHUNK) * CHUNK);
      renderRows();
    }
    const ref = rowRefs.get(id);
    if (!ref?.area) return;
    ref.area.focus();
    ref.tr.scrollIntoView?.({ block: 'center' });
  }

  function renderAll() {
    renderSections();
    renderRows();
    renderStatus();
  }

  // ------------------------------------------------------------ loading

  const pickLanguage = (info) => {
    const codes = (info.languages ?? []).map((l) => l.code);
    if (s.lang && codes.includes(s.lang)) return s.lang;
    return codes.find((c) => c !== info.sourceLanguage) ?? codes[0] ?? null;
  };

  function queueRefresh() {
    if (!s.modId) return;
    if (s.saving) { s.pending = true; return; }
    clearTimeout(s.reloadTimer);
    s.reloadTimer = setTimeout(() => refresh(), RELOAD_DELAY_MS);
  }

  function caret() {
    for (const [id, ref] of rowRefs) {
      if (ref.area === document.activeElement) return { id, start: ref.area.selectionStart, end: ref.area.selectionEnd };
    }
    return null;
  }

  function restoreCaret(position) {
    if (!position || !root.isConnected) return;
    const area = rowRefs.get(position.id)?.area;
    if (!area || document.activeElement !== document.body && document.activeElement !== root) return;
    area.focus({ preventScroll: true });
    area.setSelectionRange(position.start, position.end);
  }

  // Commit a language switch only after reading its table. Foreground operations serialize writes and
  // defer watcher events. The sequence also invalidates a late response from a previously selected mod.
  async function refresh({ requested, discard = false, changes, create = false } = {}) {
    if (!s.modId || s.saving) return;
    const foreground = !!(requested || discard || changes);
    const seq = ++s.seq;
    const url = base();
    let position = caret();
    let result;
    s.loading = true;
    if (foreground) {
      clearTimeout(s.reloadTimer);
      s.saving = true;
      refs.newConfirm.disabled = refs.newCancel.disabled = refs.newCode.disabled = true;
      renderControls();
    }
    try {
      if (changes) {
        result = await api(`${url}/${enc(s.lang)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'If-Match': `"${s.table.revision}"` },
          body: JSON.stringify({ changes }),
        });
      } else if (create) {
        await api(url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: requested }),
        });
        if (seq !== s.seq) return;
        refs.dialog.close();
      }
      if (seq !== s.seq) return;
      const info = await api(url);
      if (seq !== s.seq) return;
      const lang = requested ?? pickLanguage(info);
      const table = lang ? await api(`${url}/${enc(lang)}`) : null;
      if (seq !== s.seq) return;
      if (lang && (!info.languages.some(l => l.code === lang) || table.language !== lang || table.sourceLanguage !== info.sourceLanguage)) {
        if (dirtyCount()) s.conflict = true;
        throw new Error(t('locale.conflict'));
      }

      s.error = null;
      const changed = lang !== s.lang || tableChanged(s.table, table);
      const check = changes && checkSaved(table, result.revision, changes);
      if (check && !check.verified) {
        s.conflict = true;
        setStatusText(t('locale.unverified'));
        return;
      }
      if (!foreground && dirtyCount() && changed) {
        s.conflict = true;
        return;
      }
      if (!foreground) position = caret();
      const switched = lang !== s.lang;
      s.info = info;
      s.editable = !!info.editable;
      if (!foreground && !changed && s.table) {
        renderLanguageSelect(statsOf().summary);
        return;
      }

      if (foreground) {
        s.edits.clear();
        s.removals.clear();
        s.status = null;
      }
      if (switched || discard) {
        s.limits.clear();
        s.open.clear();
        s.filteredOpen.clear();
      }
      if (switched) {
        s.filter = 'all';
        s.search = refs.search.value = '';
        position = null;
      }
      s.lang = lang;
      s.table = table;
      s.conflict = false;
      s.byId = new Map((table?.rows ?? []).map(row => [idOf(row.section, row.key), row]));
      if (position && s.byId.has(position.id)) expanded().set(s.byId.get(position.id).section, true);
      renderAll();
      if (check?.remaining.length) {
        const keys = check.remaining.map(r => `[${r.section}] ${r.key} (${r.targetFile}:${r.targetLine})`).join(', ');
        setStatusText(t('locale.duplicates', { keys }));
      } else if (changes) {
        const { added, updated, removed } = result;
        setStatus('locale.saved', { n: added + updated + removed, added, updated, removed });
      } else if (create) setStatus('locale.created', { code: lang });
    } catch (error) {
      if (seq !== s.seq) return;
      if (create && refs.dialog.open) {
        showNewError(error.status === 409 ? t('files.uploadExists', { name: requested }) : error.message);
      } else if (result) { s.conflict = true; setStatusText(t('locale.unverified')); }
      else if (changes && error.status === 409) { s.conflict = true; setStatus(null); }
      else if (changes) setStatusText(error.message);
      else s.error = error.message;
    } finally {
      if (seq === s.seq) {
        s.loading = s.saving = false;
        refs.newConfirm.disabled = refs.newCancel.disabled = refs.newCode.disabled = false;
        renderSections();
        renderControls();
        restoreCaret(position);
        if (s.pending) { s.pending = false; queueRefresh(); }
      }
    }
  }

  function switchLanguage(code) {
    if (code === s.lang || s.saving) return;
    if (dirtyCount() && !confirm(t('locale.discardConfirm'))) return;
    refresh({ requested: code });
  }

  function save() {
    if (s.saving || s.conflict || !s.editable || !s.table || !dirtyCount()) return;
    const changes = [...new Set([...s.edits.keys(), ...s.removals])].map(id => {
      const row = s.byId.get(id);
      return { section: row.section, key: row.key, value: s.removals.has(id) ? null : s.edits.get(id) };
    });
    refresh({ changes });
  }

  function discardAll() {
    if (s.saving) return;
    if (s.conflict) {
      if (!dirtyCount() || confirm(t('locale.discardConfirm'))) refresh({ discard: true });
      return;
    }
    s.edits.clear();
    s.removals.clear();
    setStatus(null);
    renderRows();
  }

  // ------------------------------------------------------------ new language

  function openNewLanguage() {
    if (!s.editable || refs.newLang.disabled) return;
    refs.newCode.value = '';
    refs.newError.textContent = '';
    refs.newError.hidden = true;
    fillLanguageSuggestions(new Set((s.info?.languages ?? []).map((l) => l.code)));
    if (!refs.dialog.open) refs.dialog.showModal();
    refs.newCode.focus();
  }

  function showNewError(text) {
    refs.newError.textContent = text;
    refs.newError.hidden = false;
  }

  function createLanguage() {
    if (s.saving || dirtyCount() || !s.editable) return;
    const code = refs.newCode.value.trim();
    if (!CODE_PATTERN.test(code)) { showNewError(t('locale.newInvalid')); return; }
    refresh({ requested: code, create: true });
  }

  function clearFilters() {
    s.filter = 'all';
    s.search = refs.search.value = '';
    s.filteredOpen.clear();
    s.limits.clear();
    if (s.table) renderAll();
  }

  // ------------------------------------------------------------ public surface

  function reset() {
    clearTimeout(s.reloadTimer);
    clearTimeout(s.statusTimer);
    s.seq++;
    Object.assign(s, {
      modId: null, info: null, lang: null, table: null, conflict: false, saving: false, loading: false,
      error: null, status: null, filter: 'all', search: '',
    });
    s.byId = new Map();
    s.edits.clear();
    s.removals.clear();
    s.pending = false;
    s.filteredOpen.clear();
    refs.newConfirm.disabled = refs.newCancel.disabled = refs.newCode.disabled = false;
    rowRefs.clear();
    s.limits.clear();
    s.open.clear();
    refs.table.replaceChildren(refs.thead);
    refs.search.value = '';
    if (refs.dialog.open) refs.dialog.close();
    renderFilterOptions();
    renderSections();
    renderControls();
    renderStatus();
  }

  renderFilterOptions();
  renderSections();
  renderControls();

  return {
    element: root,
    clearFilters,

    /** Called every time the tab is drawn. Loads the mod's translations when it is a different mod than before. */
    show(modId, editable) {
      if (s.modId !== modId) {
        reset();
        s.modId = modId;
        s.editable = !!editable;
        s.loading = true;
        renderSections();
        refresh();
      } else if (s.editable !== !!editable) {
        s.editable = !!editable;
        renderAll();
      }
    },

    hasUnsaved: () => dirtyCount() > 0,
    reset,

    /** Locale files of the current mod changed on disk (or the watcher lost track): reload quietly unless that would lose edits. */
    onExternalChange: queueRefresh,

    /** Interface language changed: redraw every translated text in place. */
    retranslate() {
      for (const [node, key] of labels) node.textContent = t(key);
      for (const [node, key] of placeholders) node.setAttribute('placeholder', t(key));
      renderAll();
    },
  };
}
