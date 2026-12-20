import { t } from '/i18n.js';
import { parseNotes } from '/update-logic.js';
import { uploadRequest, outcomeKey, listingDraft } from '/upload-logic.js';

const tr = (key, params) => t('upload.' + key, params);

const licenseNames = {
  default_mit: 'MIT', default_gnugplv3: 'GNU GPLv3', default_gnulgplv3: 'GNU LGPLv3',
  default_mozilla2: 'Mozilla Public License 2.0', default_apache2: 'Apache License 2.0', default_unlicense: 'The Unlicense',
};

function pageDescription(el, text) {
  const view = el('div', { class: 'up-description', tabindex: '0', 'aria-label': t('dialog.description') });
  let list;
  for (const block of parseNotes(text)) {
    const parts = block.inline.map(p => {
      if (p.link !== undefined) return el('a', { text: p.link, href: p.href, target: '_blank', rel: 'noopener noreferrer' });
      if (p.strong !== undefined) return el('strong', { text: p.strong });
      if (p.em !== undefined) return el('em', { text: p.em });
      if (p.code !== undefined) return el('code', { text: p.code });
      return p.text;
    });
    if (block.type === 'item') {
      if (!list) { list = el('ul'); view.append(list); }
      list.append(el('li', {}, parts));
    } else {
      list = null;
      view.append(el(block.type === 'heading' ? 'h4' : 'p', {}, parts));
    }
  }
  return view;
}

function pageEditor(el, review) {
  const option = (value, text) => el('option', { value, text });
  const field = (label, node) => el('label', { class: 'up-input' }, label, node);
  const category = el('select', {}, option('', tr('omit')), review.categories.map(id => option(id, tr('cat.' + id))));
  const license = el('select', {}, option('', tr('omit')), review.licenses.map(id => option(id, licenseNames[id] || id)),
    option('custom', tr('custom')));
  const custom = el('input', { maxlength: 93, placeholder: '123' });
  const licenseId = field(tr('licenseId'), custom);
  licenseId.hidden = true;
  license.addEventListener('change', () => { licenseId.hidden = license.value !== 'custom'; });
  const description = el('textarea', { rows: 4, maxlength: 20000, placeholder: review.description || '' });
  const sourceUrl = el('input', { type: 'url', maxlength: 2048, placeholder: 'https://…', autocomplete: 'off' });
  const node = el('div', { class: 'up-editor' },
    el('div', { class: 'up-columns' }, field(t('release.category'), category), field(tr('license'), license)),
    licenseId, field(t('dialog.description') + ' · Markdown', description), field(tr('source'), sourceUrl));
  function read() {
    return listingDraft({ category: category.value, license: license.value, custom: custom.value,
      description: description.value, sourceUrl: sourceUrl.value });
  }
  function preview(listing) {
    const card = el('section', { class: 'up-card' }, el('h3', { text: review.title || review.name }),
      el('p', { class: 'muted', text: [review.name, review.version, review.author].filter(Boolean).join(' · ') }));
    if (review.description) card.append(el('p', { text: review.description }));
    const details = el('dl');
    const line = (label, value) => details.append(el('dt', { text: label }), el('dd', { text: value || tr('omit') }));
    line(t('release.category'), listing.category && tr('cat.' + listing.category));
    line(tr('license'), licenseNames[listing.license] || listing.license);
    if (listing.sourceUrl) line(tr('source'), listing.sourceUrl);
    card.append(details);
    if (listing.description) card.append(pageDescription(el, listing.description),
      el('details', { class: 'up-archive' }, el('summary', { text: 'Markdown' }), el('pre', { text: listing.description })));
    return card;
  }
  return { node, read, preview, category, source: sourceUrl, license: custom };
}

export async function openUpload({ api, el, id, packId, current, hasUnsaved, refresh }) {
  const path = '/api/mods/' + encodeURIComponent(id);
  const post = (suffix, body) => api(path + suffix, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let sending = false;
  const close = () => { if (!sending) dialog.close(); };
  const cancel = el('button', { type: 'button', text: t('dialog.cancel'), onclick: close });
  const x = el('button', { type: 'button', class: 'rel-close', 'aria-label': t('viewer.close'), text: '×', onclick: close });
  const status = el('p', { class: 'rel-status', role: 'status' });
  const content = el('div', { class: 'rel-body', text: t('content.loading') });
  const send = el('button', { type: 'button', class: 'primary', hidden: true, disabled: true });
  const dialog = el('dialog', { class: 'release-dialog upload-dialog', 'aria-labelledby': 'upload-title' },
    el('header', {}, el('h2', { id: 'upload-title', text: tr('choose') }), x),
    content, el('footer', {}, status, cancel, send));
  const key = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', maxlength: 2048 });
  dialog.addEventListener('cancel', e => { if (sending) e.preventDefault(); });
  dialog.addEventListener('close', () => { key.value = ''; dialog.remove(); }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  function problem(error, fallback) {
    const code = error?.body?.error;
    if (code === 'busy') return t('build.busy');
    if (code === 'pending') return t('recovery.help');
    if (code === 'journal') return t('recovery.journal');
    if (code === 'readOnly') return t('build.readonlyShort');
    if (error?.status === 403) return t('common.sessionExpired');
    return tr(['untested', 'denied', 'stale', 'occupied', 'taken', 'invalid.source', 'invalid.license'].includes(code) ? code : fallback);
  }
  let review;
  try { review = await post('/upload/preview', { packId }); }
  catch (error) { content.textContent = problem(error, 'stale'); return; }
  if (!dialog.open || !current()) { close(); return; }
  const { name, title, version, archive, sha256, simulated, confirmed, profile, gameVersion, save, ticks, warnings } = review;
  const label = (title || name) + ' ' + version;
  const destination = simulated ? el('strong', { text: name }) :
    el('a', { class: 'link', href: review.url, text: review.url, target: '_blank', rel: 'noopener noreferrer' });
  const info = el('dl');
  const field = (label, node) => info.append(el('dt', { text: label }), el('dd', {}, node));
  field(tr('destination'), destination);
  field(t('zip.file'), archive);
  field('SHA-256', el('code', { text: sha256 }));
  field(t('build.smoke'), el('strong', { class: 'up-good', text: t('zip.passed') }));
  field(t('launch.profile'), [profile, gameVersion && 'Factorio ' + gameVersion, save, ticks && t('build.ticks') + ' ' + ticks].filter(Boolean).join(' · '));
  field(t('overview.warnings'), String(warnings));
  const update = el('input', { type: 'radio', name: 'upload-mode', checked: true });
  const first = el('input', { type: 'radio', name: 'upload-mode', disabled: review.listed });
  const choice = el('fieldset', { class: 'rel-versions up-choice', 'aria-label': tr('choose') },
    el('label', {}, update, tr('title')), el('label', {}, first, t('build.publish')));
  const mode = el('p', { class: 'up-mode' });
  const editor = pageEditor(el, review);
  const heading = el('h3', { text: label });
  const warning = review.changed !== false || hasUnsaved() ? el('p', { class: 'build-superseded', text: tr('changed') }) : null;
  const back = el('button', { type: 'button', text: t('ui.viewer.back'), hidden: true });
  cancel.before(back);
  let listing = null;
  let control, input;
  function show() {
    const create = first.checked;
    const editing = create && !listing;
    key.value = '';
    status.textContent = '';
    status.classList.remove('rel-warn');
    dialog.querySelector('h2').textContent = listing ? t('build.publish') : tr('choose');
    mode.textContent = tr(simulated ? 'demo' : create ? 'publishLive' : 'live');
    content.replaceChildren();
    if (!listing && !confirmed) content.append(choice);
    content.append(mode, listing ? editor.preview(listing) : heading);
    if (editing) {
      content.append(el('p', { class: 'muted', text: tr('optional') }), editor.node);
      const details = el('details', { class: 'up-archive' }, el('summary', { text: archive + ' · ' + t('zip.passed') }), info);
      content.append(details);
    } else content.append(info);
    if (warning) content.append(warning);
    dialog.scrollTop = 0;
    back.hidden = !listing;
    if (confirmed) {
      status.textContent = tr(simulated ? 'demoSuccess' : 'confirmed');
      cancel.textContent = t('viewer.close');
      return;
    }
    send.hidden = false;
    if (editing) {
      send.textContent = tr('review');
      send.disabled = false;
      return;
    }
    const cases = create ? ['denied', 'taken', 'unavailable', 'rejected', 'uncertain', 'ok']
      : ['ok', 'denied', 'occupied', 'missing', 'uncertain'];
    control = simulated ? el('select', {}, cases.map(value =>
      el('option', { value, text: tr(value === 'ok' ? 'ok' : 'case.' + value) }))) : key;
    input = el('label', { class: 'up-input' }, tr(simulated ? 'scenario' : create ? 'publishKey' : 'key'), control);
    content.append(input);
    send.textContent = tr(simulated ? 'simulate' : create ? 'publishSend' : 'send', { mod: label });
    if (simulated) control.addEventListener('change', () => { status.textContent = ''; });
    validate();
  }
  function validate() { send.disabled = sending || (!simulated && !key.value.trim()); }
  key.addEventListener('input', validate);
  choice.addEventListener('change', event => { show(); event.target.focus(); });
  back.addEventListener('click', () => { listing = null; show(); editor.category.focus(); });
  show();
  if (!confirmed) update.focus();
  send.addEventListener('click', async () => {
    if (sending || !current()) { if (!sending) close(); return; }
    if (first.checked && !listing) {
      const draft = editor.read();
      if (draft.error) {
        status.textContent = tr('invalid.' + draft.error);
        status.classList.add('rel-warn');
        editor[draft.error].focus();
        return;
      }
      listing = draft.listing;
      show();
      control.focus({ preventScroll: true });
      return;
    }
    const body = uploadRequest(review, key.value, control.value, listing);
    if (!body) return;
    key.value = '';
    sending = choice.disabled = back.disabled = control.disabled = x.disabled = cancel.disabled = send.disabled = true;
    status.textContent = tr('sending');
    status.classList.remove('rel-warn');
    let success = false;
    let interrupted = false;
    try {
      const result = await post(listing ? '/publish' : '/upload', body);
      const code = outcomeKey(result, simulated);
      success = code === 'confirmed' || code === 'demoSuccess';
      interrupted = code === 'uncertain';
      status.textContent = tr(listing && code === 'denied' ? 'publishDenied' : code);
    } catch (error) {
      interrupted = !error?.status || error.status >= 500 || error.body?.error === 'pending';
      status.textContent = problem(error, 'uncertain');
    }
    finally {
      sending = back.disabled = control.disabled = x.disabled = cancel.disabled = false;
      status.classList.toggle('rel-warn', !success);
      if (success || interrupted) {
        if (interrupted) status.textContent += ' ' + t('recovery.help');
        input.remove();
        choice.remove();
        back.hidden = send.hidden = true;
        cancel.textContent = t('viewer.close');
        cancel.focus();
      } else {
        choice.disabled = false;
        validate();
        control.focus();
      }
      refresh();
    }
  });
}
