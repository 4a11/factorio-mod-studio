import { t, getLanguage } from '/i18n.js';
import { canRetryUpload, recoveryRequest, outcomeKey } from '/upload-logic.js';

const tr = key => t('recovery.' + key);

export function openRecovery({ api, el, id, draft, hasUnsaved, current, refresh }) {
  const { simulated, create, name, version, archive, sha256 } = draft;
  const button = (text, onclick) => el('button', { type: 'button', text, onclick });
  let busy = false;
  const close = () => { if (!busy) dialog.close(); };
  const cancel = button(t('viewer.close'), close);
  const x = button('×', close);
  x.className = 'rel-close';
  x.setAttribute('aria-label', t('viewer.close'));
  const check = button(tr('check'), () => run('check'));
  check.className = 'primary';
  const retry = button(simulated ? tr('simulate') : tr('retry'), () => run('retry'));
  retry.className = 'primary';
  const discard = button(tr('discard'), () => {
    if (!busy && confirm(tr('discardPrompt'))) run('discard');
  });
  const result = el('div', { class: 'recover-result', role: 'status' });
  const key = el('input', { type: 'password', autocomplete: 'off', maxlength: 2048 });
  const keyRow = el('label', { class: 'up-input' }, t(create ? 'upload.publishKey' : 'upload.key'), key);
  const scenario = el('select', {}, ['absent', 'offline', 'different', 'present', 'matched'].map(value =>
    el('option', { value, text: tr('case.' + value) })));
  const info = el('dl');
  const field = (label, text) => info.append(el('dt', { text: label }), el('dd', {}, text));
  field(t('zip.file'), archive);
  field('SHA-256', el('code', { text: sha256 }));
  field(t('launch.profile'), [draft.profile, draft.gameVersion && 'Factorio ' + draft.gameVersion,
    new Date(draft.startedAt).toLocaleString(getLanguage())].filter(Boolean).join(' · '));
  const dialog = el('dialog', { class: 'release-dialog upload-dialog', 'aria-labelledby': 'recovery-title' },
    el('header', {}, el('h2', { id: 'recovery-title', text: tr('title') }), x),
    el('div', { class: 'rel-body' },
      el('p', { class: 'up-mode', text: simulated ? t('upload.demo') : tr('help') }),
      el('h3', { text: name + ' ' + version + ' · ' + t(create ? 'build.publish' : 'build.upload') }), info,
      simulated ? el('label', { class: 'up-input' }, t('upload.scenario'), scenario) : null,
      result, keyRow),
    el('footer', {}, discard, cancel, check, retry));
  function reset() {
    key.value = '';
    keyRow.hidden = retry.hidden = true;
    check.className = 'primary';
    result.replaceChildren();
  }
  function finish() {
    key.value = '';
    keyRow.hidden = check.hidden = retry.hidden = discard.hidden = true;
    if (simulated) scenario.parentElement.remove();
    cancel.focus();
  }
  function line(text, good = false) {
    result.append(el('strong', { text, class: good ? 'up-good' : '' }));
  }
  function show(data) {
    if (data.simulated !== simulated) { line(t('upload.uncertain')); return; }
    if (data.outcome) {
      const code = outcomeKey(data, simulated);
      const success = code === 'confirmed' || code === 'demoSuccess';
      line(t('upload.' + (create && code === 'denied' ? 'publishDenied' : code)), success);
      if (success) finish();
      return;
    }
    const state = data.state;
    const matched = state === 'matched' && data.pending === false;
    const available = state === (create ? 'noPage' : 'absent');
    const message = available ? 'absent' : state === 'noPage' ? 'pageMissing' : state === 'absent' ? 'taken' :
      matched ? 'matched' : ['different', 'present'].includes(state) ? state : 'unknown';
    line(tr(message), matched || available);
    if (!simulated && data.url && state !== 'noPage' && state !== 'unknown')
      result.append(el('a', { class: 'link', target: '_blank', rel: 'noopener noreferrer', href: data.url, text: data.url }));
    if (matched) { finish(); return; }
    if (data.integrity === 'missing' || data.integrity === 'invalid') line(t('zip.' + data.integrity));
    if (data.integrity === 'untested') line(tr('expired'));
    if (!canRetryUpload(draft, data)) return;
    if (data.changed !== false || hasUnsaved()) line(t('upload.changed'));
    if (create && data.listing) {
      const { category, license, sourceUrl, description } = data.listing;
      const fields = [category && t('upload.cat.' + category), license, sourceUrl, description].filter(Boolean);
      if (fields.length) result.append(el('details', { class: 'up-card up-archive' },
        el('summary', { text: t('build.publish') }), el('pre', { text: fields.join('\n') })));
    }
    result.append(el('p', { text: tr('sameZip') }));
    keyRow.hidden = simulated;
    retry.hidden = false;
    retry.disabled = !simulated;
    check.className = '';
    if (!simulated) key.focus();
  }
  async function run(action) {
    if (busy || !current()) { close(); return; }
    const body = recoveryRequest(draft, action, scenario.value, key.value);
    if (!body) return;
    reset();
    busy = check.disabled = x.disabled = cancel.disabled = scenario.disabled = discard.disabled = true;
    result.textContent = action === 'retry' ? t('upload.sending') : t('content.loading');
    try {
      const data = await api('/api/mods/' + encodeURIComponent(id) + '/upload/recovery', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      result.replaceChildren();
      if (action === 'discard') { dialog.close(); return; }
      show(data);
    } catch (error) {
      result.replaceChildren();
      const code = error?.body?.error;
      line(code === 'busy' ? t('build.busy') : code === 'journal' ? tr('journal') :
        code === 'stale' ? t('upload.stale') : action === 'retry' ? t('upload.uncertain') : tr('unknown'));
    } finally {
      busy = check.disabled = x.disabled = cancel.disabled = scenario.disabled = discard.disabled = false;
      if (check.hidden) cancel.focus();
      refresh();
    }
  }
  reset();
  key.addEventListener('input', () => { retry.disabled = !key.value.trim(); });
  scenario.addEventListener('change', reset);
  dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  dialog.addEventListener('close', () => { key.value = ''; dialog.remove(); }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  (simulated ? scenario : check).focus();
}
