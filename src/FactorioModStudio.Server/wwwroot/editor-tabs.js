// Editor tabs of the file viewer: every open file has its own tab and its own state (text, dirty flag, etag, caret and scroll
// position, native undo history, diagnostics, conflict banner). Text files of editable mods get a textarea with a highlight layer
// and a gutter; everything else is a read-only view, an image or an audio player.
//
// Everything that comes from a mod (file names, file content, validator messages) is only ever set with textContent / attributes.
// The DOM this module drives lives in index.html (#viewer, #editor-tabs, #viewer-body, ...); the host passes in what it needs.

import { tokenize } from '/lua-highlight.js';
import { t } from '/i18n.js';
import { completionAt, completionNames, eventAt, onEventArgument } from '/lua-completion.js';
import { quickFixEdit } from '/editor-quick-fix.js';

export const EDITABLE_EXT = ['lua', 'cfg', 'json', 'txt', 'md'];
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'bmp'];
const AUDIO_EXT = ['ogg', 'wav', 'mp3', 'flac'];
const HIGHLIGHT_LIMIT = 300 * 1024; // above this the editor shows plain text
const LINT_DELAY_MS = 400;
export const MAX_TABS = 20;
const READONLY_LINE_LIMIT = 8000;

const $ = (selector, root = document) => root.querySelector(selector);
const extensionOf = (path) => path.split('.').pop().toLowerCase();

/** Spans for text[from, to) coloured by `tokens`; ranges in `marks` (sorted, disjoint) additionally get the problem underline.
 *  `st` carries the token/mark cursors so consecutive calls (one per line) stay linear. */
function highlightNodes(el, text, tokens, from, to, marks, st) {
  const out = [];
  let pos = from;
  while (pos < to) {
    while (st.ti < tokens.length && tokens[st.ti].to <= pos) st.ti++;
    while (st.mi < marks.length && marks[st.mi].to <= pos) st.mi++;
    const tok = tokens[st.ti];
    const mark = marks[st.mi];
    const type = tok && tok.from <= pos ? tok.type : 'plain';
    let end = Math.min(to, tok ? tok.to : to);
    let marked = false;
    if (mark) {
      if (mark.from <= pos) { marked = true; end = Math.min(end, mark.to); } else end = Math.min(end, mark.from);
    }
    const piece = text.slice(pos, end);
    if (type === 'plain' && !marked) out.push(document.createTextNode(piece));
    else out.push(el('span', { class: [type !== 'plain' && `tok-${type}`, marked && 'diag'].filter(Boolean).join(' '), text: piece }));
    pos = end;
  }
  return out;
}

/** Offset in `text` of the 1-based (line, column); clamped to the line. */
function offsetOf(text, line, column = 1) {
  let start = 0;
  for (let i = 1; i < line; i++) {
    const nl = text.indexOf('\n', start);
    if (nl < 0) return { start: text.length, end: text.length, at: text.length };
    start = nl + 1;
  }
  let end = text.indexOf('\n', start);
  if (end < 0) end = text.length;
  return { start, end, at: Math.min(start + Math.max(0, column - 1), end) };
}

/**
 * @param {{ api: Function, el: Function, getModId: () => string|null, isEditable: () => boolean,
 *           fileUrl: (path: string) => string, onChange?: () => void, onSaved?: () => void }} host
 */
export function createEditorTabs({ api, el, getModId, isEditable, fileUrl, installation = () => null, onChange = () => {}, onSaved = () => {} }) {
  const viewer = $('#viewer');
  const body = $('#viewer-body');
  const strip = $('#editor-tabs');
  const titleEl = $('#viewer-title');
  const statusEl = $('#viewer-status');
  const bannerEl = $('#viewer-banner');
  const problemsBtn = $('#viewer-problems');
  const saveBtn = $('#viewer-save');
  const revertBtn = $('#viewer-revert');
  const closeBtn = $('#viewer-close');
  const backBtn = $('#viewer-back');
  const positionEl = el('div', { class: 'editor-position', hidden: true });
  const footer = el('div', { class: 'editor-footer' }, statusEl, positionEl);
  body.after(footer);
  let parked = false; // the viewer is hidden but its tabs are kept (the "Back" button on small screens)
  const app = $('.app');

  /** @type {Array<object>} open tabs in opening order */
  const tabs = [];
  let active = null;
  let clock = 0;
  let seq = 0;

  const isDirty = (tab) => !!tab && tab.kind === 'text' && !!tab.area && tab.area.value !== tab.original;
  const anyDirty = () => tabs.some(isDirty);

  // ------------------------------------------------------------ status line, banner, header

  function renderPosition() {
    const area = active?.area;
    positionEl.hidden = !area;
    if (!area) return;
    const caret = area.selectionDirection === 'backward' ? area.selectionStart : area.selectionEnd;
    const text = area.value;
    const line = caretLine(active, caret);
    const column = caret - (caret ? text.lastIndexOf('\n', caret - 1) : -1);
    const selection = area.selectionEnd - area.selectionStart;
    const format = extensionOf(active.path).toUpperCase();
    positionEl.textContent = [
      t('editor.position', { line, column }), selection && t('editor.selected', { n: selection }),
      format, 'UTF-8', active.path.toLowerCase() === 'control.lua' && text.length <= HIGHLIGHT_LIMIT && 'Ctrl+Space',
    ].filter(Boolean).join('   ·   ');
  }

  function renderStatus() {
    const spec = active?.statusSpec;
    footer.hidden = !spec && !active?.area;
    statusEl.textContent = !spec ? '' : spec.key ? t(spec.key, spec.params) : spec.text;
  }
  function setStatus(tab, key, params) {
    tab.statusSpec = key ? { key, params } : null;
    if (tab === active) renderStatus();
  }
  function setStatusText(tab, text) {
    tab.statusSpec = text ? { text } : null;
    if (tab === active) renderStatus();
  }

  function renderBanner() {
    const spec = active?.bannerSpec;
    bannerEl.hidden = !spec;
    if (!spec) { bannerEl.replaceChildren(); return; }
    bannerEl.replaceChildren(el('span', { text: t(spec.key, spec.params) }), ...(spec.conflict ? [
      ...(!active.missing ? [el('button', { type: 'button', text: t('editor.loadDisk'), onclick: revert })] : []),
      el('button', { type: 'button', text: t(active.missing ? 'editor.restore' : 'editor.overwrite'), onclick: () => overwriteWithMine(active) })] : []));
  }
  function setBanner(tab, key, params, conflict = false) {
    tab.bannerSpec = key ? { key, params, conflict } : null;
    if (tab === active) renderBanner();
  }

  function renderProblemsButton() {
    const count = active?.diags.length ?? 0;
    problemsBtn.hidden = count === 0;
    problemsBtn.textContent = t('count.problem', { n: count });
  }

  function updateActions() {
    const dirty = isDirty(active);
    saveBtn.disabled = !dirty || !!active?.conflict || !!active?.saving;
    revertBtn.disabled = !dirty || !!active?.saving || !!active?.missing || !!active?.unavailable || active?.bannerSpec?.key === 'editor.encoding';
    for (const button of bannerEl.querySelectorAll('button')) button.disabled = !!active?.saving;
  }

  function renderHeader() {
    const text = active?.kind === 'text';
    saveBtn.hidden = !text;
    revertBtn.hidden = !text;
    titleEl.textContent = titleEl.title = active?.path || '';
    renderPosition();
    renderProblemsButton();
    renderStatus();
    renderBanner();
    updateActions();
  }

  // ------------------------------------------------------------ tab strip

  const tabLabel = (tab) => {
    const parts = tab.path.split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      const suffix = parts.slice(-depth).join('/');
      if (!tabs.some(other => other !== tab && (other.path === suffix || other.path.endsWith('/' + suffix)))) return suffix;
    }
    return tab.path;
  };

  function updateTabEl(tab) {
    const node = tab.tabEl;
    node.querySelector('.etab-name').textContent = tabLabel(tab);
    node.setAttribute('aria-selected', tab === active ? 'true' : 'false');
    node.tabIndex = tab === active ? 0 : -1;
    node.dataset.dirty = isDirty(tab) ? 'true' : 'false';
    node.dataset.conflict = String(tab.conflict);
    if (tab.missing) node.dataset.missing = 'true'; else delete node.dataset.missing;
    node.setAttribute('aria-label', isDirty(tab) ? t('ui.tabs.tabDirty', { path: tab.path }) : tab.path);
    node.querySelector('.etab-close').setAttribute('aria-label', t('ui.tabs.close', { path: tab.path }));
  }
  const updateAllTabEls = () => tabs.forEach(updateTabEl);

  function moveFocus(tab, delta) {
    const index = tabs.indexOf(tab);
    const next = tabs[(index + delta + tabs.length) % tabs.length];
    if (next) { activate(next); next.tabEl.focus(); }
  }

  function makeTabEl(tab) {
    const node = el('div', {
      class: 'etab', role: 'tab', 'data-testid': 'editor-tab', 'data-path': tab.path, title: tab.path, tabindex: '-1', 'aria-selected': 'false',
    },
    el('span', { class: 'etab-name' }),
    el('span', { class: 'etab-dot', 'aria-hidden': 'true', text: '●' }),
    el('button', { type: 'button', class: 'etab-close', 'data-testid': 'editor-tab-close', tabindex: '-1', text: '×' }));
    node.addEventListener('click', (e) => {
      if (e.target.closest('.etab-close')) { e.stopPropagation(); closeTab(tab); return; }
      activate(tab);
    });
    node.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    node.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); closeTab(tab); } });
    node.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); moveFocus(tab, 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); moveFocus(tab, -1); }
      else if (e.key === 'Home') { e.preventDefault(); activate(tabs[0]); tabs[0].tabEl.focus(); }
      else if (e.key === 'End') { e.preventDefault(); const last = tabs[tabs.length - 1]; activate(last); last.tabEl.focus(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(tab, true); }
      else if (e.key === 'Delete') { e.preventDefault(); closeTab(tab); }
    });
    return node;
  }

  // ------------------------------------------------------------ activation and closing

  function saveView(tab) {
    if (tab?.area) tab.view = { top: tab.area.scrollTop, left: tab.area.scrollLeft };
    else if (tab?.pane) tab.view = { top: tab.pane.scrollTop, left: tab.pane.scrollLeft };
  }

  function restoreView(tab) {
    if (!tab.view) return;
    const { top, left } = tab.view;
    requestAnimationFrame(() => {
      if (tab.area) {
        tab.area.scrollTop = top;
        tab.area.scrollLeft = left;
        tab.gutter.scrollTop = top;
        tab.hl.scrollTop = top;
        tab.hl.scrollLeft = left;
      } else if (tab.pane) {
        tab.pane.scrollTop = top;
        tab.pane.scrollLeft = left;
      }
    });
  }

  function activate(tab, focusEditor = false) {
    if (!tab || !tabs.includes(tab)) return;
    if (active && active !== tab) {
      saveView(active);
      if (active.lintScheduled) { clearTimeout(active.lintTimer); active.lintScheduled = false; active.lintPending = true; } // checked again when it is shown
    }
    const changed = active !== tab;
    active = tab;
    tab.lastActive = ++clock;
    for (const other of tabs) other.pane.hidden = other !== tab;
    updateAllTabEls();
    renderHeader();
    if (changed) restoreView(tab);
    if (tab.lintPending) { tab.lintPending = false; scheduleLint(tab, 0); }
    tab.tabEl.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    if (focusEditor && tab.area) tab.area.focus();
    onChange();
  }

  function showViewer() {
    parked = false;
    viewer.hidden = false;
    app.classList.add('with-viewer');
  }

  function hideViewer() {
    parked = false;
    viewer.hidden = true;
    app.classList.remove('with-viewer');
    active = null;
    renderHeader();
  }

  function disposeTab(tab) {
    tab.closed = true;
    clearTimeout(tab.lintTimer);
    tab.lintAbort?.abort();
    if (tab.hlFrame) cancelAnimationFrame(tab.hlFrame);
    tab.pane.querySelector('audio')?.pause();
    tab.pane.remove();
    tab.tabEl.remove();
    const index = tabs.indexOf(tab);
    if (index >= 0) tabs.splice(index, 1);
  }

  /** Closes one tab; a tab with unsaved changes asks first (unless `force`). Returns whether it was closed. */
  function closeTab(tab, force = false) {
    if (!tab || !tabs.includes(tab)) return true;
    if (!force && isDirty(tab) && !confirm(tab.path + '\n\n' + t('editor.discardConfirm'))) return false;
    const wasActive = tab === active;
    disposeTab(tab);
    if (wasActive) {
      active = null;
      const next = tabs.slice().sort((a, b) => b.lastActive - a.lastActive)[0];
      if (next) activate(next); else hideViewer();
    }
    updateAllTabEls();
    onChange();
    return true;
  }

  /** Hides the viewer without closing anything; `reveal` brings it back with all tabs. */
  function park() {
    if (viewer.hidden || tabs.length === 0) return;
    saveView(active);
    viewer.hidden = true;
    app.classList.remove('with-viewer');
    parked = true;
    onChange();
  }

  function reveal() {
    if (!parked || tabs.length === 0) return;
    showViewer();
    if (active) restoreView(active);
    onChange();
  }

  /** Closes every tab and hides the viewer. One confirmation covers all unsaved tabs. Returns false when the user chose to stay. */
  function closeViewer(force = false) {
    if (!force && anyDirty() && !confirm(t('editor.discardAll') + '\n\n' + tabs.filter(isDirty).map(tab => tab.path).join('\n'))) return false;
    for (const tab of tabs.slice()) disposeTab(tab);
    hideViewer();
    onChange();
    return true;
  }

  // ------------------------------------------------------------ editor internals (per tab)

  function syncGutter(tab) {
    const count = tab.area.value.split('\n').length;
    const marked = [...tab.diagLines].filter((l) => l <= count).sort((a, b) => a - b);
    const key = `${count}|${marked.join(',')}`;
    if (tab.gutter.dataset.key !== key) {
      tab.gutter.dataset.key = key;
      if (!marked.length) {
        tab.gutter.textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n');
      } else {
        // Plain runs of numbers stay single text nodes; only lines with a problem get their own span.
        const run = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i).join('\n');
        const nodes = [];
        let next = 1;
        for (const line of marked) {
          if (line > next) nodes.push(document.createTextNode(run(next, line - 1) + '\n'));
          nodes.push(el('span', { class: 'gl-err', text: line }));
          nodes.push(document.createTextNode(line < count ? '\n' : ''));
          next = line + 1;
        }
        if (next <= count) nodes.push(document.createTextNode(run(next, count)));
        tab.gutter.replaceChildren(...nodes);
      }
    }
    tab.gutter.scrollTop = tab.area.scrollTop;
  }

  /** Underline ranges for the current diagnostics: from the reported column to the end of that word/token on the line. */
  function diagnosticMarks(tab, text, tokens) {
    if (!tab.diags.length) return [];
    const starts = [0];
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);

    const marks = [];
    for (const d of tab.diags) {
      if (d.line < 1 || d.line > starts.length) continue;
      const lineStart = starts[d.line - 1];
      let lineEnd = d.line < starts.length ? starts[d.line] - 1 : text.length;
      if (lineEnd > lineStart && text[lineEnd - 1] === '\r') lineEnd--;
      let from = Math.min(lineStart + Math.max(0, d.column - 1), lineEnd);
      if (from >= lineEnd) from = Math.max(lineStart, lineEnd - 1);
      if (from >= lineEnd) continue; // empty line: nothing to underline

      let lo = 0;
      let hi = tokens.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (tokens[mid].from <= from) lo = mid; else hi = mid - 1; }
      const tok = tokens[lo];
      let to = from + 1;
      if (tok && tok.type !== 'plain') to = tok.to;
      else { const word = /^\w+/.exec(text.slice(from, Math.min(lineEnd, from + 200))); if (word) to = from + word[0].length; }
      marks.push({ from, to: Math.min(Math.max(to, from + 1), lineEnd) });
    }

    marks.sort((a, b) => a.from - b.from);
    const merged = [];
    for (const m of marks) {
      const last = merged[merged.length - 1];
      if (last && m.from <= last.to) last.to = Math.max(last.to, m.to); else merged.push({ ...m });
    }
    return merged;
  }

  function renderHighlight(tab) {
    tab.hlFrame = 0;
    const { area, hl, wrap } = tab;
    if (!area || !hl || tab.closed) return;
    const text = area.value;
    const plain = !tab.lua || text.length > HIGHLIGHT_LIMIT;
    wrap.classList.toggle('plain', plain);
    if (plain) { hl.replaceChildren(); return; }

    const tokens = tokenize(text);
    const marks = diagnosticMarks(tab, text, tokens);
    const nodes = highlightNodes(el, text, tokens, 0, text.length, marks, { ti: 0, mi: 0 });
    nodes.push(document.createTextNode('\n')); // a trailing newline must still produce a last (empty) line, as in the textarea
    hl.replaceChildren(...nodes);
    hl.scrollTop = area.scrollTop;
    hl.scrollLeft = area.scrollLeft;
  }

  function scheduleHighlight(tab) {
    if (!tab.hlFrame) tab.hlFrame = requestAnimationFrame(() => renderHighlight(tab));
  }

  function scheduleLint(tab, delay = LINT_DELAY_MS) {
    clearTimeout(tab.lintTimer);
    tab.lintSeq++;
    tab.lintAbort?.abort();
    if (tab.diags.length) setDiagnostics(tab, []);
    if (!tab.area || !tab.lua) return;
    tab.lintScheduled = true;
    tab.lintTimer = setTimeout(() => { tab.lintScheduled = false; runLint(tab); }, delay);
  }

  async function runLint(tab) {
    const { area, modId, path } = tab;
    if (!area || !tab.lua || tab.closed) return;
    if (tab !== active) { tab.lintPending = true; return; } // a hidden tab is checked when it becomes active again
    const seqNo = ++tab.lintSeq;
    tab.lintAbort?.abort();
    const controller = new AbortController();
    tab.lintAbort = controller;
    try {
      const result = await api(`/api/lint?id=${encodeURIComponent(modId)}&path=${encodeURIComponent(path)}`, {
        method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: area.value, signal: controller.signal,
      });
      if (seqNo !== tab.lintSeq || tab.area !== area || tab.closed) return; // stale answer
      setDiagnostics(tab, Array.isArray(result?.diagnostics) ? result.diagnostics : []);
    } catch { /* linting is a convenience: network errors, aborts and 403/413 stay silent */ }
  }

  function setDiagnostics(tab, diags) {
    tab.diags = diags;
    tab.diagLines = new Set(diags.map((d) => d.line));
    tab.diagCursor = -1;
    syncGutter(tab);
    scheduleHighlight(tab);
    if (tab === active) renderProblemsButton();
    updateEditorState(tab);
  }

  function caretLine(tab, caret = tab.area.selectionStart) {
    const text = tab.area.value;
    let line = 1;
    for (let i = text.indexOf('\n'); i >= 0 && i < caret; i = text.indexOf('\n', i + 1)) line++;
    return line;
  }

  function caretDiagnostic(tab) {
    if (!tab.diags.length) return '';
    const line = caretLine(tab);
    const d = tab.diags.find((x) => x.line === line);
    return d ? `${d.code}: ${d.message}` : '';
  }

  function updateEditorState(tab) {
    if (tab.kind !== 'text' || !tab.area) return;
    const dirty = isDirty(tab);
    if (tab === active) {
      updateActions();
      renderPosition();
    }
    if (tab.wasDirty !== dirty) { tab.wasDirty = dirty; updateTabEl(tab); onChange(); }
    if (tab.saving) return setStatus(tab, 'editor.saving');
    if (tab.conflict) return setStatus(tab, tab.missing || tab.unavailable ? 'editor.notSaved' : 'editor.changedOnDisk');
    if (dirty && tab.bannerSpec?.key === 'editor.saveFailed') return setStatus(tab, 'editor.notSaved');
    const diagnostic = caretDiagnostic(tab);
    if (diagnostic) setStatusText(tab, diagnostic); // validator text: shown as received
    else setStatus(tab, dirty ? 'editor.unsaved' : 'editor.saved');
  }

  function afterTextChange(tab) {
    if (!isDirty(tab) && tab.bannerSpec?.key === 'editor.saveFailed' && !tab.conflict) setBanner(tab, null);
    syncGutter(tab);
    scheduleHighlight(tab);
    scheduleLint(tab);
    updateEditorState(tab);
  }

  let charWidth = 0;
  function measureCharWidth(area) {
    if (charWidth) return charWidth;
    const context = document.createElement('canvas').getContext('2d');
    const style = getComputedStyle(area);
    context.font = `${style.fontSize} ${style.fontFamily}`;
    charWidth = context.measureText('M').width || 8;
    return charWidth;
  }

  /** Puts the caret / selection at (line, column[, length]) and scrolls it into view. The tab must be visible. */
  function placeCaret(tab, line, column, length) {
    const { area } = tab;
    if (!area || !line || tab !== active || tab.closed) return;
    const { start, end, at } = offsetOf(area.value, line, column || 1);
    area.focus();
    if (column) area.setSelectionRange(at, length ? Math.min(at + length, end) : at);
    else area.setSelectionRange(start, end);
    const lineHeight = parseFloat(getComputedStyle(area).lineHeight) || 18;
    const top = (line - 1) * lineHeight;
    if (top < area.scrollTop || top > area.scrollTop + area.clientHeight - lineHeight * 2) area.scrollTop = Math.max(0, top - area.clientHeight / 3);
    if (column) {
      const left = (column - 1) * measureCharWidth(area);
      if (left < area.scrollLeft || left > area.scrollLeft + area.clientWidth - 48) area.scrollLeft = Math.max(0, left - area.clientWidth / 2);
    }
    tab.gutter.scrollTop = area.scrollTop;
    tab.hl.scrollTop = area.scrollTop;
    tab.hl.scrollLeft = area.scrollLeft;
    updateEditorState(tab);
  }

  function jump(tab, line, column, length) {
    if (!line) return;
    if (tab.kind === 'text') {
      activate(tab);
      requestAnimationFrame(() => placeCaret(tab, line, column, length));
    } else if (tab.kind === 'readonly') {
      activate(tab);
      markReadonlyLine(tab, line);
    } else {
      activate(tab);
    }
  }

  function markReadonlyLine(tab, line) {
    // "marked", not "hl": .hl is the editor's absolutely positioned highlight layer and would cover the whole view.
    for (const row of tab.pane.querySelectorAll('.ln.marked')) row.classList.remove('marked');
    const row = tab.pane.querySelector(`.ln[data-line="${line}"]`);
    if (row) { row.classList.add('marked'); row.scrollIntoView({ block: 'center' }); }
  }

  function goToDiagnostic(tab, index) {
    const d = tab.diags[index];
    if (!d || !tab.area) return;
    placeCaret(tab, d.line, d.column);
  }

  function buildEditor(tab, text) {
    const gutter = el('pre', { class: 'gutter', 'aria-hidden': 'true' });
    const area = el('textarea', {
      class: 'editor', wrap: 'off', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-label': t('editor.ariaLabel', { path: tab.path }),
    });
    area.value = text;
    area.setSelectionRange(0, 0);
    // Highlight layer: a <pre> under the transparent textarea with identical metrics. Only .lua files get colours.
    const hl = el('pre', { class: 'hl', 'aria-hidden': 'true' });
    const hints = el('div', { class: 'editor-completion', hidden: true });
    const help = el('div', { class: 'editor-api-help', role: 'status', hidden: true });
    const wrap = el('div', { class: 'editor-wrap' }, gutter, el('div', { class: 'editor-stack' }, hl, area, hints, help));
    Object.assign(tab, { area, gutter, hl, wrap, lua: /\.lua$/i.test(tab.path), diags: [], diagLines: new Set(), diagCursor: -1, wasDirty: false });
    renderHighlight(tab);

    let request = 0;
    let choice = null;
    let helpRequest = 0;
    let helpTimer;
    let apiCache;

    const runtimeFile = () => tab.path.toLowerCase() === 'control.lua' && area.value.length <= HIGHLIGHT_LIMIT;

    async function runtimeSchema() {
      const manual = installation(tab.modId);
      if (apiCache && apiCache.manual === manual && Date.now() < apiCache.until) return apiCache.schema;
      try {
        const url = '/api/mods/' + encodeURIComponent(tab.modId) + '/runtime-api';
        const schema = await api(url + (manual ? '?installation=' + encodeURIComponent(manual) : ''));
        if (schema) apiCache = { manual, schema, until: Date.now() + 30_000 };
        return schema;
      } catch { return null; }
    }

    function dismissHelp() {
      clearTimeout(helpTimer);
      helpRequest++;
      help.hidden = true;
    }

    function showHelp(version, title, description) {
      help.replaceChildren(el('div', { class: 'editor-completion-title', text: 'Factorio ' + version }), title,
        description && el('p', { text: description }));
      help.hidden = false;
    }

    function scheduleHelp(kind, event) {
      dismissHelp();
      if (!runtimeFile() || choice) return;
      const seq = helpRequest;
      helpTimer = setTimeout(async () => {
        const text = area.value;
        const caret = area.selectionStart;
        const argument = kind === 'signature' && caret === area.selectionEnd ? onEventArgument(text, caret) : null;
        const name = kind === 'hover' ? eventAt(text, offsetAtPointer(event)) : argument === null ? eventAt(text, caret) : null;
        if (!name && argument === null) return;
        const schema = await runtimeSchema();
        if (!schema || seq !== helpRequest || tab !== active || text !== area.value || choice) return;
        if (name) {
          const descriptions = schema.eventDescriptions;
          if (descriptions && Object.hasOwn(descriptions, name)) {
            showHelp(schema.version, el('code', { text: 'defines.events.' + name }), descriptions[name]);
          }
        } else if (area.selectionStart === caret && area.selectionEnd === caret && schema.onEvent?.parameters[argument]) {
          const { parameters, description } = schema.onEvent;
          const signature = el('code', {}, 'script.on_event(', parameters.flatMap((p, i) => [i ? ', ' : '',
            el(i === argument ? 'strong' : 'span', { text: p.name + (p.optional ? '?' : '') })]), ')');
          const selected = parameters[argument];
          showHelp(schema.version, signature, [selected.type, selected.description || description].filter(Boolean).join(' — '));
        }
      }, kind === 'hover' ? 350 : 120);
    }

    let measuringContext;
    function offsetAtPointer(event) {
      const bounds = area.getBoundingClientRect();
      const style = getComputedStyle(area);
      const x = event.clientX - bounds.left - parseFloat(style.paddingLeft) + area.scrollLeft;
      const y = event.clientY - bounds.top - parseFloat(style.paddingTop) + area.scrollTop;
      const row = Math.floor(y / parseFloat(style.lineHeight));
      const lines = area.value.split('\n');
      if (x < 0 || row < 0 || row >= lines.length) return -1;
      measuringContext ??= document.createElement('canvas').getContext('2d');
      if (!measuringContext) return -1;
      measuringContext.font = `${style.fontSize} ${style.fontFamily}`;
      const tabWidth = measuringContext.measureText(' ').width * (parseFloat(style.tabSize) || 2);
      let offset = 0;
      for (let i = 0; i < row; i++) offset += lines[i].length + 1;
      let width = 0;
      for (const character of lines[row]) {
        width += character === '\t' ? tabWidth - width % tabWidth : measuringContext.measureText(character).width;
        if (x < width) return offset;
        offset += character.length;
      }
      return -1;
    }

    function dismiss() {
      request++;
      choice = null;
      hints.hidden = true;
    }

    function accept(name) {
      if (!choice || area.value !== choice.text || area.selectionStart !== choice.caret || area.selectionEnd !== choice.caret) {
        dismiss();
        return;
      }
      const { start, end } = choice.context;
      const caret = choice.caret;
      dismiss();
      area.setSelectionRange(start, end);
      if (!document.execCommand?.('insertText', false, name)) area.setSelectionRange(caret, caret);
    }

    function select(index) {
      choice.index = (index + choice.buttons.length) % choice.buttons.length;
      choice.buttons.forEach((button, i) => button.setAttribute('aria-selected', String(i === choice.index)));
      choice.buttons[choice.index].scrollIntoView({ block: 'nearest' });
      hints.firstElementChild.textContent = 'Factorio ' + choice.version + ' · ' + choice.names[choice.index];
    }

    async function complete() {
      dismiss();
      dismissHelp();
      const seq = request;
      const text = area.value;
      const caret = area.selectionStart;
      if (caret !== area.selectionEnd || text.length > HIGHLIGHT_LIMIT) return;
      const context = completionAt(text, caret);
      if (!context) return;
      const schema = await runtimeSchema();
      if (seq !== request || tab !== active || document.activeElement !== area || area.value !== text ||
          area.selectionStart !== caret || area.selectionEnd !== caret) return;
      const names = completionNames(schema, context);
      if (!names.length) {
        setStatus(tab, schema ? 'editor.completionEmpty' : 'editor.completionUnavailable');
        return;
      }
      const buttons = names.map(name => {
        const button = el('button', { type: 'button', tabindex: '-1', role: 'option', text: name });
        button.addEventListener('pointerdown', event => event.preventDefault());
        button.addEventListener('click', () => accept(name));
        return button;
      });
      choice = { text, caret, context, names, buttons, index: 0, version: schema.version };
      hints.replaceChildren(el('div', { class: 'editor-completion-title', role: 'status' }),
        el('div', { role: 'listbox', 'aria-label': 'Factorio API' }, ...buttons));
      hints.hidden = false;
      select(0);
    }

    area.addEventListener('input', () => { dismiss(); afterTextChange(tab); scheduleHelp('signature'); });
    area.addEventListener('blur', () => { dismiss(); dismissHelp(); });
    area.addEventListener('click', () => { dismiss(); scheduleHelp('signature'); });
    area.addEventListener('pointermove', event => { if (event.pointerType === 'mouse') scheduleHelp('hover', event); });
    area.addEventListener('pointerleave', dismissHelp);
    area.addEventListener('keyup', event => {
      if (!choice && !event.isComposing && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key))
        scheduleHelp('signature');
    });
    area.addEventListener('scroll', () => {
      dismissHelp();
      gutter.scrollTop = area.scrollTop;
      hl.scrollTop = area.scrollTop;
      hl.scrollLeft = area.scrollLeft;
    });
    area.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (!choice && !help.hidden && e.key === 'Escape') { e.preventDefault(); dismissHelp(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === 'Space' || e.key === ' ') &&
          tab.path.toLowerCase() === 'control.lua') {
        e.preventDefault();
        if (!e.repeat) void complete();
        return;
      }
      if (choice && ['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        if (e.key === 'Escape') dismiss();
        else if (e.key === 'Enter') accept(choice.names[choice.index]);
        else select(choice.index + (e.key === 'ArrowDown' ? 1 : -1));
        return;
      }
      dismiss();
      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && area.selectionStart === area.selectionEnd) {
        // A native editing command inserts text into the undo stack. setRangeText does not.
        // If unavailable, allow the browser to move focus instead.
        if (document.execCommand?.('insertText', false, '  ')) e.preventDefault();
      }
    });
    scheduleLint(tab, 0);
    return wrap;
  }

  // ------------------------------------------------------------ opening a file

  /** A message inside a tab; remembers its key so a language switch can retranslate it in place. */
  function viewerMsg(key, params = {}) {
    return el('div', { class: 'viewer-msg', 'data-tk': key, 'data-tp': JSON.stringify(params), text: t(key, params) });
  }

  function newTab(path) {
    const tab = {
      id: ++seq, path, modId: getModId(), kind: 'loading', etag: null, original: '', conflict: false, missing: false, closed: false,
      area: null, gutter: null, hl: null, wrap: null, lua: false, diags: [], diagLines: new Set(), diagCursor: -1,
      lintTimer: 0, lintSeq: 0, lintAbort: null, hlFrame: 0, statusSpec: null, bannerSpec: null, wasDirty: false,
      lastActive: 0, view: null, pending: null,
      pane: el('div', { class: 'editor-pane', role: 'tabpanel', 'data-testid': 'editor-pane', 'data-path': path, hidden: true }),
    };
    tab.tabEl = makeTabEl(tab);
    return tab;
  }

  /** Makes room for one more tab: closes the least recently used clean tab. Returns false when every tab has unsaved changes. */
  function makeRoom() {
    if (tabs.length < MAX_TABS) return true;
    const victim = tabs.filter((tab) => !isDirty(tab)).sort((a, b) => a.lastActive - b.lastActive)[0];
    if (!victim) return false;
    closeTab(victim, true);
    return true;
  }

  async function load(tab, { line, column, length, quiet = false } = {}) {
    const { path, modId } = tab;
    const extension = extensionOf(path);
    const url = fileUrl(path);
    const stale = () => tab.closed || modId !== getModId() || path !== tab.path;
    tab.pane.replaceChildren(viewerMsg('viewer.loading'));

    if (IMAGE_EXT.includes(extension) || AUDIO_EXT.includes(extension)) {
      const image = IMAGE_EXT.includes(extension);
      tab.kind = image ? 'image' : 'audio';
      const media = image ? el('img', { alt: path }) : el('audio', { controls: true });
      media.addEventListener('error', () => {
        if (!stale() && tab.pane.contains(media)) {
          tab.pane.replaceChildren(viewerMsg(image ? 'resources.noPreview' : 'resources.soundError'));
        }
      }, { once: true });
      tab.pane.replaceChildren(el('div', { class: image ? 'viewer-image' : 'viewer-msg' }, media));
      media.src = image ? `${url}&v=${Date.now()}` : url;
      return true;
    }

    try {
      const response = await fetch(url);
      if (!response.ok) {
        const error = new Error((await response.json().catch(() => ({}))).error || response.statusText);
        error.status = response.status;
        throw error;
      }
      if (stale()) return false;
      const text = await response.text();
      if (stale()) return false;
      const etag = response.headers.get('ETag');

      const unsupported = response.headers.get('X-FMS-Read-Only') === 'encoding';
      setBanner(tab, unsupported ? 'editor.encoding' : null);
      if (!unsupported && isEditable() && EDITABLE_EXT.includes(extension)) {
        if (!etag) throw new Error('Missing ETag');
        tab.kind = 'text';
        Object.assign(tab, { etag, conflict: false });
        tab.pane.replaceChildren(buildEditor(tab, text));
        tab.original = tab.area.value;
        updateEditorState(tab);
        if (tab === active) renderHeader();
        const jumpTo = tab.pending || (line ? { line, column, length } : null);
        tab.pending = null;
        if (jumpTo) requestAnimationFrame(() => { syncGutter(tab); if (tab === active) placeCaret(tab, jumpTo.line, jumpTo.column, jumpTo.length); });
        else requestAnimationFrame(() => syncGutter(tab));
        return true;
      }

      const lines = text.split(/\r?\n/);
      // Lua files get the same colours as in the editor; tokens are computed once and sliced per line.
      const colour = extension === 'lua' && text.length <= HIGHLIGHT_LIMIT;
      const tokens = colour ? tokenize(text) : [];
      const cursor = { ti: 0, mi: 0 };
      let offset = 0;
      const rows = [];
      for (let index = 0; index < Math.min(lines.length, READONLY_LINE_LIMIT); index++) {
        const content = lines[index];
        const cells = !content ? [' '] : colour ? highlightNodes(el, text, tokens, offset, offset + content.length, [], cursor) : [content];
        rows.push(el('div', { class: 'ln', 'data-line': index + 1 },
          el('span', { class: 'no', text: index + 1 }), el('span', { class: 'tx' }, cells)));
        offset += content.length + (text.startsWith('\r\n', offset + content.length) ? 2 : 1);
      }
      const code = el('div', { class: 'code' }, rows);
      tab.kind = 'readonly';
      tab.etag = etag;
      tab.original = text;
      tab.pane.replaceChildren(...[code, lines.length > READONLY_LINE_LIMIT ? viewerMsg('viewer.truncated', { shown: READONLY_LINE_LIMIT, total: lines.length }) : null].filter(Boolean));
      setStatus(tab, 'editor.readOnly');
      const jumpTo = tab.pending || (line ? { line } : null);
      tab.pending = null;
      if (jumpTo && tab === active) markReadonlyLine(tab, jumpTo.line);
      else if (jumpTo) tab.pendingMark = jumpTo.line;
      return true;
    } catch (error) {
      if (stale()) return false;
      if (quiet) return false;
      tab.kind = 'error';
      tab.pane.replaceChildren(viewerMsg('viewer.cannotShow', { message: error.message }));
      return false;
    }
  }

  /**
   * Opens `path` in a tab (or activates its tab) and optionally puts the caret at line/column, selecting `length` characters.
   * With `quiet` a file that cannot be loaded leaves no tab behind (used when restoring remembered tabs).
   * @returns {Promise<boolean>} whether the file is open afterwards
   */
  async function openFile(path, line, column, length, { quiet = false, activateTab = true } = {}) {
    if (typeof path !== 'string' || !path) return false;
    const existing = tabs.find((tab) => tab.path === path && tab.modId === getModId());
    if (existing) {
      if (activateTab) { if (parked) reveal(); activate(existing); }
      if (existing.kind === 'error') {
        existing.kind = 'loading';
        existing.loading = load(existing, { line, column, length });
        return existing.loading;
      }
      if (line) {
        if (existing.kind === 'loading') existing.pending = { line, column, length };
        else jump(existing, line, column, length);
      }
      return existing.kind === 'loading' ? existing.loading : true;
    }
    if (!makeRoom()) {
      if (active) setStatus(active, 'ui.tabs.limit', { max: MAX_TABS });
      return false;
    }

    const tab = newTab(path);
    tabs.push(tab);
    strip.append(tab.tabEl);
    body.append(tab.pane);
    showViewer();
    if (activateTab || !active) activate(tab); else updateAllTabEls();
    onChange();

    tab.loading = load(tab, { line, column, length, quiet });
    const ok = await tab.loading;
    if (!ok && !tab.closed && quiet) { closeTab(tab, true); return false; }
    if (tab.closed) return false;
    if (tab === active) renderHeader();
    if (tab.pendingMark && tab === active) { markReadonlyLine(tab, tab.pendingMark); tab.pendingMark = 0; }
    onChange();
    if (tab.checkAgain) { tab.checkAgain = false; void reloadFromDisk(tab); }
    return ok;
  }

  // ------------------------------------------------------------ saving and external changes

  async function save(tab = active, overwrite = false) {
    if (!tab || tab.closed || tab.unavailable || tab.kind !== 'text' || tab.saving || tab.modId !== getModId()) return;
    if (!overwrite && (!isDirty(tab) || tab.conflict || tab.missing)) return;
    const { modId, path } = tab;
    const content = tab.area.value;
    const stale = () => tab.closed || tab.unavailable || tab.path !== path || modId !== getModId();
    tab.saving = true;
    tab.readSeq = (tab.readSeq || 0) + 1;
    updateEditorState(tab);
    setStatus(tab, 'editor.saving');
    try {
      let etag = tab.etag;
      if (overwrite) {
        const response = await fetch(fileUrl(path));
        if (stale()) return;
        if (!response.ok && response.status !== 404) throw new Error(response.statusText || String(response.status));
        etag = response.ok ? response.headers.get('ETag') : null;
        if (response.ok && !etag) throw new Error('Missing ETag');
        // A second external edit requires a new decision, including delete/recreate.
        if (etag !== tab.diskTag) {
          showConflict(tab, etag);
          return;
        }
      } else if (!etag) throw new Error('Missing ETag');
      const result = await api(`/api/mods/${encodeURIComponent(modId)}/file?path=${encodeURIComponent(path)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...(etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }) },
        body: content,
      });
      if (stale()) return;
      if (!result?.etag) throw new Error('Missing ETag');
      tab.etag = result.etag;
      tab.original = content;
      tab.conflict = false;
      tab.missing = false;
      tab.diskTag = undefined;
      setBanner(tab, null);
      updateTabEl(tab);
      onSaved();
    } catch (error) {
      if (stale()) return;
      if (error.status === 409) showConflict(tab, error.body?.etag);
      else if (error.status === 428) {
        tab.checkAgain = true;
        setBanner(tab, 'editor.saveFailed', { message: error.message }, tab.conflict);
      }
      else setBanner(tab, 'editor.saveFailed', { message: error.message }, tab.conflict);
    } finally {
      tab.saving = false;
      if (!tab.closed) {
        updateEditorState(tab);
        if (tab.checkAgain) { tab.checkAgain = false; await reloadFromDisk(tab); }
      }
    }
  }

  async function overwriteWithMine(tab) {
    if (!tab?.conflict || tab.unavailable || tab.saving || !confirm(t(tab.missing ? 'editor.restoreConfirm' : 'editor.overwriteConfirm', { path: tab.path }))) return;
    await save(tab, true);
  }

  function showConflict(tab, tag) {
    tab.diskTag = tag;
    tab.missing = tag === null;
    tab.conflict = tab.kind === 'text';
    updateTabEl(tab);
    setBanner(tab, tab.missing ? 'editor.deleted' : 'editor.conflict', {}, tab.conflict);
    updateEditorState(tab);
  }

  async function reloadFromDisk(tab, force = false) {
    if (!tab || tab.closed || tab.modId !== getModId()) return;
    if (tab.unavailable && !isEditable()) return;
    if (tab.saving || tab.kind === 'loading') { tab.checkAgain = true; return; }
    const { path } = tab;
    const beforeReload = tab.area?.value;
    const seq = tab.readSeq = (tab.readSeq || 0) + 1;
    const stale = () => tab.closed || tab.readSeq !== seq || tab.modId !== getModId() || tab.path !== path;
    try {
      const response = await fetch(fileUrl(path));
      if (stale()) return;
      if (response.status === 404) {
        tab.unavailable = false;
        showConflict(tab, null);
        return;
      }
      if (!response.ok) throw new Error(response.statusText || String(response.status));
      const etag = response.headers.get('ETag');
      tab.unavailable = false;
      if (!force && etag && etag === tab.etag) {
        if (tab.bannerSpec?.key === 'editor.reloadFailed') setBanner(tab, null);
        if (tab.missing || tab.conflict) {
          tab.missing = tab.conflict = false;
          setBanner(tab, null);
          updateTabEl(tab);
          updateEditorState(tab);
        }
        return;
      }
      if (tab.kind !== 'text') {
        tab.missing = false;
        setBanner(tab, null);
        updateTabEl(tab);
        await load(tab);
        if (tab === active) renderHeader();
        return;
      }
      if (!etag) throw new Error('Missing ETag');
      if (response.headers.get('X-FMS-Read-Only') === 'encoding') {
        showConflict(tab, etag);
        setBanner(tab, 'editor.encoding');
        return;
      }
      if (!force && isDirty(tab)) { showConflict(tab, etag); return; }
      const text = await response.text();
      if (stale()) return;
      const { area } = tab;
      if (area.value !== beforeReload) {
        if (etag !== tab.etag) showConflict(tab, etag);
        return;
      }
      const { scrollTop, scrollLeft, selectionStart, selectionEnd, selectionDirection } = area;
      area.value = text;
      area.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
      area.scrollTop = scrollTop;
      area.scrollLeft = scrollLeft;
      tab.original = area.value;
      tab.etag = etag;
      tab.conflict = tab.missing = false;
      tab.diskTag = undefined;
      updateTabEl(tab);
      setBanner(tab, null);
      afterTextChange(tab);
      if (!force) setStatus(tab, 'editor.reloaded');
    } catch (error) {
      if (!stale() && (force || !tab.conflict)) setBanner(tab, 'editor.reloadFailed', { message: error.message }, tab.conflict);
    }
  }

  async function revert() {
    const tab = active;
    if (!tab?.area || tab.saving || (!isDirty(tab) && !tab.conflict)) return;
    if (tab.unavailable) return;
    if (isDirty(tab) && !confirm(tab.path + '\n\n' + t(tab.conflict ? 'editor.discardConfirm' : 'editor.revertConfirm'))) return;
    await reloadFromDisk(tab, true);
  }

  // ------------------------------------------------------------ events

  closeBtn.addEventListener('click', () => closeViewer());
  backBtn.addEventListener('click', () => park());
  saveBtn.addEventListener('click', () => save());
  revertBtn.addEventListener('click', revert);
  problemsBtn.addEventListener('click', () => {
    const tab = active;
    if (!tab?.diags.length) return;
    tab.diagCursor = (tab.diagCursor + 1) % tab.diags.length;
    goToDiagnostic(tab, tab.diagCursor);
  });

  const modalOpen = () => !!document.querySelector('dialog[open]') || !!document.querySelector('[data-modal-open="true"]');

  function cycle(delta) {
    if (tabs.length < 2 || !active) return;
    const next = tabs[(tabs.indexOf(active) + delta + tabs.length) % tabs.length];
    activate(next, !!next.area);
    if (!next.area) next.tabEl.focus();
  }

  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || viewer.hidden || !active || modalOpen()) return;
    if (!viewer.contains(e.target) && e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    if (key === 'Escape') { closeTab(active); return; }
    if (!mod || e.altKey) return;
    if ((e.code === 'KeyS' || key.toLowerCase() === 's') && !e.shiftKey && active?.kind === 'text') { e.preventDefault(); save(); return; }
    if ((e.code === 'KeyW' || key.toLowerCase() === 'w') && !e.shiftKey) { e.preventDefault(); closeTab(active); }
    else if (key === 'Tab') { e.preventDefault(); cycle(e.shiftKey ? -1 : 1); }
    else if (key === 'PageDown') { e.preventDefault(); cycle(1); }
    else if (key === 'PageUp') { e.preventDefault(); cycle(-1); }
  });

  document.addEventListener('selectionchange', () => {
    if (active?.area && document.activeElement === active.area) {
      if (active.diags.length) updateEditorState(active);
      else renderPosition();
    }
  });

  window.addEventListener('beforeunload', (e) => { if (anyDirty()) { e.preventDefault(); e.returnValue = ''; } });

  // ------------------------------------------------------------ public API

  function applyQuickFix(modId, path, issue) {
    const tab = active;
    if (!tab?.area || tab.modId !== modId || tab.path !== path || isDirty(tab) || tab.saving || tab.conflict) return false;
    const { area } = tab;
    const edit = quickFixEdit(area.value, issue);
    if (!edit) return false;
    const expected = area.value.slice(0, edit.start) + edit.value + area.value.slice(edit.end);
    area.focus();
    area.setSelectionRange(edit.start, edit.end);
    if (!document.execCommand?.('insertText', false, edit.value)) return false;
    if (area.value !== expected) return false;
    if (edit.caret !== undefined) area.setSelectionRange(edit.caret, edit.caret);
    return true;
  }

  return {
    openFile,
    applyQuickFix,
    closeViewer,
    closeActive: () => closeTab(active),
    closeTab: (path) => closeTab(tabs.find((tab) => tab.path === path)),
    closeAll: () => closeViewer(),
    save: () => save(active),
    activatePath: (path) => activate(tabs.find((tab) => tab.path === path)),
    hasDirty: anyDirty,
    count: () => tabs.length,
    paths: () => tabs.map((tab) => tab.path),
    activePath: () => active?.path ?? null,
    activeKind: () => active?.kind ?? null,
    canSave: () => !viewer.hidden && isDirty(active) && !active.conflict && !active.saving,
    isOpen: () => !viewer.hidden && tabs.length > 0,
    park,
    reveal,
    isParked: () => parked,
    focusActive: () => { if (active?.area) active.area.focus(); },
    /** Paths of the current mod's tabs with unsaved changes. */
    dirtyPaths: () => tabs.filter(isDirty).map((tab) => tab.path),

    /** A file or folder of the current mod was renamed / moved: tabs under `from` keep their state and follow it to `to`. */
    renamePath(from, to) {
      let changed = false;
      for (const tab of tabs) {
        if (tab.modId !== getModId()) continue;
        const next = tab.path === from ? to : tab.path.startsWith(`${from}/`) ? to + tab.path.slice(from.length) : null;
        if (next === null) continue;
        tab.path = next;
        if (tab.kind === 'loading') tab.loading = load(tab);
        tab.pane.dataset.path = next;
        tab.tabEl.dataset.path = next;
        tab.tabEl.setAttribute('title', next);
        tab.area?.setAttribute('aria-label', t('editor.ariaLabel', { path: next }));
        if (tab.area) { tab.lua = extensionOf(next) === 'lua'; scheduleHighlight(tab); scheduleLint(tab, 0); void reloadFromDisk(tab); }
        changed = true;
      }
      if (!changed) return;
      updateAllTabEls();
      renderHeader();
      onChange();
    },

    /** Closes the tabs of `path` and everything under it (a deleted file or folder) without asking; the caller confirms. */
    closePaths(path) {
      for (const tab of tabs.slice()) if (tab.path === path || tab.path.startsWith(`${path}/`)) closeTab(tab, true);
    },

    /** A file of the current mod changed on disk (change feed). */
    onFileChanged(modId, path) {
      if (modId !== getModId()) return;
      const tab = tabs.find((x) => x.path === path);
      if (tab) reloadFromDisk(tab);
    },

    onModUnavailable() {
      for (const tab of tabs) {
        tab.readSeq = (tab.readSeq || 0) + 1;
        tab.unavailable = tab.conflict = true;
        tab.missing = false;
        setBanner(tab, 'content.unavailable');
        updateTabEl(tab);
        updateEditorState(tab);
      }
    },

    /** The change feed lost events: look at every open file again. */
    onResync() {
      for (const tab of tabs.slice()) reloadFromDisk(tab);
    },

    /** The interface language changed: translated texts are redrawn in place; editors are never recreated. */
    retranslate() {
      updateAllTabEls();
      renderPosition();
      renderStatus();
      renderBanner();
      renderProblemsButton();
      for (const tab of tabs) {
        tab.area?.setAttribute('aria-label', t('editor.ariaLabel', { path: tab.path }));
        for (const node of tab.pane.querySelectorAll('[data-tk]')) {
          let params = {};
          try { params = JSON.parse(node.dataset.tp || '{}'); } catch { /* keep empty params */ }
          node.textContent = t(node.dataset.tk, params);
        }
      }
    },
  };
}
