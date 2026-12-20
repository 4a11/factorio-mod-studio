// "Build" tab of the mod page: validate, pack, smoke-test and run a mod from the browser, with a live log.
//
// The browser only chooses a kind and a few numbers; the server decides which Factorio is started and with which arguments.
// Like the localisation view, this one owns a persistent DOM subtree (`element`) and keeps its state outside the DOM, so the host
// page can detach and re-attach it (it redraws the whole mod page on live updates) without losing the log.
// Everything that comes from the server or from a mod (log lines, messages, file names) is only set with textContent / attributes.
//
// Layout (the Files-tab style): a "Factorio" card (which game runs the mod, why, the picker and "Installations..."), the toolbar
// (actions, then the options of the smoke test and pack), then the recent jobs on the left and the chosen job on the right
// (state, verdict, problems, log); an empty state explains the four actions before the first job.
//
// "Install a missing Factorio": when no installation matches the mod's factorio_version, a button installs the headless server
// (Factorio without graphics: enough for smoke tests, not for playing) through /api/factorio/install; the installations dialog
// offers any branch. One install runs at a time for the whole studio, so its state lives outside the per-mod state.
// The full game (with graphics) can be installed the same way with a factorio.com account that owns Factorio: the dialog saves a
// username and token (the token is sent to the studio once and never comes back) or uses the account the game is signed in to.

import { sortIssues } from '/problems-logic.js';
import { displayState, replacedArchive, smokeInputs, gameActions, archiveStatus, archiveLocks } from '/build-logic.js';
import { t, getLanguage } from '/i18n.js';
import { openRelease } from '/release-view.js';
import { createLaunchPicker } from '/launch-view.js';
import { openHistory } from '/history-view.js';
import { canUpload } from '/upload-logic.js';
import { openUpload } from '/upload-view.js';
import { openRecovery } from '/recovery-view.js';

const POLL_MS = 500;
const INSTALL_POLL_MS = 700;
const MAX_POLL_DELAY_MS = 5000;
const MAX_LOG_LINES = 5000;
const MAX_TICKS = 216000;
const ISSUE_PREVIEW = 10; // problems shown under a job before "Show all"
const enc = encodeURIComponent;

const KINDS = ['validate', 'pack', 'smoke', 'run', 'try'];
const ACTIVE = new Set(['queued', 'running']);
const SOURCES = new Set(['cli', 'ui', 'env', 'config', 'auto']);
const MODES = new Set(['auto', 'manual', 'none']);
const STORE_PREFIX = 'fms.install.';

// The manual choice is a per-viewer convenience: storage may be missing or blocked, everything works without it.
const rememberedChoice = (modId) => { try { return localStorage.getItem(STORE_PREFIX + modId) || null; } catch { return null; } };
/** The installation chosen by hand in the Build tab for a mod, or null (automatic); other tabs that start the game use it too. */
export const chosenInstallation = (modId) => rememberedChoice(modId);
const rememberChoice = (modId, id) => {
  try { if (id) localStorage.setItem(STORE_PREFIX + modId, id); else localStorage.removeItem(STORE_PREFIX + modId); } catch { /* not essential */ }
};
const isActive = (entry) => !!entry && ACTIVE.has(entry.snap.state);

// CSI sequences (colours, cursor), OSC sequences (titles), other two-byte escapes, then stray control characters.
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[@-Z\\-_]/g;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;
export const cleanLine = (text) => String(text).replace(ANSI, '').replace(CONTROL, '');

/**
 * @param {{ api: (url: string, options?: object) => Promise<any>,
 *           el: (tag: string, props?: object, ...children: any[]) => HTMLElement,
 *           openFile: (path: string, line?: number) => void,
 *           modName: () => string | null, onPacked: Function, hasFile: Function, hasUnsaved: Function, modVersion: Function }} host
 */
export function createBuildView({ api, el, openFile, modName, onPacked, hasFile, hasUnsaved, modVersion }) {
  const s = {
    modId: null,
    editable: false,
    env: null, // { found, path, error, version, source, resolution } | 'checking' | 'failed'
    installs: [], // candidate installations offered in the picker
    manualId: null, // installation chosen by hand for this mod (null = automatic)
    history: [], // job snapshots without lines, newest first
    entries: new Map(), // jobId -> { snap, lines: [{n, text}], lastN, loaded, trimmed }
    shownId: null,
    runningId: null, // the active job of this mod that is being polled
    message: null, // { key, params } | { text } | null
    starting: false,
    cancelling: false,
    pollTimer: 0,
    pollFailures: 0,
    seq: 0, // bumped when the mod changes: answers for an older mod are dropped
    stick: true, // keep the log scrolled to the end
    renderedId: null,
    renderedN: 0,
    historySig: '',
    historyForce: false,
    historyRequest: 0,
    envRequest: 0,
    historyError: false,
  };

  // Other views (action bar, output panel, command palette) follow this view's state instead of polling the jobs API themselves.
  const listeners = new Set();
  const startedListeners = new Set();
  let notifyQueued = false;
  const notify = () => {
    if (notifyQueued) return;
    notifyQueued = true;
    queueMicrotask(() => {
      notifyQueued = false;
      for (const listener of [...listeners]) { try { listener(); } catch { /* a broken listener must not stop the others */ } }
    });
  };

  const labels = []; // [node, key]
  const refs = {};
  const label = (node, key) => { labels.push([node, key]); node.textContent = t(key); return node; };
  // A dump (the Prototypes tab's 'In the game' mode) has no button here but shows up in the history like the others.
  const kindLabel = (kind) => (KINDS.includes(kind) || ['dump', 'upload', 'publish'].includes(kind) ? t(`build.${kind}`) : String(kind));
  const actions = () => gameActions(s.env, s.installs, modVersion());
  const versionMismatch = () => s.env?.resolution?.mode === 'none' && !!s.env.resolution.modVersion && s.installs.some(i => i.version);
  const envReason = () => s.env === 'failed' ? 'build.envFailed' : versionMismatch() ? 'build.noMatch' : 'build.env.notFound';
  const shown = () => (s.shownId ? s.entries.get(s.shownId) ?? null : null);
  const activeNow = () => !!s.runningId && isActive(s.entries.get(s.runningId));

  // ------------------------------------------------------------ static structure

  const root = el('div', { class: 'build-panel', 'data-testid': 'build-panel' });

  refs.env = el('div', { class: 'build-env', 'data-testid': 'build-env', 'data-found': 'false', role: 'status' });
  refs.readonly = label(el('div', { class: 'files-readonly small', 'data-testid': 'build-readonly', role: 'note' }), 'build.readonly');

  refs.ticks = el('input', { type: 'number', id: 'build-ticks', 'data-testid': 'build-ticks', min: '1', max: String(MAX_TICKS), step: '1', value: '600', inputmode: 'numeric' });
  refs.seed = el('input', { type: 'number', id: 'build-seed', 'data-testid': 'build-seed', min: '-2147483648', max: '2147483647', step: '1', value: '1', inputmode: 'numeric' });
  for (const field of [refs.ticks, refs.seed]) {
    field.addEventListener('input', () => {
      field.removeAttribute('aria-invalid');
      field.setCustomValidity('');
      if (s.message?.key === 'build.error.ticks' || s.message?.key === 'build.error.seed') setMessage(null);
    });
  }
  refs.force = el('input', { type: 'checkbox', id: 'build-force', 'data-testid': 'build-force' });
  const field = (id, key, input) => el('div', { class: 'build-field' }, label(el('label', { for: id }), key), input);
  // The options belong to one action each: they sit in groups named after it.
  refs.smokeOptions = el('div', { class: 'build-option-group' },
    label(el('span', { class: 'build-option-title' }), 'build.options.smoke'),
    field('build-ticks', 'build.ticks', refs.ticks),
    field('build-seed', 'build.seed', refs.seed));
  const launch = createLaunchPicker({ api, el, current: () => s.modId, installation: () => s.manualId });
  refs.options = el('div', { class: 'files-viewbar build-options' }, launch.button, refs.smokeOptions,
    el('div', { class: 'build-option-group' }, label(el('span', { class: 'build-option-title' }), 'build.options.pack'),
      el('div', { class: 'build-field' }, refs.force, label(el('label', { for: 'build-force' }), 'build.force'))));

  const ICONS = { validate: '✓', pack: '▣', smoke: '▶', run: '▶', try: '⚡', cancel: '■' };
  const button = (kind, extra = {}) => {
    const node = el('button', { type: 'button', class: 'files-btn', 'data-testid': `build-${kind}`, ...extra },
      el('span', { class: 'files-btn-icon', 'aria-hidden': 'true', text: ICONS[kind] ?? '' }));
    node.append(label(el('span'), `build.${kind}`));
    return node;
  };
  refs.validate = button('validate');
  refs.pack = button('pack');
  refs.release = label(el('button', { type: 'button', class: 'files-btn build-release', 'data-testid': 'build-release',
    'aria-haspopup': 'dialog' }), 'release.open');
  refs.release.addEventListener('click', () => {
    const id = s.modId;
    openRelease({ api, el, id, name: modName(), hasUnsaved,
      current: () => s.modId === id && s.editable, refresh: onPacked });
  });
  refs.smoke = button('smoke');
  refs.run = button('run');
  refs.try = button('try');
  refs.cancel = button('cancel');
  refs.cancel.hidden = true;
  refs.validate.addEventListener('click', () => start('validate'));
  refs.pack.addEventListener('click', () => start('pack'));
  refs.smoke.addEventListener('click', () => start('smoke'));
  refs.run.addEventListener('click', () => start('run'));
  refs.try.addEventListener('click', () => start('try'));
  refs.cancel.addEventListener('click', cancel);
  const historyButton = label(el('button', { type: 'button', class: 'files-btn history-open',
    'aria-haspopup': 'dialog', 'data-testid': 'history-open',
    onclick: () => openHistory({ api, el, id: s.modId, name: modName(), selected: s.shownId, kindLabel }) }), 'history.open');
  refs.actions = el('div', { class: 'files-actions build-actions' }, refs.validate, refs.pack, refs.smoke, refs.run, refs.try,
    refs.cancel, historyButton, refs.release);

  refs.state = el('span', { class: 'build-state', 'data-testid': 'build-state', 'data-state': 'idle', role: 'status' });
  refs.message = el('span', { class: 'build-message', 'data-testid': 'build-message', role: 'alert' });
  refs.jobTitle = el('strong', { class: 'build-job-title', 'data-testid': 'build-job-title' });
  refs.jobTime = el('span', { class: 'muted small', 'data-testid': 'build-job-time' });
  refs.statusRow = el('div', { class: 'build-status' }, refs.jobTitle, refs.state, refs.jobTime, refs.message);

  refs.logText = document.createTextNode('');
  refs.log = el('pre', { class: 'build-log', 'data-testid': 'build-log', tabindex: '0', role: 'log' }, refs.logText);
  refs.log.addEventListener('scroll', () => { s.stick = refs.log.scrollTop + refs.log.clientHeight >= refs.log.scrollHeight - 12; });
  refs.truncated = label(el('p', { class: 'muted small' }), 'build.log.truncated');
  refs.truncated.hidden = true;

  refs.result = el('div', { class: 'build-result', 'data-testid': 'build-result' });
  refs.historyHeading = label(el('h3', { class: 'section build-jobs-heading' }), 'build.history.heading');
  refs.history = el('ul', { class: 'build-history', 'data-testid': 'build-history' });
  // Before the first job: what the four actions do, so the buttons need no long labels.
  refs.empty = el('div', { class: 'files-empty build-empty', 'data-testid': 'build-empty' },
    label(el('strong'), 'build.empty.title'),
    el('dl', { class: 'build-empty-list' },
      ...['validate', 'pack', 'smoke', 'run', 'try'].flatMap((kind) => [label(el('dt'), `build.${kind}`), label(el('dd', { class: 'muted' }), `build.empty.${kind}`)])));

  // Installation picker: "automatic" follows the mod's factorio_version, any other entry is a manual choice for the next jobs.
  refs.resolution = el('div', { class: 'small build-resolution', 'data-testid': 'build-resolution', 'data-mode': 'none', role: 'status' });
  refs.resolution.hidden = true;
  refs.installSelect = el('select', { id: 'build-install-select', 'data-testid': 'build-install-select' });
  refs.installManage = label(el('button', { type: 'button', 'data-testid': 'build-install-manage' }), 'build.install.manage');
  // Install a missing version: under the hint (for the mod's own version) and in the installations dialog (any branch).
  refs.getBox = el('div', { class: 'build-get', 'data-testid': 'build-get', role: 'status' });
  refs.getBox.hidden = true;
  refs.getSelect = el('select', { id: 'build-get-select', 'data-testid': 'build-get-select' });
  refs.getDialogBox = el('div', { class: 'build-get build-get-dialog', 'data-testid': 'build-get-dialog', role: 'status' });
  refs.picker = el('div', { class: 'build-install-picker' },
    label(el('label', { for: 'build-install-select' }), 'build.install.label'), refs.installSelect, refs.installManage);

  // Installations dialog: the list, "add" (a typed / pasted path or the built-in folder browser: the server lists directories only).
  refs.pathInput = el('input', { type: 'text', id: 'build-path-input', 'data-testid': 'build-path-input', maxlength: '1024', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off' });
  refs.pathInput.setAttribute('placeholder', t('build.path.placeholder'));
  refs.pathBrowse = label(el('button', { type: 'button', 'data-testid': 'build-path-browse', 'aria-expanded': 'false', 'aria-controls': 'build-path-browser' }), 'build.path.browse');
  refs.pathUp = label(el('button', { type: 'button', 'data-testid': 'build-path-up' }), 'build.path.up');
  refs.pathCurrent = el('span', { class: 'mono build-path-current', 'data-testid': 'build-path-current' });
  refs.pathList = el('ul', { class: 'build-path-list', 'data-testid': 'build-path-list' });
  refs.pathStatus = el('p', { class: 'muted small build-path-status', role: 'status' });
  refs.pathBrowser = el('div', { class: 'build-path-browser', id: 'build-path-browser', 'data-testid': 'build-path-browser' },
    el('div', { class: 'build-path-nav' }, refs.pathUp, refs.pathCurrent), refs.pathList, refs.pathStatus);
  refs.pathBrowser.hidden = true;
  refs.pathError = el('p', { class: 'build-path-error', 'data-testid': 'build-path-error', role: 'alert' });
  refs.pathHint = label(el('p', { class: 'muted small' }), 'build.path.hint');

  refs.instList = el('ul', { class: 'build-install-list', 'data-testid': 'build-install-list' });
  refs.instRescan = label(el('button', { type: 'button', 'data-testid': 'build-install-rescan' }), 'build.install.rescan');
  refs.instAdd = label(el('button', { type: 'button', 'data-testid': 'build-install-add', 'aria-expanded': 'false', 'aria-controls': 'build-install-add-form' }), 'build.install.add');
  refs.instLabel = el('input', { type: 'text', id: 'build-install-label', 'data-testid': 'build-install-label', maxlength: '80', autocomplete: 'off' });
  refs.instConfirm = label(el('button', { type: 'submit', class: 'primary', 'data-testid': 'build-install-add-confirm' }), 'build.install.addConfirm');
  refs.instAddCancel = label(el('button', { type: 'button', 'data-testid': 'build-install-add-cancel' }), 'build.install.addCancel');
  refs.instClose = label(el('button', { type: 'button', 'data-testid': 'build-install-close' }), 'build.install.close');
  refs.addForm = el('form', { id: 'build-install-add-form', class: 'build-install-add', novalidate: true, autocomplete: 'off' },
    label(el('label', { for: 'build-path-input' }), 'build.path.label'),
    el('div', { class: 'build-path-row' }, refs.pathInput, refs.pathBrowse),
    refs.pathHint, refs.pathBrowser,
    label(el('label', { for: 'build-install-label' }), 'build.install.labelField'), refs.instLabel,
    el('div', { class: 'nm-actions build-path-actions' }, refs.instAddCancel, refs.instConfirm));
  refs.addForm.hidden = true;
  refs.installDialog = el('dialog', { class: 'build-path-dialog build-install-dialog', 'data-testid': 'build-install-dialog', 'aria-labelledby': 'build-install-heading' },
    label(el('h2', { id: 'build-install-heading' }), 'build.install.title'),
    refs.instList,
    el('div', { class: 'nm-actions build-path-actions' }, refs.instRescan, refs.instAdd),
    refs.addForm, refs.pathError,
    label(el('h3', { class: 'section build-get-heading' }), 'build.get.heading'),
    refs.getDialogBox,
    el('div', { class: 'nm-actions build-path-actions' }, refs.instClose));

  // The "Factorio" card: which game runs the mod (and why), the picker, and what to install when none fits.
  refs.envCard = el('section', { class: 'build-card', 'data-testid': 'build-card', 'data-state': 'checking', 'aria-labelledby': 'build-card-title' },
    el('div', { class: 'build-card-head' }, label(el('h3', { id: 'build-card-title', class: 'build-card-title' }), 'build.card.title'), refs.env),
    refs.resolution, refs.picker);
  refs.installDetails = el('details', { class: 'build-install-details' },
    label(el('summary', { class: 'small' }), 'build.get.heading'), refs.getBox);
  refs.envCard.append(refs.installDetails);
  refs.toolbar = el('div', { class: 'files-toolbar build-toolbar' }, refs.actions, refs.options);
  let zip = null, zipRequest = 0, selectedPack = null, checkingZip = false;
  let recovery = null;
  const recoveryText = el('strong');
  const resume = label(el('button', { type: 'button', class: 'files-btn', 'aria-haspopup': 'dialog',
    onclick: () => {
      const id = s.modId;
      if (!recovery?.pending) return refreshZip();
      openRecovery({ api, el, id, draft: recovery, hasUnsaved, current: () => s.modId === id && s.editable,
        refresh: () => { if (s.modId === id) refreshZip(); } });
    } }), 'recovery.open');
  const recoveryCard = el('section', { class: 'build-card up-pending', hidden: true },
    el('div', {}, recoveryText, label(el('p', { class: 'small muted' }), 'recovery.help')), resume);
  const zipPicker = el('select', { onchange: () => { selectedPack = zipPicker.value; refreshZip(); } });
  const zipName = el('strong');
  const zipStatus = el('strong', { role: 'status' });
  const zipContext = el('span', { class: 'small muted' });
  const zipWarning = el('span', { class: 'build-superseded small' });
  const zipHint = el('div', { class: 'zip-hint small muted', hidden: true });
  const manager = document.querySelector('meta[name="fms-archive-manager"]')?.content;
  const revealKey = manager === 'explorer' ? 'zip.explorer' : manager === 'finder' ? 'zip.finder' : 'files.menu.reveal';
  const zipReveal = manager && label(el('button', { type: 'button', class: 'files-btn', 'data-testid': 'zip-reveal',
    onclick: () => revealZip(zip?.packId) }), revealKey);
  let revealing = false;
  async function revealZip(packId) {
    if (!packId || revealing || !s.modId) return;
    const seq = s.seq;
    revealing = true;
    try {
      await api('/api/mods/' + enc(s.modId) + '/archive/reveal?packId=' + enc(packId), { method: 'POST' });
    } catch (error) {
      if (seq !== s.seq) return;
      if (error.status === 404 || error.status === 409) {
        setMessage(error.status === 404 ? 'zip.missing' : 'zip.invalid');
        refreshZip();
      } else setMessage('files.revealFailed', { message: error.message });
    } finally { revealing = false; }
  }
  const zipHash = el('code', { class: 'small' });
  const hashDetails = el('details', {}, el('summary', { text: 'SHA-256' }), zipHash);
  const zipTest = label(el('button', { type: 'button', class: 'files-btn', 'data-testid': 'zip-test',
    onclick: () => { if (!zipTest.disabled && zip?.packId) start('smoke', 'build', zip.packId); } }), 'zip.test');
  const zipRefresh = label(el('button', { type: 'button', class: 'files-btn', onclick: () => refreshZip() }), 'zip.refresh');
  const upload = label(el('button', { type: 'button', class: 'files-btn', 'aria-haspopup': 'dialog',
    onclick: () => {
      const id = s.modId, packId = zip.packId;
      openUpload({ api, el, id, packId, hasUnsaved, current: () => s.modId === id && s.editable && zip?.packId === packId,
        refresh: () => { if (s.modId === id) refreshZip(); } });
    } }), 'upload.open');
  const zipCard = el('section', { class: 'build-card build-zip', hidden: true },
    el('div', { class: 'zip-line' }, el('div', { class: 'zip-identity' }, zipName, zipPicker,
      el('div', { class: 'zip-result' }, zipStatus, zipContext, hashDetails), zipWarning),
      el('div', { class: 'zip-buttons' }, zipReveal, zipRefresh, zipTest, upload)), zipHint);
  refs.jobs = el('aside', { class: 'build-jobs', 'data-testid': 'build-jobs' }, refs.historyHeading, refs.history);
  refs.logPanel = el('details', { class: 'build-log-panel' }, label(el('summary'), 'ui.bottom.output'), refs.log, refs.truncated);
  refs.logPanel.addEventListener('toggle', () => { if (refs.logPanel.open && s.stick) refs.log.scrollTop = refs.log.scrollHeight; });
  refs.job = el('section', { class: 'build-job', 'data-testid': 'build-job' }, refs.statusRow, refs.result, refs.logPanel);
  refs.main = el('div', { class: 'build-main' }, refs.jobs, el('div', { class: 'build-job-column' }, refs.empty, refs.job));
  refs.tip = label(el('p', { class: 'muted small files-tip' }), 'build.tip');
  refs.historyError = label(el('div', { class: 'build-message', role: 'alert' }), 'build.historyError');
  root.append(refs.readonly, refs.toolbar, refs.envCard, recoveryCard, zipCard, refs.historyError, refs.main, refs.tip, refs.installDialog);

  function renderZip() {
    recoveryCard.hidden = !s.editable || !recovery;
    if (recovery) {
      recoveryText.textContent = recovery.pending ? (recovery.simulated ? t('upload.scenario') + ' · ' : '') +
        t('recovery.title') + ' · ' + recovery.archive : t('recovery.journal');
      resume.textContent = recovery.pending ? t('recovery.open') : t('zip.refresh');
      resume.disabled = checkingZip || activeNow() || s.starting;
    }
    zipCard.hidden = !s.editable || !zip || (!zip.exists && !zip.incomplete);
    if (zipCard.hidden) return;
    const active = s.entries.get(s.runningId)?.snap;
    const running = !!active && active.kind === 'smoke' && active.archive?.packId === zip.packId;
    const status = archiveStatus(zip, running);
    const busy = activeNow() || s.starting || checkingZip;
    const multiple = zip.builds?.length > 1;
    zipName.hidden = multiple;
    zipName.textContent = zip.name ?? t('zip.file');
    zipPicker.hidden = !multiple;
    zipPicker.disabled = zipRefresh.disabled = busy;
    zipPicker.setAttribute('aria-label', t('zip.file'));
    const available = actions().smoke || (versionMismatch() && s.installs.length > 0);
    const gameReason = available ? null : !s.env || s.env === 'checking' ? 'build.env.checking' :
      s.env === 'failed' ? 'build.envFailed' : 'zip.needsGame';
    const locks = archiveLocks(status, { checking: checkingZip, busy, gameReason, recovery, publishable: canUpload(zip) });
    for (const [button, reason, hint] of [[zipTest, locks.test, 'zip.hint'], [upload, locks.publish, 'upload.choose']]) {
      button.disabled = !!reason;
      button.title = t(reason || hint);
      if (reason) button.setAttribute('aria-description', button.title);
      else button.removeAttribute('aria-description');
    }
    if (zipReveal) zipReveal.disabled = busy || !zip.packId || zip.integrity !== 'ok';
    zipRefresh.setAttribute('aria-busy', String(checkingZip));
    zipRefresh.textContent = t(checkingZip ? 'content.loading' : 'zip.refresh');
    zipHint.textContent = busy || status.disabled ? '' : [locks.test, locks.publish]
      .filter(key => key && key !== 'recovery.title').map(key => t(key)).join(' ');
    zipHint.hidden = !zipHint.textContent;
    hashDetails.hidden = !zip.sha256;
    zipHash.textContent = zip.sha256 || '';
    zipStatus.textContent = t(checkingZip ? 'content.loading' : status.key);
    zipStatus.dataset.tone = checkingZip ? '' : status.key === 'zip.passed' ? 'ok' :
      (status.disabled && !running) || zip.state === 'failed' && !running ? 'error' : '';
    zipContext.textContent = checkingZip || status.disabled ? '' : [
      zip.gameVersion && 'Factorio ' + zip.gameVersion, zip.profile,
      zip.startedAt && new Date(zip.startedAt).toLocaleString(getLanguage()),
    ].filter(Boolean).join(' · ');
    zipWarning.textContent = [!checkingZip && status.warning && t(status.warning), zip.incomplete && t('history.partial')].filter(Boolean).join(' ');
    zipWarning.hidden = !zipWarning.textContent;
  }

  async function refreshZip() {
    if (!s.modId || !s.editable) return;
    const ticket = ++zipRequest;
    const pending = api('/api/mods/' + enc(s.modId) + '/upload/recovery', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'status' }),
    }).catch(() => ({ error: true }));
    checkingZip = true;
    renderZip();
    let response;
    try {
      response = await api('/api/mods/' + enc(s.modId) + '/archive' + (selectedPack ? '?packId=' + enc(selectedPack) : ''));
    } catch (error) {
      if (ticket !== zipRequest) return;
      if (error?.status === 404 && selectedPack) { selectedPack = null; return refreshZip(); }
      response = { incomplete: true };
    }
    const result = await pending;
    if (ticket !== zipRequest) return;
    recovery = result.pending || result.error ? result : null;
    checkingZip = false;
    if (zip?.packId !== response.packId) hashDetails.open = false;
    zip = response;
    if (zip.builds?.length > 1) {
      zipPicker.replaceChildren(...zip.builds.map(b => el('option', { value: b.id,
        text: b.name + ' · ' + new Date(b.startedAt).toLocaleString(getLanguage()) + ' · ' + b.sha256.slice(0, 8) })));
      zipPicker.value = zip.packId;
    }
    renderZip();
  }
  window.addEventListener('focus', () => { if (root.isConnected && !activeNow() && !checkingZip) refreshZip(); });

  // ------------------------------------------------------------ rendering

  function setMessage(key, params) { s.message = key ? { key, params } : null; renderStatus(); }
  function setMessageText(text) { s.message = text ? { text } : null; renderStatus(); }

  const unknownVersion = () => t('build.install.unknownVersion');
  const installText = (install) => `${install.version || unknownVersion()} - ${install.label || install.path}`;

  function renderPicker() {
    const env = s.env && typeof s.env === 'object' ? s.env : null;
    const modVersion = env?.resolution?.modVersion ?? null;
    const signature = JSON.stringify([s.installs.map((i) => [i.id, i.version, i.label, i.path]), modVersion, s.manualId, getLanguage()]);
    if (signature === refs.installSelect.dataset.sig) return;
    refs.installSelect.dataset.sig = signature;
    const auto = el('option', { value: '', text: modVersion ? t('build.install.auto', { version: modVersion }) : t('build.install.autoAny') });
    const options = s.installs.map((install) => el('option', { value: install.id, 'data-version': install.version ?? '', text: installText(install) }));
    refs.installSelect.replaceChildren(auto, ...options);
    refs.installSelect.value = s.manualId && s.installs.some((i) => i.id === s.manualId) ? s.manualId : '';
  }

  function renderEnv() {
    const env = s.env;
    const found = !!env && typeof env === 'object' && env.found === true;
    refs.envCard.hidden = !s.editable;
    refs.env.dataset.found = found ? 'true' : 'false';
    refs.envCard.dataset.state = env === 'checking' || env === null ? 'checking' : found ? 'ok' : 'missing';
    renderPicker();
    renderResolution();
    if (env === 'checking' || env === null) { // nothing to report yet: no data-found until the answer is in
      delete refs.env.dataset.found;
      refs.env.hidden = false;
      refs.env.replaceChildren(el('span', { class: 'muted', text: t('build.env.checking') }));
      return;
    }
    refs.env.hidden = false;
    if (found) {
      const sourceKey = SOURCES.has(env.source) ? `build.path.source.${env.source}` : null;
      refs.env.replaceChildren(
        el('strong', { class: 'build-env-version', 'data-testid': 'build-env-version', text: env.version || unknownVersion() }),
        sourceKey ? el('span', { class: 'badge build-env-source', 'data-testid': 'build-env-source', 'data-source': env.source ?? '', text: t(sourceKey) }) : null,
        el('span', { class: 'mono muted build-env-path', title: env.path, text: env.path }));
      renderGet();
      return;
    }
    const mismatch = versionMismatch();
    const versions = [...new Set(s.installs.map(i => i.version).filter(Boolean))].join(', ');
    const hint = mismatch ? t('build.versions', { version: env.resolution.modVersion, installed: versions }) : t('build.env.hint');
    refs.env.replaceChildren(el('strong', { class: 'build-env-missing', text: t(envReason()) }),
      el('span', { class: 'small muted', text: hint }));
    renderGet();
  }

  function renderResolution() {
    const resolution = s.env && typeof s.env === 'object' ? s.env.resolution : null;
    const mode = resolution && MODES.has(resolution.mode) ? resolution.mode : null;
    refs.resolution.hidden = !mode || mode === 'none';
    if (!mode) { refs.resolution.dataset.mode = 'none'; refs.resolution.replaceChildren(); return; }
    refs.resolution.dataset.mode = mode;
    refs.resolution.replaceChildren(
      el('strong', { text: t(`build.install.mode.${mode}`) + ': ' }),
      el('span', { 'data-testid': 'build-resolution-reason', text: resolution.reason || '' }));
  }

  function renderStatus() {
    const entry = shown();
    const state = entry ? displayState(entry.snap) : 'idle';
    refs.state.dataset.state = state;
    refs.state.textContent = t(`build.state.${state}`);
    refs.jobTitle.textContent = entry ? kindLabel(entry.snap.kind) + (entry.snap.kind === 'smoke' && entry.snap.archive ? ' · ZIP' : '') : '';
    refs.jobTime.textContent = entry ? timeText(entry.snap.startedAt) : '';
    // Do not label an existing history as empty while loading a job.
    refs.empty.hidden = !!entry || s.history.length > 0 || s.historyError;
    refs.job.hidden = !entry && !s.message;
    refs.logPanel.hidden = !entry;
    if (entry && refs.logPanel.dataset.job !== entry.snap.id) {
      refs.logPanel.dataset.job = entry.snap.id;
      refs.logPanel.open = isActive(entry) || !entry.snap.result || entry.snap.state === 'failed';
    }
    let text = '';
    if (s.message) text = s.message.text ?? t(s.message.key, s.message.params);
    else if (entry?.snap.state === 'failed' && entry.snap.error &&
             !(entry.snap.result && entry.snap.error === 'validation errors')) text = entry.snap.error;
    refs.message.textContent = text;
    refs.message.hidden = text === '';
    notify();
  }

  function renderButtons() {
    const busy = activeNow() || s.starting;
    const game = actions();
    refs.options.hidden = !s.editable;
    refs.smokeOptions.hidden = !game.smoke;
    refs.force.disabled = busy || !s.editable;
    refs.ticks.disabled = refs.seed.disabled = busy || !s.editable || !game.smoke;
    refs.readonly.hidden = s.editable;

    const setDisabled = (node, disabled, reasonKey) => {
      node.disabled = disabled;
      if (disabled && reasonKey) node.setAttribute('title', t(reasonKey)); else node.removeAttribute('title');
    };
    setDisabled(refs.validate, busy);
    setDisabled(refs.pack, busy || !s.editable, !s.editable ? 'build.readonlyShort' : null);
    refs.release.hidden = !s.editable;
    refs.release.disabled = busy;
    launch.render(busy);
    for (const kind of ['smoke', 'run', 'try']) {
      const reason = !s.editable ? 'build.readonlyShort' : !game.smoke ? envReason() :
        game.headless ? 'build.game.runNeedsGame' : 'build.tryOld';
      setDisabled(refs[kind], busy || !s.editable || !game[kind], game[kind] && s.editable ? null : reason);
    }
    if (!refs.try.disabled) refs.try.setAttribute('title', t('build.tryTitle'));
    refs.cancel.hidden = !activeNow();
    refs.cancel.disabled = s.cancelling;
    renderZip();
    notify();
  }

  function appendLog(chunk) {
    if (chunk) refs.logText.appendData(chunk);
  }

  function renderLog(forceFull = false) {
    const entry = shown();
    if (!entry) {
      refs.logText.data = '';
      s.renderedId = null;
      s.renderedN = 0;
      refs.truncated.hidden = true;
      return;
    }

    const changed = s.renderedId !== entry.snap.id;
    if (changed) s.stick = true;
    const top = refs.log.scrollTop;

    if (forceFull || changed || entry.trimmed) {
      refs.logText.data = entry.lines.map((l) => l.text).join('\n');
      entry.trimmed = false;
      s.renderedId = entry.snap.id;
      s.renderedN = entry.lastN;
    } else if (entry.lastN > s.renderedN) {
      const fresh = entry.lines.filter((l) => l.n > s.renderedN);
      appendLog((refs.logText.length > 0 ? '\n' : '') + fresh.map((l) => l.text).join('\n'));
      s.renderedN = entry.lastN;
    }
    refs.truncated.hidden = !(entry.snap.truncated || entry.lines.length >= MAX_LOG_LINES);
    if (s.stick) refs.log.scrollTop = refs.log.scrollHeight;
    else refs.log.scrollTop = top;
    notify();
  }

  const issueRow = (issue, options = {}) => {
    const file = typeof issue.file === 'string' && issue.file ? issue.file : null;
    const line = Number.isInteger(issue.line) ? issue.line : null;
    const open = file && hasFile(file) && options.canOpen !== false;
    const where = file ? (line ? `${file}:${line}` : file) : null;
    const row = el('li', {
      class: 'build-issue' + (open ? ' clickable' : ''),
      'data-testid': 'build-issue',
      'data-severity': issue.severity,
      'data-code': issue.code ?? '',
      onclick: open ? () => openFile(file, line ?? undefined) : null,
    },
    el('span', { class: `badge ${issue.severity}`, text: t(`severity.${issue.severity}`) === `severity.${issue.severity}` ? issue.severity : t(`severity.${issue.severity}`) }),
    issue.code ? el('span', { class: 'mono', text: issue.code }) : null,
    el('span', { class: 'build-issue-text', text: issue.message }),
    where ? (open ? el('button', { class: 'link mono', type: 'button', text: where }) : el('span', { class: 'muted mono', text: where, title: t('problems.missingFile') })) : null);
    return row;
  };

  function renderResult() {
    const entry = shown();
    refs.result.replaceChildren();
    if (!entry || ACTIVE.has(entry.snap.state)) return;
    const { snap } = entry;
    const result = snap.result;
    const nodes = [];
    if (snap.kind === 'smoke' && snap.archive)
      refs.result.append(el('p', { class: 'small mono', text: snap.archive.name + ' · SHA-256 ' + snap.archive.sha256 }));

    if (snap.state === 'cancelled') {
      // A cancelled smoke job can carry partial diagnostics, but it has no pass/fail verdict.
      refs.result.append(el('p', { class: 'muted', text: t('build.result.cancelled') }));
      if (result?.diagnostics?.length) refs.result.append(...gameLog(result));
      return;
    }

    if (result && snap.kind === 'validate') {
      nodes.push(el('p', { class: 'build-verdict', 'data-ok': result.errors === 0 ? 'true' : 'false', text: t('build.result.validate', { errors: result.errors, warnings: result.warnings, infos: result.infos }) }));
      nodes.push(issueList(result.issues));
    } else if (result && snap.kind === 'pack') {
      if (result.success) {
        nodes.push(el('p', { class: 'build-verdict', 'data-ok': displayState(snap) === 'withErrors' ? 'warning' : 'true', text: t('build.result.packed', { archive: result.archive, files: result.fileCount, size: sizeText(result.bytes) }) }));
        if (replacedArchive(snap, s.history)) {
          nodes.push(el('p', { class: 'small build-superseded', text: t('build.replaced') }));
        } else if (manager && snap.archive?.packId) {
          nodes.push(el('p', {}, el('button', { type: 'button', class: 'files-btn', 'data-testid': 'build-reveal',
            text: t(revealKey), title: result.archive, onclick: () => revealZip(snap.archive.packId) })));
        } else if (!manager && result.downloadUrl) {
          const href = result.downloadUrl + (snap.archive ? '?sha256=' + enc(snap.archive.sha256) : '');
          nodes.push(el('p', {}, el('a', { class: 'link', 'data-testid': 'build-download', href, download: result.archive || '', text: t('build.result.download', { archive: result.archive }) })));
        }
      } else {
        nodes.push(el('p', { class: 'build-verdict', 'data-ok': 'false', text: t('build.result.notPacked') }));
      }
      if (result.issues?.length) {
        const counts = { errors: 0, warnings: 0, infos: 0 };
        for (const issue of result.issues) {
          if (issue.severity === 'error') counts.errors++;
          if (issue.severity === 'warning') counts.warnings++;
          if (issue.severity === 'info') counts.infos++;
        }
        nodes.push(el('p', { class: 'small', text: t('build.result.validate', counts) }), issueList(result.issues));
      }
    } else if (result && snap.kind === 'smoke') {
      nodes.push(el('p', {
        class: 'build-verdict', 'data-testid': 'build-verdict', 'data-ok': result.passed ? 'true' : 'false',
        text: result.passed ? t('build.result.smokePassed') : t('build.result.smokeFailed', { reason: result.failureReason || '' }),
      }));
      nodes.push(...gameLog(result));
    } else if (result && (snap.kind === 'run' || snap.kind === 'try')) {
      nodes.push(el('p', { class: 'build-verdict', 'data-ok': displayState(snap) === 'withErrors' ? 'warning' : result.exitCode === 0 ? 'true' : 'false', 'data-testid': 'build-exit-code', text: t('build.result.runExit', { code: result.exitCode }) }));
      if (Array.isArray(result.diagnostics)) nodes.push(...gameLog(result));
    } else if (result && snap.kind === 'dump') {
      nodes.push(el('p', { class: 'build-verdict', 'data-ok': snap.state === 'succeeded' ? 'true' : 'false', 'data-testid': 'build-dump',
        text: snap.state === 'succeeded' ? t('build.result.dump', { added: result.added, changed: result.changed, removed: result.removed }) : snap.error || '' }));
      if (Array.isArray(result.diagnostics) && result.diagnostics.length) nodes.push(...gameLog({ ...result, warningCount: 0 }));
    }

    refs.result.append(...nodes);
  }

  /** What the game's log said (smoke test output, or factorio-current.log after a run): the counts and every message. */
  function gameLog(result) {
    const issues = gameIssuesOf(result);
    return [
      el('p', { class: 'muted small', text: t('build.result.smokeCounts', { errors: result.errorCount ?? 0, warnings: result.warningCount ?? 0 }) }),
      ...(issues.length ? [issueRows(issues)] : []),
    ];
  }

  /** Log diagnostics as issues; a location is kept only when it is a file of this mod (it can be opened). */
  function gameIssuesOf(result) {
    const own = modName();
    return (Array.isArray(result?.diagnostics) ? result.diagnostics : []).map((d) => ({
      severity: d.severity, code: d.category || 'game', message: d.message,
      file: d.file && d.mod && d.mod === own ? d.file : null, line: d.line,
    }));
  }

  /** The first ISSUE_PREVIEW problems and "Show all N": a long validation report would push the log off the screen. */
  function issueList(issues) {
    if (!Array.isArray(issues) || issues.length === 0) return el('p', { class: 'muted', text: t('build.result.noIssues') });
    return issueRows(issues);
  }

  function issueRows(issues) {
    const ordered = sortIssues(issues);
    const list = el('ul', { class: 'build-issues' }, ordered.slice(0, ISSUE_PREVIEW).map(issue => issueRow(issue)));
    if (issues.length <= ISSUE_PREVIEW) return list;
    const more = el('button', { type: 'button', class: 'linklike small build-issues-more', 'data-testid': 'build-issues-more',
      text: t('build.result.showAll', { n: issues.length }) });
    more.addEventListener('click', () => { list.replaceChildren(...ordered.map(issue => issueRow(issue))); more.remove(); });
    return el('div', { class: 'build-issues-box' }, list, more);
  }

  function sizeText(bytes) {
    if (!Number.isFinite(bytes)) return '?';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
  }

  function timeText(iso) {
    if (!iso) return '';
    try { return new Date(iso).toLocaleTimeString(getLanguage()); } catch { return String(iso); }
  }

  function renderHistory() {
    refs.historyError.hidden = !s.historyError;
    refs.jobs.hidden = s.history.length === 0; // the empty state on the right says it all
    const signature = s.history.map((job) => `${job.id}:${(s.entries.get(job.id) ?? job).snap?.state ?? job.state}`).join('|') + `#${s.shownId}`;
    if (signature === s.historySig && !s.historyForce) return;
    notify();
    s.historySig = signature;
    s.historyForce = false;
    if (!s.history.length) { refs.history.replaceChildren(el('li', { class: 'muted', text: t('build.history.empty') })); return; }
    refs.history.replaceChildren(...s.history.map((job) => {
      const entry = s.entries.get(job.id);
      const state = displayState(entry?.snap ?? job);
      const time = timeText(job.startedAt);
      return el('li', {
        class: 'build-history-item' + (job.id === s.shownId ? ' current' : ''),
        'data-testid': 'build-history-item', 'data-job-id': job.id, 'data-kind': job.kind, 'data-state': state,
        'aria-current': job.id === s.shownId ? 'true' : null,
        onclick: () => select(job.id),
      }, el('button', { type: 'button', class: 'build-history-button' },
        el('span', { class: `build-history-dot ${state}`, 'aria-hidden': 'true' }),
        el('span', { class: 'build-history-kind', text: job.kind === 'smoke' && job.archive ? t('zip.test') : kindLabel(job.kind) }),
        el('span', { class: 'muted small build-history-time', text: time }),
        el('span', { class: `build-history-state ${state}`, text: t(`build.state.${state}`) })));
    }));
  }

  function renderAll() {
    s.historyForce = true;
    renderEnv();
    renderGet();
    renderButtons();
    renderStatus();
    renderLog(true);
    renderResult();
    renderHistory();
  }

  // ------------------------------------------------------------ data

  function remember(snap, started = false) {
    let entry = s.entries.get(snap.id);
    // A small ZIP may already be finished in the POST response. Opening history is not a new build.
    if ((started || s.runningId === snap.id) && snap.kind === 'pack' && snap.state === 'succeeded' &&
        entry?.snap.state !== 'succeeded') onPacked?.();
    if (!entry) {
      entry = { snap, lines: [], lastN: 0, loaded: false, trimmed: false };
      s.entries.set(snap.id, entry);
    }
    const { lines, ...rest } = snap;
    entry.snap = { ...entry.snap, ...rest };
    if (Array.isArray(lines)) {
      entry.loaded = true;
      for (const line of lines) {
        if (line.n <= entry.lastN) continue;
        entry.lines.push({ n: line.n, text: cleanLine(line.text) });
        entry.lastN = line.n;
      }
      if (entry.lines.length > MAX_LOG_LINES) {
        entry.lines.splice(0, entry.lines.length - MAX_LOG_LINES);
        entry.trimmed = true;
      }
    }
    return entry;
  }

  // ------------------------------------------------------------ Factorio location dialog

  const pathState = { pending: false, seq: 0, dir: null, parent: null, separator: '/' };

  /** Typed or pasted: trim, and drop one pair of quotes ("C:\Games\Factorio" copied from Explorer). */
  const normalizePath = (value) => {
    let text = String(value ?? '').trim();
    if (text.length >= 2 && ((text[0] === '"' && text.at(-1) === '"') || (text[0] === "'" && text.at(-1) === "'"))) text = text.slice(1, -1).trim();
    return text;
  };

  const joinPath = (dir, name, separator) => (dir === '' ? name : dir.endsWith('/') || dir.endsWith('\\') ? dir + name : dir + separator + name);
  const parentOfText = (text) => {
    const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
    return cut <= 0 ? '' : text.slice(0, cut + (/^[A-Za-z]:$/.test(text.slice(0, cut)) ? 1 : 0));
  };

  function renderPathButtons() {
    refs.instConfirm.disabled = pathState.pending || normalizePath(refs.pathInput.value) === '';
    refs.instRescan.disabled = pathState.pending;
    refs.pathUp.disabled = pathState.pending || pathState.dir === null || pathState.dir === '';
  }

  function setPathError(text) {
    refs.pathError.textContent = text || '';
    refs.pathError.hidden = !text;
  }

  function renderListing(listing) {
    pathState.dir = listing.path;
    pathState.parent = typeof listing.parent === 'string' ? listing.parent : '';  // a drive / filesystem root: Up leads to the roots view
    pathState.separator = listing.separator === '\\' ? '\\' : '/';
    refs.pathCurrent.textContent = listing.path === '' ? t('build.path.roots') : listing.path;
    refs.pathCurrent.dataset.path = listing.path;
    const rows = [];
    for (const entry of Array.isArray(listing.entries) ? listing.entries : []) {
      if (!entry || typeof entry.name !== 'string' || (entry.type !== 'dir' && entry.type !== 'file')) continue;
      const row = el('button', {
        type: 'button', class: 'build-path-entry', 'data-testid': 'build-path-entry',
        'data-name': entry.name, 'data-type': entry.type, 'data-factorio': entry.factorio === true ? 'true' : 'false',
        title: entry.type === 'dir' ? t('build.path.dir') : t('build.path.exe'),
      });
      row.append(el('span', { class: 'build-path-entry-name', text: entry.name }));
      row.addEventListener('click', () => chooseEntry(entry));
      rows.push(el('li', {}, row));
    }
    refs.pathList.replaceChildren(...rows);
    refs.pathList.scrollTop = 0;
    refs.pathStatus.textContent = listing.truncated ? t('build.path.truncated') : rows.length === 0 ? t('build.path.empty') : '';
    renderPathButtons();
  }

  /** @returns {Promise<boolean>} whether the listing was shown. With `quiet`, a failure is not reported (used to find a start folder). */
  async function listDir(path, quiet = false) {
    const seq = ++pathState.seq;
    pathState.pending = true;
    refs.pathStatus.textContent = t('build.path.loading');
    renderPathButtons();
    try {
      const listing = await api(`/api/fs/list?path=${enc(path)}`);
      if (seq !== pathState.seq) return false;
      pathState.pending = false;
      setPathError('');
      renderListing(listing);
      return true;
    } catch (error) {
      if (seq !== pathState.seq) return false;
      pathState.pending = false;
      refs.pathStatus.textContent = '';
      if (!quiet) setPathError(t('build.path.listError', { message: error.message }));
      renderPathButtons();
      return false;
    }
  }

  function chooseEntry(entry) {
    if (pathState.pending || pathState.dir === null) return;
    const full = joinPath(pathState.dir, entry.name, pathState.separator);
    if (entry.type === 'dir') {
      refs.pathInput.value = full;
      listDir(full);
    } else if (entry.factorio === true) {
      refs.pathInput.value = full;
      setPathError('');
      for (const row of refs.pathList.children) row.firstChild.classList.toggle('selected', row.firstChild.dataset.name === entry.name);
      renderPathButtons();
    }
  }

  async function openBrowser() {
    refs.pathBrowser.hidden = false;
    refs.pathBrowse.setAttribute('aria-expanded', 'true');
    const typed = normalizePath(refs.pathInput.value);
    // Start in the typed folder, else the folder that holds it (a typed executable), else the list of drives / roots.
    if (typed !== '' && (await listDir(typed, true))) return;
    if (typed !== '' && (await listDir(parentOfText(typed), true))) return;
    await listDir('');
  }

  function closeBrowser() {
    refs.pathBrowser.hidden = true;
    refs.pathBrowse.setAttribute('aria-expanded', 'false');
    pathState.seq++;
    pathState.pending = false;
  }

  // ------------------------------------------------------------ installations dialog and picker

  const inst = { list: [], invalid: [], loaded: false };

  function installRow(item, invalid) {
    const sources = invalid ? ['ui'] : (Array.isArray(item.sources) ? item.sources.filter((x) => SOURCES.has(x)) : []);
    const name = item.label || null;
    const row = el('li', {
      class: 'build-install-item' + (invalid ? ' invalid' : ''), 'data-testid': 'build-install-row',
      'data-id': item.id ?? '', 'data-version': invalid ? '' : (item.version ?? ''), 'data-source': sources.join(' '),
      'data-invalid': invalid ? 'true' : null,
    });
    const head = el('div', { class: 'build-install-head' },
      el('strong', { text: invalid ? t('build.install.missing') : (item.version || unknownVersion()) }),
      name ? el('span', { class: 'build-install-name', text: name }) : null,
      ...sources.map((source) => el('span', { class: 'badge', 'data-source': source, text: t(`build.path.source.${source}`) })),
      !invalid && item.headless === true ? el('span', { class: 'badge build-get-badge', title: t('build.get.why'), text: t('build.get.headlessBadge') }) : null,
      !invalid && item.managedGame === true ? el('span', { class: 'badge build-get-badge', text: t('build.game.badge') }) : null);
    const body = el('div', { class: 'build-install-body' }, head, el('div', { class: 'mono build-install-path', text: item.path }),
      invalid && item.error ? el('div', { class: 'small build-install-problem', text: item.error }) : null);
    const managed = !invalid && (item.headless === true || item.managedGame === true);
    const removable = invalid || item.removable === true || managed;
    const remove = removable
      ? el('button', { type: 'button', class: 'small', 'data-testid': 'build-install-remove', 'aria-label': t('build.install.removeLabel', { name: name || item.path }), text: t('build.install.remove') })
      : null;
    if (remove) remove.addEventListener('click', () => (managed ? removeManaged(item) : removeInstall(item)));
    row.append(body, ...(remove ? [remove] : []));
    return row;
  }

  function renderInstallList() {
    const rows = [...inst.list.map((item) => installRow(item, false)), ...inst.invalid.map((item) => installRow(item, true))];
    refs.instList.replaceChildren(...(rows.length ? rows : [el('li', { class: 'muted', text: inst.loaded ? t('build.install.empty') : t('build.path.loading') })]));
  }

  /** Takes the list from an API answer: refreshes the dialog, the picker and the environment line. */
  function applyInstalls(result) {
    inst.list = Array.isArray(result?.installations) ? result.installations : [];
    inst.invalid = Array.isArray(result?.invalid) ? result.invalid : [];
    inst.loaded = true;
    s.installs = inst.list;
    renderInstallList();
  }

  function dropUnknownChoice() {
    if (s.manualId && !s.installs.some((i) => i.id === s.manualId)) {
      s.manualId = null;
      if (s.modId) rememberChoice(s.modId, null);
    }
  }

  async function changed(result) {
    applyInstalls(result);
    dropUnknownChoice();
    await refreshEnv();
  }

  async function installCall(url, options, failKey) {
    if (pathState.pending) return;
    pathState.seq++;
    pathState.pending = true;
    setPathError('');
    renderPathButtons();
    try {
      const result = await api(url, options);
      pathState.pending = false;
      renderPathButtons();
      return result;
    } catch (error) {
      pathState.pending = false;
      setPathError(t(failKey, { message: error.message }));
      renderPathButtons();
      return null;
    }
  }

  async function removeInstall(item) {
    const result = await installCall(`/api/factorio/installations/${enc(item.id)}`, { method: 'DELETE' }, 'build.install.removeError');
    if (result) await changed(result);
  }

  async function rescan() {
    refs.instRescan.disabled = true;
    const result = await installCall('/api/factorio/installations/rescan', { method: 'POST' }, 'build.install.loadError');
    if (result) await changed(result);
  }

  function showAddForm(visible) {
    refs.addForm.hidden = !visible;
    refs.instAdd.setAttribute('aria-expanded', visible ? 'true' : 'false');
    if (!visible) closeBrowser();
    if (visible) {
      refs.pathInput.value = '';
      refs.instLabel.value = '';
      pathState.dir = null;
      pathState.parent = null;
      setPathError('');
      renderPathButtons();
      refs.pathInput.focus();
    }
  }

  async function openInstallDialog() {
    if (refs.installDialog.open) return;
    setPathError('');
    showAddForm(false);
    inst.loaded = s.installs.length > 0;
    inst.list = s.installs;
    renderInstallList();
    refs.installDialog.showModal();
    refs.instClose.focus();
    renderGet(); // Cached or in-flight availability still needs painting in the newly opened dialog.
    loadAvailable();
    try {
      applyInstalls(await api('/api/factorio/installations'));
    } catch (error) {
      setPathError(t('build.install.loadError', { message: error.message }));
    }
  }

  async function submitAdd() {
    const path = normalizePath(refs.pathInput.value);
    if (path === '') return;
    const label = refs.instLabel.value.trim();
    const result = await installCall('/api/factorio/installations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, label: label || null }),
    }, 'build.path.error');
    if (!result) return;
    showAddForm(false);
    await changed(result);
  }

  refs.installManage.addEventListener('click', openInstallDialog);
  refs.instAdd.addEventListener('click', () => showAddForm(refs.addForm.hidden));
  refs.instAddCancel.addEventListener('click', () => showAddForm(false));
  refs.instRescan.addEventListener('click', rescan);
  refs.instClose.addEventListener('click', () => refs.installDialog.close());
  refs.pathInput.addEventListener('input', () => { setPathError(''); renderPathButtons(); });
  refs.pathBrowse.addEventListener('click', () => { if (refs.pathBrowser.hidden) openBrowser(); else closeBrowser(); });
  refs.pathUp.addEventListener('click', () => {
    if (pathState.parent === null || pathState.pending) return;
    refs.pathInput.value = pathState.parent;
    listDir(pathState.parent);
  });
  refs.addForm.addEventListener('submit', (event) => {
    event.preventDefault();
    submitAdd();
  });
  refs.installDialog.addEventListener('close', () => { pathState.seq++; pathState.pending = false; showAddForm(false); });
  refs.installSelect.addEventListener('change', () => {
    s.manualId = refs.installSelect.value || null;
    s.env = 'checking';
    renderEnv();
    renderButtons();
    if (s.modId) rememberChoice(s.modId, s.manualId);
    refreshEnv();
  });

  // ------------------------------------------------------------ install a missing Factorio (headless server)

  const get = { available: null, availableError: null, loading: false, install: null, timer: 0, startError: null };
  const installing = () => !!get.install && (get.install.state === 'downloading' || get.install.state === 'unpacking');
  /** "2.0" from the mod's factorio_version, or null. */
  const wantedBranch = () => {
    const match = /^\s*(\d+)\.(\d+)/.exec(s.env?.resolution?.modVersion || '');
    return match ? `${match[1]}.${match[2]}` : null;
  };
  /** What to install for this mod: the branch, or the exact release its "base = / <= x" dependency pins (decided by the server). */
  const wantedSpec = (branch) => {
    const spec = s.env?.resolution?.installSpec;
    return typeof spec === 'string' && branch && spec.startsWith(`${branch}.`) ? spec : branch;
  };

  async function loadAvailable(force = false) {
    if (get.loading || (get.available && !force)) return;
    get.loading = true;
    get.availableError = null;
    renderGet();
    try { get.available = await api('/api/factorio/available'); } catch (error) { get.availableError = error.message; }
    get.loading = false;
    renderGet();
  }

  async function startInstall(spec, game = false) {
    if (installing()) return;
    get.startError = null;
    try {
      const answer = await api('/api/factorio/install', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: spec, game }) });
      get.install = answer?.install ?? null;
    } catch (error) {
      if (error.status === 409 && error.body?.install) get.install = error.body.install; // another install is running: follow it
      else get.startError = error.message;
    }
    renderGet();
    if (installing()) pollInstall();
  }

  async function pollInstall() {
    clearTimeout(get.timer);
    const before = get.install?.state ?? null;
    let answer;
    try { answer = await api('/api/factorio/install'); } catch { get.timer = setTimeout(pollInstall, INSTALL_POLL_MS * 3); return; }
    get.install = answer?.install ?? null;
    if (installing()) get.timer = setTimeout(pollInstall, INSTALL_POLL_MS);
    else if (get.install?.state === 'succeeded' && (before === 'downloading' || before === 'unpacking')) await installedNow();
    renderGet();
  }

  /** A new installation exists: scan again, so the environment line, the picker, the buttons and the dialog list follow. */
  async function installedNow() {
    get.available = null;
    try { applyInstalls(await api('/api/factorio/installations/rescan', { method: 'POST' })); } catch { /* refreshEnv reports problems */ }
    await refreshEnv();
    if (refs.installDialog.open) loadAvailable();
  }

  async function cancelInstall() {
    try { await api('/api/factorio/install/cancel', { method: 'POST' }); } catch { /* it may have just finished */ }
    pollInstall();
  }

  async function removeManaged(item) {
    if (!item.version) return;
    const query = item.managedGame === true ? '?game=true' : '';
    const result = await installCall(`/api/factorio/install/${enc(item.version)}${query}`, { method: 'DELETE' }, 'build.get.removeError');
    if (!result) return;
    get.available = null;
    const list = await installCall('/api/factorio/installations/rescan', { method: 'POST' }, 'build.install.loadError');
    if (list) await changed(list);
    loadAvailable();
  }

  // ------------------------------------------------------------ the factorio.com account for the full game

  const account = () => get.available?.game?.account ?? null;
  const gameProblem = () => get.available?.game?.platformProblem ?? null;
  const hasAccount = () => !!account()?.source;
  const acc = { busy: false, error: null, needsCode: false };
  const accUser = el('input', { type: 'text', id: 'build-account-user', 'data-testid': 'build-account-user', maxlength: '100', autocomplete: 'off', spellcheck: 'false' });
  const accToken = el('input', { type: 'password', id: 'build-account-token', 'data-testid': 'build-account-token', maxlength: '128', autocomplete: 'off', spellcheck: 'false' });
  // Logging in: the password goes to the studio's server once, which asks factorio.com for a token; the field is emptied after.
  const loginUser = el('input', { type: 'text', id: 'build-login-user', 'data-testid': 'build-login-user', maxlength: '200', autocomplete: 'username', spellcheck: 'false' });
  const loginPassword = el('input', { type: 'password', id: 'build-login-password', 'data-testid': 'build-login-password', maxlength: '1024', autocomplete: 'current-password' });
  const loginCode = el('input', { type: 'text', id: 'build-login-code', 'data-testid': 'build-login-code', maxlength: '100', autocomplete: 'one-time-code', inputmode: 'text', spellcheck: 'false' });
  const tokenDetails = el('details', { class: 'build-token-details', 'data-testid': 'build-token-details' });

  async function logIn() {
    if (acc.busy) return;
    const login = loginUser.value.trim();
    const password = loginPassword.value;
    if (!login || !password || (acc.needsCode && !loginCode.value.trim())) return;
    acc.busy = true;
    acc.error = null;
    renderGet();
    try {
      const body = { login, password, ...(acc.needsCode ? { emailCode: loginCode.value.trim() } : {}) };
      const answer = await api('/api/factorio/account/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (get.available?.game) get.available.game.account = answer?.account ?? null;
      loginPassword.value = '';
      loginCode.value = '';
      acc.needsCode = false;
    } catch (error) {
      if (error.body?.needsEmailCode) acc.needsCode = true; // keep the password for the second try with the code
      else loginPassword.value = '';
      acc.error = error.message;
    }
    acc.busy = false;
    renderGet();
    if (acc.needsCode && loginCode.isConnected) loginCode.focus();
  }

  async function saveAccount(body) {
    if (acc.busy) return;
    acc.busy = true;
    acc.error = null;
    renderGet();
    try {
      const answer = await api('/api/factorio/account', { method: body ? 'PUT' : 'DELETE', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      if (get.available?.game) get.available.game.account = answer?.account ?? null;
      accToken.value = ''; // the token is not kept in the page once it is saved
    } catch (error) {
      acc.error = error.message;
    }
    acc.busy = false;
    renderGet();
  }

  function accountSourceText(a) {
    return a.source === 'env' ? t('build.game.sourceEnv') : a.source === 'game' ? t('build.game.sourceGame') : t('build.game.sourceStudio');
  }

  /** The account line, or the form that sets one, in the installations dialog. */
  function accountBox() {
    const a = account();
    if (!a) return [];
    if (a.source) {
      return [el('div', { class: 'build-get-row', 'data-testid': 'build-account' },
        el('span', { text: t('build.game.account', { name: a.username, source: accountSourceText(a) }) }),
        a.source !== 'env' && el('button', { type: 'button', class: 'small', 'data-testid': 'build-account-forget', disabled: acc.busy ? true : null,
          onclick: () => saveAccount(null), text: t('build.game.forget') })),
        acc.error && el('p', { class: 'small build-get-error', text: acc.error })];
    }
    const submit = (event) => {
      event.preventDefault();
      if (accUser.value.trim() && accToken.value.trim()) saveAccount({ username: accUser.value.trim(), token: accToken.value.trim() });
    };
    const submitLogin = (event) => { event.preventDefault(); logIn(); };
    tokenDetails.replaceChildren(
      el('summary', { text: t('build.login.tokenInstead') }),
      el('form', { class: 'build-account-form', 'data-testid': 'build-account-form', novalidate: true, autocomplete: 'off', onsubmit: submit },
        el('label', { for: 'build-account-user', text: t('build.game.username') }), accUser,
        el('label', { for: 'build-account-token', text: t('build.game.token') }), accToken,
        el('button', { type: 'submit', class: 'small', 'data-testid': 'build-account-save', disabled: acc.busy ? true : null, text: t('build.game.save') })),
      el('p', { class: 'muted small', text: t('build.game.tokenHint') }));
    return [
      el('p', { class: 'muted small', text: t('build.game.needAccount') }),
      a.gameUsername && el('div', { class: 'build-get-row' },
        el('button', { type: 'button', class: 'files-btn', 'data-testid': 'build-account-use-game', disabled: acc.busy ? true : null,
          onclick: () => saveAccount({ useGame: true }), text: t('build.game.useGame', { name: a.gameUsername }) })),
      el('form', { class: 'build-account-form', 'data-testid': 'build-login-form', novalidate: true, onsubmit: submitLogin },
        el('label', { for: 'build-login-user', text: t('build.login.user') }), loginUser,
        el('label', { for: 'build-login-password', text: t('build.login.password') }), loginPassword,
        acc.needsCode && el('label', { for: 'build-login-code', text: t('build.login.code') }), acc.needsCode && loginCode,
        el('button', { type: 'submit', class: 'primary small', 'data-testid': 'build-login-submit', disabled: acc.busy ? true : null,
          text: acc.busy ? t('build.login.busy') : t('build.login.submit') })),
      el('p', { class: 'muted small', text: t('build.login.hint') }),
      acc.error && el('p', { class: 'small build-get-error', role: 'alert', 'data-testid': 'build-login-error', text: acc.error }),
      tokenDetails,
    ];
  }

  /** Progress, result or error of the current install, for both places it is shown. */
  function installView() {
    const i = get.install;
    if (!i) return null;
    const percent = i.total ? Math.min(100, Math.floor((i.received * 100) / i.total)) : null;
    const text = i.state === 'downloading'
      ? (percent !== null
        ? t('build.get.downloadingOf', { version: i.version, percent, mb: Math.floor(i.received / (1024 * 1024)), total: Math.max(1, Math.round(i.total / (1024 * 1024))) })
        : t('build.get.downloadingSize', { version: i.version, mb: Math.floor(i.received / (1024 * 1024)) }))
      : i.state === 'unpacking' ? t('build.get.unpacking', { version: i.version })
        : i.state === 'succeeded' ? t(i.alreadyInstalled ? 'build.get.already' : 'build.get.done', { version: i.version })
          : i.state === 'cancelled' ? t('build.get.cancelled', { version: i.version })
            : t('build.get.failed', { version: i.version, message: i.error || '' });
    const fill = el('span', { class: 'build-get-fill' });
    fill.style.setProperty('width', `${i.state === 'downloading' ? (percent ?? 0) : 100}%`); // CSSOM, allowed under the strict CSP
    const cancel = installing() && el('button', { type: 'button', class: 'small', 'data-testid': 'build-get-cancel', onclick: cancelInstall, text: t('build.get.cancel') });
    return el('div', { class: `build-get-progress ${i.state}`, 'data-state': i.state },
      el('div', { class: 'build-get-row' }, el('span', { 'data-testid': 'build-get-text', text }), cancel),
      installing() && el('div', { class: `build-get-bar${percent === null || i.state === 'unpacking' ? ' busy' : ''}`, 'aria-hidden': 'true' }, fill));
  }

  /** The two install boxes: under the hint (the mod's own version is missing) and in the installations dialog. */
  function renderGet() {
    const branch = wantedBranch();
    const missing = !!s.env && typeof s.env === 'object' && s.env.resolution?.mode === 'none' && !!branch;
    // The game that runs the mod is a headless server: smoke tests work, "Run in Factorio" needs the full game.
    const chosenId = s.env && typeof s.env === 'object' ? s.env.resolution?.chosenId : null;
    const gameOnly = !missing && !!branch && !!chosenId && s.installs.some((i) => i.id === chosenId && i.headless === true);
    const forThisMod = get.install && branch && get.install.version.startsWith(`${branch}.`);
    refs.installDetails.hidden = refs.getBox.hidden = !(missing || gameOnly || installing() || (forThisMod && get.install.state !== 'succeeded'));
    if (installing() || (forThisMod && get.install.state !== 'succeeded')) refs.installDetails.open = true;
    if (!refs.getBox.hidden && !get.available && !get.loading && !get.availableError) loadAvailable();
    refs.getBox.replaceChildren(...mainBox(branch, gameOnly).filter(Boolean)); // replaceChildren would print null / false as text
    if (refs.installDialog.open) refs.getDialogBox.replaceChildren(...dialogBox().filter(Boolean));
  }

  function availabilityProblem() {
    if (get.loading && !get.available) return [el('p', { class: 'muted small', text: t('build.get.loading') })];
    if (get.availableError) {
      return [el('p', { class: 'small build-get-error', text: t('build.get.loadError', { message: get.availableError }) }),
        el('button', { type: 'button', class: 'small', onclick: () => loadAvailable(true), text: t('build.get.retry') })];
    }
    if (get.available?.platformProblem) {
      return [el('p', { class: 'small', 'data-testid': 'build-get-unavailable' },
        el('strong', { text: t('build.get.unavailable') + ' ' }), el('span', { class: 'muted', text: get.available.platformProblem }))];
    }
    return null;
  }

  /** @param {boolean} gameOnly the mod already has a headless server: offer only the full game, for "Run in Factorio". */
  function mainBox(branch, gameOnly = false) {
    const progress = installView();
    const spec = wantedSpec(branch);
    if (installing() || (progress && get.install.state !== 'succeeded')) {
      return [progress, !installing() && branch ? el('button', { type: 'button', class: 'small', onclick: () => startInstall(spec), text: t('build.get.retry') }) : null];
    }
    const problem = availabilityProblem();
    const gameOk = !!get.available && !gameProblem();
    if (gameOnly && get.available && !gameOk) return [el('p', { class: 'small', text: t('build.game.runNeedsGame') }), el('p', { class: 'muted small', text: gameProblem() })];
    if (problem && !gameOk) return problem;
    if (!get.available || !branch) return [];
    const release = (get.available.branches || []).find((b) => b.branch === branch);
    if (!release) return [el('p', { class: 'small', text: t('build.get.noRelease', { branch }) })];
    const version = spec === branch ? release.newest : spec;
    const headlessOk = !get.available.platformProblem && !gameOnly;
    return [
      gameOnly && el('p', { class: 'small', 'data-testid': 'build-get-run-needs-game', text: t('build.game.runNeedsGame') }),
      el('div', { class: 'build-get-row' },
        headlessOk && el('button', { type: 'button', class: 'files-btn', 'data-testid': 'build-get-install', onclick: () => startInstall(spec) },
          el('span', { class: 'files-btn-icon', 'aria-hidden': 'true', text: '↓' }), el('span', { text: t('build.get.install', { version }) })),
        gameOk && hasAccount() && el('button', { type: 'button', class: 'files-btn', 'data-testid': 'build-get-install-game', onclick: () => startInstall(spec, true) },
          el('span', { class: 'files-btn-icon', 'aria-hidden': 'true', text: '↓' }), el('span', { text: t('build.game.install', { version }) })),
        gameOk && !hasAccount() && el('button', { type: 'button', class: 'files-btn', 'data-testid': 'build-get-account', onclick: openInstallDialog, text: t('build.game.setUp') })),
      el('p', { class: 'muted small', text: headlessOk ? t('build.get.why') : t('build.game.why') }),
      get.startError && el('p', { class: 'small build-get-error', text: t('build.get.startError', { message: get.startError }) }),
    ];
  }

  function dialogBox() {
    const problem = availabilityProblem();
    const progress = installView();
    const gameOk = !!get.available && !gameProblem();
    if (problem && !gameOk) return [...problem, gameProblem() && el('p', { class: 'muted small', text: gameProblem() }), progress];
    if (!get.available) return [progress];
    const headlessOk = !get.available.platformProblem;
    const games = new Set(get.available.game?.installed || []);
    const installed = new Set(get.available.installed || []);
    const branches = get.available.branches || [];
    const previous = refs.getSelect.value;
    refs.getSelect.replaceChildren(...branches.map((b) => {
      const marks = [b.newest === get.available.stable && t('build.get.stable'), b.newest === get.available.experimental && t('build.get.experimental'),
        installed.has(b.newest) && t('build.get.installedMark'), games.has(b.newest) && t('build.game.installedMark')].filter(Boolean);
      return el('option', { value: b.branch, text: `${b.branch}: ${b.newest}${marks.length ? ` (${marks.join(', ')})` : ''}` });
    }));
    const branch = wantedBranch();
    refs.getSelect.value = branches.some((b) => b.branch === previous) ? previous : branches.some((b) => b.branch === branch) ? branch : (branches[0]?.branch ?? '');
    return [
      el('p', { class: 'muted small', text: headlessOk ? t('build.get.why') : get.available.platformProblem }),
      el('div', { class: 'build-get-row' },
        el('label', { for: 'build-get-select', text: t('build.get.branchLabel') }), refs.getSelect,
        headlessOk && el('button', { type: 'button', class: 'primary', 'data-testid': 'build-get-install-selected', disabled: installing() || !branches.length ? true : null,
          onclick: () => startInstall(refs.getSelect.value), text: t('build.get.installSelected') }),
        gameOk && el('button', { type: 'button', class: headlessOk ? null : 'primary', 'data-testid': 'build-get-install-game-selected',
          disabled: installing() || !branches.length || !hasAccount() ? true : null,
          onclick: () => startInstall(refs.getSelect.value, true), text: t('build.game.installSelected') })),
      get.startError && el('p', { class: 'small build-get-error', text: t('build.get.startError', { message: get.startError }) }),
      progress,
      gameOk && el('h4', { class: 'build-get-subheading', text: t('build.game.heading') }),
      gameOk && el('p', { class: 'muted small', text: t('build.game.why') }),
      ...(gameOk ? accountBox() : [gameProblem() && el('p', { class: 'muted small', text: gameProblem() })]),
    ];
  }

  /** Loads the candidate installations and how the mod's installation is chosen. */
  async function refreshEnv() {
    const request = ++s.envRequest;
    const seq = s.seq;
    const modId = s.modId;
    const stale = () => seq !== s.seq || request !== s.envRequest;
    try {
      const list = await api('/api/factorio/installations');
      if (stale()) return;
      s.installs = Array.isArray(list?.installations) ? list.installations : [];
      dropUnknownChoice();
    } catch { /* the environment call below reports the problem */ }
    try {
      const query = modId ? `?modId=${enc(modId)}${s.manualId ? `&installation=${enc(s.manualId)}` : ''}` : '';
      const result = await api(`/api/environment${query}`);
      if (stale()) return;
      s.env = { ...(result?.factorio ?? { found: false }), resolution: result?.resolution ?? null };
    } catch {
      if (stale()) return;
      s.env = 'failed';
    }
    renderEnv();
    renderButtons();
  }

  async function refreshHistory() {
    const seq = s.seq;
    const modId = s.modId;
    const request = ++s.historyRequest;
    let list;
    try { list = await api(`/api/jobs?modId=${enc(modId)}`); } catch { /* show a separate history error */ }
    if (seq !== s.seq || request !== s.historyRequest) return;
    s.historyError = !Array.isArray(list);
    if (s.historyError) { renderHistory(); renderStatus(); return; }
    s.history = list;
    if (root.isConnected && !activeNow()) refreshZip();
    const retained = new Set(list.map(job => job.id));
    for (const id of s.entries.keys()) {
      if (!retained.has(id) && id !== s.runningId && id !== s.shownId) s.entries.delete(id);
    }
    for (const job of list) {
      const known = s.entries.get(job.id);
      // The job being polled is updated by the poll only: it also has to fetch the rest of its log before it counts as finished.
      if (known && job.id !== s.runningId) known.snap = { ...known.snap, ...job };
    }
    renderHistory();
    renderStatus();
    if (shown()?.snap.kind === 'pack') renderResult();
    return list;
  }

  /** Re-attaches to a job that is still running after a reload (or after a "busy" answer). */
  async function attachActive(list) {
    const active = (list || s.history).find((job) => ACTIVE.has(job.state));
    if (!active) {
      if (!s.starting && list?.length && !list.some(job => job.id === s.shownId)) await select(list[0].id);
      return;
    }
    if (s.runningId !== active.id) {
      s.runningId = active.id;
      s.entries.delete(active.id);
    }
    if (!s.shownId || !isActive(s.entries.get(s.shownId))) s.shownId = active.id;
    const entry = s.entries.get(active.id) ?? remember({ ...active, lines: [] });
    entry.loaded = false;
    renderAll();
    schedulePoll(0);
  }

  function schedulePoll(delay = POLL_MS) {
    clearTimeout(s.pollTimer);
    s.pollTimer = 0;
    if (!activeNow()) return;
    s.pollTimer = setTimeout(poll, delay);
  }

  async function poll() {
    s.pollTimer = 0;
    if (!s.runningId) return;
    const id = s.runningId;
    const seq = s.seq;
    const entry = s.entries.get(id);
    try {
      const snap = await api(`/api/jobs/${enc(id)}?after=${entry ? entry.lastN : 0}`);
      if (seq !== s.seq || s.runningId !== id) return;
      s.pollFailures = 0;
      const before = entry ? entry.snap.state : null;
      const updated = remember(snap);
      if (s.message?.key === 'build.error.poll') s.message = null;
      if (!ACTIVE.has(updated.snap.state)) {
        s.runningId = null;
        s.cancelling = false;
        await refreshHistory();
        if (seq !== s.seq) return;
      }
      if (s.shownId === id) {
        renderStatus();
        renderLog();
        if (before !== updated.snap.state) renderResult();
      }
      renderButtons();
      renderHistory();
    } catch (error) {
      if (seq !== s.seq || s.runningId !== id) return;
      if (error?.status === 404) { // evicted or unknown: nothing more to follow
        s.runningId = null;
        setMessageText(error.message);
        await refreshHistory();
        renderButtons();
        return;
      }
      s.pollFailures += 1;
      setMessage('build.error.poll', { message: error?.message ?? '' });
    }
    if (seq === s.seq) schedulePoll(s.pollFailures ? Math.min(POLL_MS * 2 ** s.pollFailures, MAX_POLL_DELAY_MS) : POLL_MS);
  }

  async function select(id) {
    if (s.shownId === id && s.entries.get(id)?.loaded && !s.message) return;
    const seq = s.seq;
    s.shownId = id;
    s.stick = true;
    s.message = null;
    let entry = s.entries.get(id);
    const summary = s.history.find(job => job.id === id);
    if (summary?.archive && !activeNow()) { selectedPack = summary.archive.packId; refreshZip(); }
    if (!entry && summary) entry = remember(summary);
    renderAll();
    if (entry?.loaded || id === s.runningId) return;
    try {
      const snap = await api(`/api/jobs/${enc(id)}?after=0`);
      if (seq !== s.seq || s.shownId !== id || id === s.runningId) return;
      const known = s.entries.get(id);
      if (known) { known.lines = []; known.lastN = 0; }
      remember(snap);
      if (s.shownId === id) { s.renderedId = null; renderStatus(); renderLog(true); renderResult(); }
      renderHistory();
    } catch (error) {
      if (seq !== s.seq || s.shownId !== id) return;
      setMessageText(error.message);
    }
  }

  function inputs(kind) {
    const body = { kind };
    if (kind === 'smoke') return smokeInputs(refs.ticks.value.trim(), refs.seed.value.trim());
    if (kind === 'pack') body.force = root.isConnected && refs.force.checked;
    return { body };
  }

  async function start(kind, origin = 'build', packId = null) {
    if (s.starting || activeNow() || !s.modId) return;
    if (kind !== 'validate' && !s.editable) return;
    if (!packId && ['smoke', 'run', 'try'].includes(kind) && !actions()[kind]) return;
    const { body, error } = inputs(kind);
    if (error) {
      const field = error === 'build.error.ticks' ? refs.ticks : refs.seed;
      field.setAttribute('aria-invalid', 'true');
      field.setCustomValidity(t(error));
      if (root.isConnected) field.reportValidity();
      else setMessage(error);
      return;
    }
    if (!packId && hasUnsaved() && !confirm(t('build.savedOnly'))) return;
    if (packId) body.packId = packId;
    if (kind === 'pack') selectedPack = null;
    if (['smoke', 'run', 'try'].includes(kind)) body.launch = launch.selection();
    if ((kind === 'smoke' || kind === 'run' || kind === 'try') && s.manualId) body.installation = s.manualId;

    const seq = s.seq;
    s.starting = true;
    s.message = null;
    renderButtons();
    renderStatus();
    try {
      const snap = await api(`/api/mods/${enc(s.modId)}/jobs`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (seq !== s.seq) return;
      if (kind === 'pack') refs.force.checked = false;
      s.entries.delete(snap.id);
      remember(snap, true);
      s.shownId = snap.id;
      s.runningId = ACTIVE.has(snap.state) ? snap.id : null;
      s.stick = true;
      s.starting = false;
      renderAll();
      for (const listener of [...startedListeners]) { try { listener({ kind: snap.kind, id: snap.id, origin }); } catch { /* ignore */ } }
      await refreshHistory();
      if (seq !== s.seq) return;
      if (s.runningId) schedulePoll(0);
      else if (s.shownId === snap.id) { renderLog(true); renderResult(); }
    } catch (failure) {
      if (seq !== s.seq) return;
      s.starting = false;
      if (failure?.status === 409) {
        setMessage('build.busy');
        const list = await refreshHistory();
        if (seq === s.seq && list) await attachActive(list);
      } else if (failure?.status === 403 && /token/i.test(failure.message || '')) {
        setMessage('common.sessionExpired');
      } else if (failure?.status === 400 && body.installation) {
        setMessage('build.error.request', { message: failure?.message ?? '' });
        dropUnknownChoice();
        refreshEnv();
      } else {
        setMessage('build.error.request', { message: failure?.message ?? '' });
      }
      renderButtons();
    }
  }

  async function cancel() {
    const id = s.runningId;
    if (!id || s.cancelling) return;
    const seq = s.seq;
    s.cancelling = true;
    renderButtons();
    try {
      const snap = await api(`/api/jobs/${enc(id)}/cancel`, { method: 'POST' });
      if (seq !== s.seq) return;
      remember(snap);
    } catch (error) {
      if (seq !== s.seq) return;
      if (error?.status !== 409) setMessageText(error.message);
      try {
        const snap = await api(`/api/jobs/${enc(id)}?after=${s.entries.get(id)?.lastN ?? 0}`);
        if (seq !== s.seq) return;
        remember(snap);
      } catch { /* the poll will report it */ }
      if (seq !== s.seq) return;
    }
    s.cancelling = false;
    const entry = s.entries.get(id);
    if (entry && !ACTIVE.has(entry.snap.state)) s.runningId = null;
    await refreshHistory();
    if (seq !== s.seq) return;
    if (s.shownId === id) { renderStatus(); renderLog(); renderResult(); }
    renderButtons();
    renderHistory();
    schedulePoll();
  }

  function reset() {
    zipRequest++;
    recovery = zip = selectedPack = null;
    recoveryCard.hidden = true;
    checkingZip = false;
    s.seq += 1;
    clearTimeout(s.pollTimer);
    Object.assign(s, {
      modId: null, editable: false, env: null, installs: [], manualId: null, history: [], shownId: null, runningId: null, message: null,
      starting: false, cancelling: false, pollTimer: 0, pollFailures: 0, stick: true, renderedId: null, renderedN: 0, historySig: '',
    });
    s.entries.clear();
    s.historyError = false;
    refs.force.checked = false;
    for (const field of [refs.ticks, refs.seed]) {
      field.value = field.defaultValue;
      field.removeAttribute('aria-invalid');
      field.setCustomValidity('');
    }
    refs.installDetails.open = false;
    refs.logText.data = '';
    renderAll();
  }

  /** What the other views need to know, as plain data. `latest` is the running job, else the newest job of the mod. */
  function getState() {
    const env = s.env && typeof s.env === 'object' ? s.env : null;
    const running = s.runningId ? s.entries.get(s.runningId)?.snap ?? null : null;
    const newest = s.history[0] ? { ...s.history[0], ...(s.entries.get(s.history[0].id)?.snap ?? {}) } : null;
    const latest = running ?? newest;
    return {
      modId: s.modId,
      editable: s.editable,
      busy: activeNow() || s.starting,
      running: activeNow(),
      cancelling: s.cancelling,
      factorioFound: !!env && env.found === true,
      factorioVersion: env?.version ?? null,
      envReady: !!env || s.env === 'failed',
      envReason: envReason(),
      game: actions(),
      mode: env?.resolution && MODES.has(env.resolution.mode) ? env.resolution.mode : 'none',
      latest: latest ? { id: latest.id, kind: latest.kind, state: latest.state, displayState: displayState(latest), startedAt: latest.startedAt, finishedAt: latest.finishedAt ?? null } : null,
      shownId: s.shownId,
    };
  }

  /** Log lines of a job this view knows, or null. */
  function getLog(id) {
    const entry = id ? s.entries.get(id) : null;
    return entry ? { lines: entry.lines.map((l) => l.text), lastN: entry.lastN, truncated: !!(entry.snap.truncated || entry.lines.length >= MAX_LOG_LINES), loaded: entry.loaded } : null;
  }

  pollInstall();

  return {
    element: root,
    reset,
    start,
    cancel,
    getState,
    getLog,
    /** Problems the game reported in the newest smoke test or run of this mod (empty when it has none or is still running). */
    gameIssues() {
      const game = s.history.find(job => ['smoke', 'run', 'try'].includes(job.kind));
      return game ? gameIssuesOf((s.entries.get(game.id)?.snap ?? game).result) : [];
    },
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    onStarted(listener) { startedListeners.add(listener); return () => startedListeners.delete(listener); },

    /**
     * Makes this view follow `modId` without the Build tab being on screen: loads the environment and the job history and
     * re-attaches to a job that is still running. Polling continues while the tab is not shown.
     */
    activate(modId, editable) {
      if (modId !== s.modId) {
        reset();
        s.modId = modId;
        s.manualId = rememberedChoice(modId);
        s.env = 'checking';
        s.editable = !!editable;
        renderAll();
        const seq = s.seq;
        refreshEnv();
        refreshHistory().then((list) => { if (list && seq === s.seq && !activeNow()) return attachActive(list); return null; });
        return;
      }
      s.editable = !!editable;
      renderButtons();
    },

    /**
     * Called whenever the host draws the tab. A fresh opening (the element was detached, or another mod) reloads the
     * environment and the history; a redraw caused by a live update only refreshes what is on screen.
     */
    show(modId, editable) {
      const fresh = modId !== s.modId || !root.isConnected;
      if (modId !== s.modId) {
        reset();
        s.modId = modId;
        s.manualId = rememberedChoice(modId);
        s.env = 'checking';
      }
      s.editable = !!editable;
      // A redraw of the page detaches this subtree; a dialog that was open then comes back non-modal: make it modal again.
      if (!fresh && !activeNow()) refreshZip();
      if (refs.installDialog.open && !refs.installDialog.matches(':modal') && root.isConnected) { refs.installDialog.removeAttribute('open'); refs.installDialog.showModal(); }
      renderAll();
      if (fresh) {
        const seq = s.seq;
        refreshEnv();
        refreshHistory().then((list) => { if (list && seq === s.seq && !activeNow()) return attachActive(list); return null; });
      }
      if (activeNow()) schedulePoll(0);
    },

    /** The interface language changed: redraw all translated text in place. */
    retranslate() {
      if (root.isConnected) refreshZip();
      for (const [node, key] of labels) node.textContent = t(key);
      refs.pathInput.setAttribute('placeholder', t('build.path.placeholder'));
      renderInstallList();
      renderAll();
    },

    /** Reloads the job list and re-attaches to a running job (used when another view may have started one). */
    async resync() {
      const seq = s.seq;
      const list = await refreshHistory();
      if (list && seq === s.seq && !activeNow()) await attachActive(list);
    },
  };
}
