import { t } from '/i18n.js';
import { draftKey, entryDiff } from '/release-logic.js';

const categories = ['Changes', 'Features', 'Bugfixes', 'Balancing', 'Graphics', 'Optimizations'];
const errors = new Set(['conflict', 'format', 'date', 'large', 'version', 'malformed', 'rollback', 'encoding', 'unchanged']);
const tr = (key, params) => t('release.' + key, params);

export async function openRelease({ api, el, id, name, current, hasUnsaved, refresh }) {
  const path = '/api/mods/' + encodeURIComponent(id) + '/release';
  const post = (action, data) => api(path + '/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const button = (text, onclick, props = {}) => el('button', { type: 'button', text, onclick, ...props });
  const status = el('p', { class: 'rel-status', role: 'status' });
  const close = button('×', finish, { class: 'rel-close', 'aria-label': t('viewer.close') });
  const cancel = button(t('dialog.cancel'), finish);
  const apply = button(tr('apply'), save, { class: 'primary', disabled: true, 'data-testid': 'release-apply' });
  const meta = el('p', { class: 'muted', text: name });
  const content = el('div', { class: 'rel-body' });
  const dialog = el('dialog', { class: 'release-dialog', 'aria-labelledby': 'release-title', 'data-testid': 'release-dialog' },
    el('header', {}, el('div', {}, el('h2', { id: 'release-title', text: tr('title') }), meta), close),
    content, el('footer', {}, status, cancel, apply));
  let timer, sequence = 0, pending = null, saving = false;
  function finish() { if (!saving) dialog.close(); }
  dialog.addEventListener('cancel', e => { if (saving) e.preventDefault(); });
  dialog.addEventListener('close', () => { clearTimeout(timer); sequence++; dialog.remove(); });
  // The main view is reattached on file events. Keep the modal, caret and notes outside that subtree.
  document.body.append(dialog);
  dialog.showModal();

  function message(key, warn = false) {
    status.textContent = key ? tr(key) : '';
    status.classList.toggle('rel-warn', warn);
  }
  function report(error) {
    const code = error?.body?.error;
    if (code === 'busy' || code === 'readOnly') {
      status.textContent = t(code === 'busy' ? 'build.busy' : 'build.readonlyShort');
      status.classList.add('rel-warn');
    } else message(errors.has(code) ? code : 'io', true);
  }
  if (hasUnsaved()) { message('unsaved', true); return; }

  let draft;
  try { draft = await api(path); }
  catch (error) { report(error); return; }
  if (!dialog.open || !current()) { finish(); return; }
  const describe = version => name + '  ·  ' + version + '   /   Factorio ' + (draft.factorioVersion ?? '—');
  meta.textContent = describe(draft.current);

  const drafts = new Map();
  let choice;
  const versions = el('fieldset', { class: 'rel-versions' }, el('legend', { text: tr('versionLabel') }));
  const date = el('input', { type: 'date', value: draft.today, oninput: update });
  const category = el('select', { onchange: update }, categories.map(text => el('option', { text, value: text })));
  const fields = el('div', { class: 'rel-fields' }, el('label', {}, tr('dateLabel'), date),
    el('label', {}, tr('category'), category));
  const help = el('span', { class: 'muted small', id: 'release-help' });
  const notes = el('textarea', { rows: 7, id: 'release-notes', 'aria-describedby': 'release-help',
    oninput: () => { drafts.set(draftKey(choice), notes.value); update(); } });
  const infoDiff = el('div', { class: 'rel-code' });
  const logDiff = el('div', { class: 'rel-code' });
  const file = (label, node) => el('section', { class: 'rel-file' }, el('strong', { text: label }), node);
  const editor = el('div', { class: 'rel-editor' }, fields,
    el('label', { for: notes.id, text: tr('notes') }), notes, help);
  const preview = el('div', { class: 'rel-preview' }, el('h3', { text: tr('preview') }),
    file('info.json', infoDiff), file('changelog.txt', logDiff));
  function line(sign, text) {
    return el('div', { class: 'rel-line', 'data-change': sign },
      el('span', { text: sign }), el('code', { text, class: /^-{99}$/.test(text) ? 'rel-rule' : '' }));
  }
  function showInfo() {
    const versionLine = value => '"version": ' + JSON.stringify(value);
    infoDiff.replaceChildren(...(draft.current === choice.version
      ? [line('', versionLine(draft.current))]
      : [line('-', versionLine(draft.current)), line('+', versionLine(choice.version))]));
  }
  function select(next) {
    choice = next;
    fields.hidden = next.existingBody != null;
    notes.classList.toggle('rel-raw', fields.hidden);
    notes.placeholder = fields.hidden ? '' : tr('example');
    notes.value = drafts.get(draftKey(next)) ?? next.existingBody ?? '';
    help.textContent = tr(fields.hidden ? 'existing' : 'hint');
    showInfo();
    update();
  }
  for (const [i, option] of draft.choices.entries()) {
    const input = el('input', { type: 'radio', name: 'release-version', value: option.kind, checked: i === 0,
      onchange: () => select(option) });
    versions.append(el('label', {}, input, el('span', { text: tr(option.kind) }), el('b', { text: option.version })));
  }
  content.append(versions, el('div', { class: 'rel-columns' }, editor, preview));
  select(draft.choices[0]);
  versions.querySelector('input:checked').focus();

  function update() {
    clearTimeout(timer);
    const ticket = ++sequence;
    pending = null;
    apply.disabled = true;
    message('local');
    logDiff.replaceChildren();
    if (!notes.value.trim()) {
      logDiff.append(line(fields.hidden ? '' : '+', 'Version: ' + choice.version));
      if (!fields.hidden) logDiff.append(line('+', 'Date: ' + date.value), line('+', '  ' + category.value + ':'));
      logDiff.append(el('p', { class: 'muted', text: tr('empty') }));
      return;
    }
    const request = { kind: choice.kind, revision: draft.revision, date: date.value, category: category.value, notes: notes.value };
    timer = setTimeout(async () => {
      try {
        const response = await post('preview', request);
        if (sequence !== ticket || !dialog.open) return;
        const rows = entryDiff(response.previousEntry, response.entry);
        // Bound DOM size for long entries without truncating the preview.
        const fragment = document.createDocumentFragment();
        for (let i = 0; i < rows.length;) {
          const sign = rows[i].sign;
          const block = [rows[i++].text];
          if (rows.length > 1000 && !/^-+$/.test(block[0])) {
            while (block.length < 200 && rows[i]?.sign === sign) block.push(rows[i++].text);
          }
          fragment.append(line(sign, block.join('\n')));
        }
        logDiff.replaceChildren(fragment);
        if (!response.infoChanged && !response.logChanged) { message('unchanged'); return; }
        if (hasUnsaved()) { message('unsaved', true); return; }
        pending = { ...request, preview: response.preview };
        apply.disabled = false;
      } catch (error) { if (ticket === sequence) report(error); }
    }, 140);
  }

  async function save() {
    if (!pending || saving) return;
    if (!current() || hasUnsaved()) { message('unsaved', true); return; }
    saving = true;
    content.inert = true;
    cancel.disabled = close.disabled = apply.disabled = true;
    try {
      const result = await post('apply', pending);
      meta.textContent = describe(result.version);
      content.replaceChildren(el('p', { class: 'rel-done', text: tr('saved', { version: result.version }) }));
      cancel.textContent = t('viewer.close');
      apply.hidden = true;
      status.textContent = '';
      refresh();
    } catch (error) {
      report(error);
      if (error.status !== 409 || error.body?.error === 'busy') apply.disabled = false;
    } finally {
      saving = false;
      cancel.disabled = close.disabled = content.inert = false;
      if (apply.hidden) cancel.focus();
    }
  }
}
