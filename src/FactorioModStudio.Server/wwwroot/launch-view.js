import { t } from '/i18n.js';
import { launchModState } from '/build-logic.js';

const tr = key => t('launch.' + key);
const defaults = () => ({ profile: 'default', mods: [], save: 'profile' });

export function createLaunchPicker({ api, el, current, installation }) {
  // A tab switch or a live update must not reset a choice, or apply it to a different mod.
  const choices = new Map();
  const selection = () => choices.get(current())?.value ?? defaults();
  const button = el('button', { type: 'button', class: 'files-btn launch-open', onclick: open,
    'aria-haspopup': 'dialog', 'data-testid': 'launch-profile' });
  function render(busy) {
    button.disabled = busy;
    const value = selection();
    const parts = [value.profile, value.mods.length ? '+' + value.mods.length : '', choices.get(current())?.save];
    button.replaceChildren(el('span', { text: tr('profile') }), el('b', { text: parts.filter(Boolean).join(' · ') }), ' ▾');
  }

  function open() {
    const id = current();
    let draft = selection(), ready = false, seq = 0, last, lastProfile;
    const close = () => dialog.close();
    const title = el('h2', { id: 'launch-title', text: tr('title') });
    const field = (name, control) => el('label', {}, tr(name), control);
    const option = (value, text) => el('option', { value, text });
    const profile = el('select', { onchange: () => {
      draft = { ...defaults(), profile: profile.value };
      include.checked = false;
      update();
    }});
    const save = el('select', { onchange: () => { draft = { ...draft, save: save.value }; update(); } });
    const include = el('input', { type: 'checkbox', checked: draft.includeGameSaves, onchange: () => {
      draft = { ...draft, includeGameSaves: include.checked,
        save: !include.checked && draft.save.startsWith('G') ? 'profile' : draft.save };
      update();
    }});
    const list = el('div', { class: 'lp-list' });
    const boxes = new Map();
    const resolved = el('div', { class: 'lp-result', 'aria-live': 'polite' });
    const search = el('input', { type: 'search', placeholder: tr('find'), 'aria-label': tr('find'), oninput: filter });
    function filter() {
      const query = search.value.toLowerCase().trim();
      for (const row of list.children) row.hidden = !row.textContent.toLowerCase().includes(query);
    }
    const apply = el('button', { type: 'button', class: 'primary', disabled: true, text: tr('apply'), onclick: () => {
      if (!ready || current() !== id) return;
      const name = draft.save === 'none' ? tr('none') : draft.save === 'profile' ? last.configuredSave : save.selectedOptions[0].text;
      choices.set(id, { value: draft, save: name });
      render(button.disabled);
      close();
    }});
    const status = el('p', { class: 'rel-status', role: 'status' });
    const dialog = el('dialog', { class: 'release-dialog lp-dialog', 'aria-labelledby': title.id },
      el('header', {}, el('div', {}, title, el('p', { class: 'muted', text: tr('scope') })),
        el('button', { class: 'rel-close', 'aria-label': t('viewer.close'), text: '×', onclick: close })),
      el('div', { class: 'rel-body' },
        el('div', { class: 'rel-fields' }, field('profile', profile), field('save', save)),
        el('label', { class: 'lp-saves' }, include, tr('gameSaves')),
        el('p', { class: 'muted small lp-hint', text: tr('hint') }),
        el('div', { class: 'lp-columns' },
          el('section', {}, el('h3', { text: tr('extras') }), search, list),
          el('section', {}, el('h3', { text: tr('result') }), resolved))),
      el('footer', {}, status, el('button', { text: t('dialog.cancel'), onclick: close }), apply));
    document.body.append(dialog);
    dialog.addEventListener('close', () => { seq++; dialog.remove(); });
    dialog.showModal();
    update();

    function toggle(name, checked) {
      draft = { ...draft, mods: checked ? [...draft.mods, name] : draft.mods.filter(m => m !== name) };
      update();
    }
    async function update() {
      const ticket = ++seq;
      ready = false;
      apply.disabled = true;
      status.textContent = '…';
      resolved.replaceChildren();
      try {
        const data = await api('/api/mods/' + encodeURIComponent(id) + '/launch', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'run', installation: installation(), launch: draft }),
        });
        if (!dialog.open || ticket !== seq) return;
        if (!last || lastProfile !== draft.profile || last.includesSaves !== !!draft.includeGameSaves) {
          profile.replaceChildren(...data.profiles.map(name => option(name, name)));
          profile.value = draft.profile;
          save.replaceChildren(option('profile', data.configuredSave ?? tr('none')));
          if (data.configuredSave) save.append(option('none', tr('none')));
          for (const item of data.saves) {
            if (item.id !== data.configuredId || item.id === draft.save) save.append(option(item.id, item.name));
          }
          if (![...save.options].some(o => o.value === draft.save)) save.append(option(draft.save, tr('missing')));
          save.value = draft.save;
          search.value = '';
          const names = [...new Set([...data.extras, ...draft.mods])];
          boxes.clear();
          list.replaceChildren(...names.map(name => {
            const inherited = data.inherited.some(spec => spec.split(/[<>=]/)[0].trim() === name);
            const box = el('input', { type: 'checkbox', checked: inherited || draft.mods.includes(name), disabled: inherited,
              onchange: () => toggle(name, box.checked) });
            const label = el('small');
            boxes.set(name, { box, label, inherited });
            return el('label', {}, box, el('span', { text: name }), label);
          }));
          if (!names.length) list.append(el('p', { class: 'muted', text: tr('empty') }));
          if (!last) profile.focus();
        }
        last = { ...data, includesSaves: !!draft.includeGameSaves };
        lastProfile = draft.profile;
        const automatic = new Set(data.automatic);
        for (const [name, { box, label, inherited }] of boxes) {
          const state = launchModState(inherited, automatic.has(name), draft.mods.includes(name));
          box.disabled = state.locked;
          box.checked = state.checked;
          label.textContent = state.marker ? t(state.marker) : '';
        }
        status.textContent = tr('isolated');
        if (data.issue) {
          resolved.append(el('div', { class: 'lp-error' }, el('strong', { text: tr('check') }), el('p', { text: data.issue })));
          return;
        }
        resolved.append(...data.enabled.map(name => el('div', {}, el('span', { text: '✓', 'aria-hidden': 'true' }), name)));
        ready = true;
        apply.disabled = false;
      } catch (error) {
        if (ticket !== seq) return;
        status.textContent = '';
        resolved.append(el('p', { class: 'lp-error', text: error.message }));
      }
    }
  }
  return { button, render, selection };
}
