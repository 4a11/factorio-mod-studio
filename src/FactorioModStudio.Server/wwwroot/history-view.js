import { t, getLanguage, formatNumber } from '/i18n.js';
import { compareIssues, historyPair, historyState, modRows } from '/history-logic.js';

const tr = (key, params) => t('history.' + key, params);
const verdict = row => (row.upload?.simulated ? t('upload.scenario') + ' · ' : '') +
  (row.upload?.outcome === 'uncertain' ? t('upload.case.uncertain') : t('build.state.' + historyState(row)));
const duration = n => new Intl.NumberFormat(getLanguage(), {
  style: 'unit', unit: n < 1000 ? 'millisecond' : 'second', maximumFractionDigits: 2,
}).format(n < 1000 ? n : n / 1000);

export async function openHistory({ api, el, id, name, selected, kindLabel }) {
  const close = () => dialog.close();
  const status = el('p', { class: 'rel-status', role: 'status' });
  const body = el('div', { class: 'rel-body', text: t('content.loading') });
  const dialog = el('dialog', { class: 'release-dialog hist-dialog', 'aria-labelledby': 'hist-title' },
    el('header', {}, el('div', {}, el('h2', { id: 'hist-title', text: tr('title') }),
      el('p', { class: 'muted', text: name })),
      el('button', { type: 'button', class: 'rel-close', 'aria-label': t('viewer.close'), text: '×', onclick: close })),
    body, el('footer', {}, status, el('button', { type: 'button', text: t('viewer.close'), onclick: close })));
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  let data;
  try { data = await api('/api/mods/' + encodeURIComponent(id) + '/history'); }
  catch { body.textContent = t('build.historyError'); return; }
  if (!dialog.open) return;
  const { entries, limit, incomplete } = data;
  status.textContent = incomplete ? tr('partial') : tr('retained', { limit });
  status.classList.toggle('rel-warn', incomplete);
  if (!entries.length) { body.textContent = t('build.history.empty'); return; }

  const option = (value, text) => el('option', { value, text });
  const picker = (key, control) => el('label', {}, tr(key), control);
  const seconds = row => row.startedAt.slice(0, 19);
  const stamp = row => new Date(row.startedAt).toLocaleString(getLanguage(), {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
    fractionalSecondDigits: entries.some(other => other !== row && seconds(other) === seconds(row)) ? 3 : undefined,
  });
  const describe = row => [stamp(row), row.archive?.sha256 && 'ZIP ' + row.archive.sha256.slice(0, 8), row.modVersion && 'v' + row.modVersion, row.profile, verdict(row)].filter(Boolean).join(' · ');
  const rowOption = row => option(row.id, describe(row));
  const kinds = [...new Set(entries.map(row => row.kind))];
  const kind = el('select', { onchange: () => changeKind() }, kinds.map(key => option(key, kindLabel(key))));
  const left = el('select', { onchange: render });
  const right = el('select', { onchange: () => changeRight() });
  const summary = el('div', { class: 'hist-summary', 'aria-live': 'polite' });
  const report = el('div', { class: 'hist-report' });
  body.replaceChildren(el('div', { class: 'hist-select rel-fields' }, picker('kind', kind),
    picker('before', left), picker('after', right)), summary, report);

  const initial = entries.find(e => e.id === selected) ?? entries[0];
  kind.value = initial.kind;
  let rows;
  changeKind(initial.id);
  kind.focus();

  function changeKind(id) {
    rows = entries.filter(row => row.kind === kind.value);
    right.replaceChildren(...rows.map(rowOption));
    right.value = id ?? rows[0].id;
    changeRight();
  }
  function changeRight() {
    const { baseline, earlier } = historyPair(rows, right.value);
    left.replaceChildren(...(baseline ? earlier.map(rowOption) : [option('', tr('noEarlier'))]));
    left.disabled = !baseline;
    render();
  }

  function render() {
    const { later: b, baseline: a } = historyPair(rows, right.value, left.value);
    const diff = compareIssues(a, b);
    summary.hidden = !!b.upload;
    const counts = (label, amount, tone) => el(amount ? 'button' : 'span', {
      class: 'hist-chip ' + (amount ? tone : ''),
      onclick: amount ? () => {
        const detail = report.querySelector('[data-group="' + label + '"]');
        detail.open = true;
        detail.querySelector('summary').focus();
        detail.scrollIntoView({ block: 'nearest' });
      } : null,
    }, tr(label), el('b', { text: formatNumber(amount) }));
    summary.replaceChildren(...(diff ? [
      counts('added', diff.added.length, 'hist-bad'), counts('removed', diff.removed.length, 'hist-good'),
      counts('same', diff.unchanged.length, ''),
    ] : [el('span', { text: a ? tr('unknown') : tr('single') })]));
    const cells = el('tbody');
    const cell = (value, tag = 'td') => el(tag, { text: value ?? '—' });
    const row = (label, x, y, changed = a && x !== y) => {
      cells.append(el('tr', { class: changed ? 'hist-change' : '' }, el('th', { scope: 'row', text: label }),
        a ? cell(x) : null, cell(y)));
    };
    const field = (label, key, format = value => value) => {
      const read = record => record?.[key] == null ? null : format(record[key]);
      if (a?.[key] != null || b[key] != null) row(label, read(a), read(b));
    };
    row(tr('state'), a && verdict(a), verdict(b));
    if (b.upload) {
      const outcome = record => {
        if (!record?.upload) return null;
        const { simulated, outcome } = record.upload;
        if (record.kind === 'publish' && outcome === 'denied') return t('upload.publishDenied');
        return t('upload.' + (simulated && outcome === 'confirmed' ? 'demoSuccess' : outcome));
      };
      row(kindLabel(b.kind), outcome(a), outcome(b));
    }
    if (a?.archive || b.archive) {
      row(t('zip.file'), a?.archive?.name, b.archive?.name);
      row('SHA-256', a?.archive?.sha256, b.archive?.sha256);
    }
    field(t('release.versionLabel'), 'modVersion');
    field('Factorio', 'gameVersion');
    field(t('launch.profile'), 'profile');
    field(t('launch.save'), 'save');
    field(t('build.ticks'), 'ticks', n => formatNumber(n));
    field(t('build.seed'), 'seed');
    field(tr('duration'), 'durationMs', duration);
    if (!b.upload) {
      row(t('overview.errors'), a?.errors, b.errors);
      row(t('overview.warnings'), a?.warnings, b.warnings);
    }
    field(tr('reason'), 'failure');
    const mods = modRows(a, b);
    if (mods.length) {
      cells.append(el('tr', { class: 'hist-section' },
        el('th', { colspan: a ? 3 : 2, text: tr('mods') })));
      for (const mod of mods) row(mod.name, mod.from, mod.to, mod.changed);
    }
    const header = record => cell(stamp(record), 'th');
    report.replaceChildren(el('table', {}, el('thead', {}, el('tr', {},
      cell(kindLabel(b.kind), 'th'), a ? header(a) : null, header(b))), cells));

    function group(key, list, tone, collapsed = false) {
      if (!list.length) return;
      const title = el('summary', { text: tr(key) + ' · ' + list.length });
      report.append(el('details', { open: !collapsed, class: tone, 'data-group': key }, title,
        list.map(item => el('div', { class: 'hist-issue' },
          el('code', {}, el('b', { class: item.severity === 'error' ? 'hist-bad' : 'hist-warning',
            text: item.severity === 'error' ? '× ' : '⚠ ', 'aria-label': t(item.severity === 'error' ? 'overview.errors' : 'overview.warnings') }),
            [item.code, [item.file, item.line].filter(Boolean).join(':')].filter(Boolean).join(' · ')),
          el('span', { text: item.message })))));
    }
    if (diff) {
      group('added', diff.added, 'hist-bad');
      group('removed', diff.removed, 'hist-good');
      group('same', diff.unchanged, '', true);
    } else {
      if (a) group('before', a.issues, '');
      group('after', b.issues, '');
    }
    if (a?.truncated || b.truncated) report.append(el('p', { class: 'muted', text: tr('truncated') }));
  }
}
