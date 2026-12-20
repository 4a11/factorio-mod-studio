// "Prototypes" tab of the mod page. Two lists: the prototypes the mod defines (data:extend) and the existing prototypes it
// touches through data.raw. Either list is shown grouped into families (items, recipes, technologies, entities, ...) with one
// collapsible section per family, or by name: one card per name, since an item, its recipe and its entity usually share a name.
// Family chips (and, for the chosen family, type chips) with counts filter the list; "No localised name" keeps the prototypes the validator reported with FMS042.
// Recipe rows also show what they craft (ingredients → results, category, time), and the name filter matches those item names too,
// so "iron-plate" finds the recipes that use or make it. (This replaced the former Recipes tab.)
// Mod content (names, display names, paths) is only ever set as text.

import { t, formatNumber } from '/i18n.js';
import { familyOf, groupByFamily, groupByName, typeCounts, indexRecipes, matchesPrototype, prototypeStats } from '/prototypes-logic.js';
import { focusPrototypes } from '/overview-logic.js';

const MAX_ROWS = 200; // rows per family section (and of the by-name list) until "Show all"
const TYPE_CHIPS = 10; // types shown in the second chip row before "+N"

const fmtNum = (n) => (n === null || n === undefined ? '?' : formatNumber(n, { maximumFractionDigits: 3, useGrouping: false }));

/**
 * Renders the tab. `state` keeps protoMode ('defined' | 'touched'), protoFamily, protoType, protoFilter, protoView ('type' | 'name'),
 * protoMissingOnly, protoTypesExpanded, protoCollapsed (a Set of collapsed family ids) and protoAllRows (sections shown without
 * the row limit) across redraws.
 * @param {{ el: Function, state: object, editable: boolean, openFile: Function, fileUrl: Function, rerender: () => void }} host
 */
export function renderPrototypes(o, { el, state, editable, openFile, fileUrl, rerender, gameData, openBlock }) {
  const game = state.protoMode === 'game';
  const touched = state.protoMode === 'touched';
  const list = touched ? o.touched : o.prototypes;
  state.protoView ||= 'name';
  state.protoCollapsed ||= new Set();
  const types = typeCounts(list);
  const allFamilies = groupByFamily(list);
  if (state.protoType && !types.some(([type]) => type === state.protoType)) state.protoType = '';
  // A type chosen from elsewhere (the Overview's touched chips) selects its family too.
  if (state.protoType) state.protoFamily = familyOf(state.protoType).id;
  const keepRecipes = !game && !touched && state.protoFamily === 'recipes';
  if (keepRecipes && !allFamilies.some(f => f.id === 'recipes')) allFamilies.push({ ...familyOf('recipe'), items: [] });
  if (!keepRecipes && state.protoFamily && !list.some((p) => familyOf(p.type).id === state.protoFamily)) state.protoFamily = '';

  const missing = (p) => p.details?.missingName === true;
  const recipeOf = indexRecipes(touched ? [] : o.recipes);
  // A prototype without an icon file of its own shows the one of the mod prototype with its name, as the game does for a
  // recipe, a piece of equipment or a projectile named like their item; a recipe also the icon of what it makes.
  const iconByName = new Map();
  if (!touched) for (const p of o.prototypes) if (p.icon && !iconByName.has(p.name)) iconByName.set(p.name, p.icon);
  const iconOf = (p) => p.icon || iconByName.get(p.name) || (recipeOf(p)?.results ?? []).map((r) => iconByName.get(r.name)).find(Boolean);
  const missingCount = touched ? 0 : list.filter(missing).length;
  if (!missingCount) state.protoMissingOnly = false;

  // ------------------------------------------------------------ toolbar

  const setMode = (mode) => { if (state.protoMode !== mode) { focusPrototypes(state, { mode }); state.protoAllRows.clear(); rerender(); } };
  // From the files (read without running anything), the existing prototypes they touch, or the game's own data (game-data-view.js).
  const modes = [['defined', 'prototypes.modeDefined'], ...(o.touched.length > 0 || touched ? [['touched', 'prototypes.modeTouched']] : []), ['game', 'prototypes.modeGame']];
  const modeSwitch = el('div', { class: 'segmented', role: 'group', 'aria-label': t('prototypes.modeAria'), 'data-testid': 'proto-mode' },
    modes.map(([mode, key]) =>
      el('button', { type: 'button', class: 'toggle', 'data-mode': mode, 'aria-pressed': (state.protoMode || 'defined') === mode ? 'true' : 'false',
        onclick: () => setMode(mode), text: t(key) })));
  const hint = el('span', { class: 'muted small' });
  const updateHint = () => {
    hint.textContent = t(game ? 'prototypes.explainGame' : touched ? 'prototypes.explainTouched' :
      state.protoView === 'type' ? 'prototypes.explainDefined' : 'prototypes.explainCards');
  };
  updateHint();
  const head = el('div', { class: 'proto-head' }, modeSwitch, hint);

  if (game) return el('div', { class: 'proto-panel' }, head, gameData());

  // Building blocks are edited in their own tab; here one line says how many there are and leads there.
  const blockLabel = editable ? t('blocks.openTab') : [t('tabs.blocks'), t('editor.readOnly')].join(' · ');
  const blocks = !touched && (o.blocks || []).length > 0 && el('div', { class: 'bp-strip', 'data-testid': 'proto-blocks' },
    el('span', { class: 'bp-gear', 'aria-hidden': 'true', text: '⚙' }),
    el('span', { class: 'muted small', text: t('blocks.inPrototypes', { n: o.blocks.length }) }),
    el('button', { type: 'button', class: 'linklike small', 'data-testid': 'proto-open-blocks', onclick: () => openBlock(undefined), text: blockLabel }));

  if (!list.length) {
    return el('div', { class: 'proto-panel' }, head,
      el('p', { class: 'muted ov-empty', text: t(touched ? 'prototypes.touchedEmpty' : 'prototypes.empty') }));
  }

  const search = el('input', { type: 'search', class: 'proto-filter', placeholder: t('prototypes.filter'), 'aria-label': t('prototypes.filterAria'), value: state.protoFilter,
    oninput: (e) => { state.protoFilter = e.target.value; refresh(); } });
  const missingBtn = missingCount > 0 && el('button', { type: 'button', class: 'files-toggle', 'data-testid': 'proto-missing-only', title: t('prototypes.noNameTitle'),
    onclick: () => { state.protoMissingOnly = !state.protoMissingOnly; refresh(); } },
  el('span', { text: t('prototypes.missingOnly') }), el('span', { class: 'files-count', text: String(missingCount) }));
  const clear = el('button', { type: 'button', class: 'linklike small pc-clear', text: t('files.clear'),
    onclick: () => {
      focusPrototypes(state, { mode: state.protoMode });
      search.value = '';
      refresh();
      search.focus();
    } });
  const viewButtons = [['name', 'prototypes.viewName'], ['type', 'prototypes.viewType']].map(([view, key]) =>
    el('button', { type: 'button', 'data-testid': `proto-view-${view}`, onclick: () => { state.protoView = view; updateHint(); refresh(); }, text: t(key) }));
  const count = el('span', { class: 'muted small files-summary', 'data-testid': 'proto-count' });
  // Two chip rows: the families (at most nine, whatever the size of the mod), then the types of the chosen family.
  const chips = el('div', { class: 'proto-types', role: 'group', 'aria-label': t('prototypes.familyAria'), 'data-testid': 'proto-family' });
  const typeChips = el('div', { class: 'proto-types proto-subtypes', role: 'group', 'aria-label': t('prototypes.typeAria'), 'data-testid': 'proto-type' });
  const content = el('div', { class: 'proto-content' });

  // ------------------------------------------------------------ rows

  const icon = (p, recipe = recipeOf(p)) => {
    const local = !touched && iconOf(p);
    const src = recipe?.iconUrl || (local && fileUrl(local));
    const fallback = () => el('span', { class: `fi-icon ${familyOf(p.type).icon}`, 'aria-hidden': 'true' });
    return src
      ? el('img', { class: 'thumb proto-thumb' + (recipe ? ' proto-recipe-thumb' : ''), loading: 'lazy', alt: '', src,
        onerror: (event) => event.currentTarget.replaceWith(fallback()) })
      : fallback();
  };

  const itemChip = (item) => el('span', { class: 'proto-item' + (item.type === 'fluid' ? ' fluid' : ''), title: item.type },
    item.iconUrl && el('img', { class: 'proto-item-icon', loading: 'lazy', alt: '', src: item.iconUrl,
      onerror: (event) => event.currentTarget.remove() }),
    item.amount != null && el('b', { text: fmtNum(item.amount) + '×' }),
    el('span', { class: 'mono', text: item.name }));

  function recipeLine(r, copyOf) {
    const side = (items, fallback) => el('span', { class: 'pc-side' },
      items.length ? items.map(itemChip) : el('span', { class: 'muted small',
        text: t(copyOf ? 'prototypes.fromLua' : fallback) }));
    const unknownBoth = copyOf && !r.ingredients.length && !r.results.length;
    return el('span', { class: 'proto-recipe', 'data-testid': 'proto-recipe' },
      unknownBoth ? el('span', { class: 'muted small', text: t('prototypes.fromLua') }) : [
        side(r.ingredients, 'recipes.noIngredients'),
        el('span', { class: 'proto-arrow', text: '→' }),
        side(r.results, 'recipes.noResults')],
      r.category && el('span', { class: 'muted small', text: r.category }),
      r.energyRequired != null && el('span', { class: 'pc-time' },
        el('span', { class: 'pc-clock', 'aria-hidden': 'true' }), t('recipes.seconds', { value: fmtNum(r.energyRequired) })));
  }

  const nameBlock = (p, recipe = recipeOf(p)) => el('span', { class: 'proto-names' },
    el('span', { class: 'mono proto-name', text: p.name }),
    p.displayName
      ? el('span', { class: 'muted small', text: p.displayName }) : null,
    missing(p) && el('span', { class: 'badge warning proto-noname', 'data-testid': 'proto-noname', title: t('prototypes.noNameTitle'), text: t('prototypes.noName') }),
    p.copyOf && el('span', { class: 'muted small', 'data-testid': 'proto-copy-of', title: t('prototypes.copyOfTitle'), text: t('prototypes.copyOf', { name: p.copyOf }) }),
    recipe && recipeLine(recipe, p.copyOf));

  const where = (p) => el('span', { class: 'muted small mono proto-where', text: `${p.file}:${p.line}` });

  const typeRow = (p) => el('button', { type: 'button', class: 'proto-row', 'data-testid': 'proto-row', title: t('readiness.action.open', { file: `${p.file}:${p.line}` }), onclick: () => openFile(p.file, p.line) },
    icon(p), nameBlock(p), el('span', { class: 'chip proto-type mono', title: p.type, text: p.type }), where(p),
    el('span', { class: 'ov-row-go', 'aria-hidden': 'true', text: '›' }));

  // Controls are siblings: the title opens the primary declaration and each source link has its own target.
  const source = (p) => `${p.file}:${p.line}`;
  const blockFiles = new Set((o.blocks || []).map(b => b.file));
  const openLabel = (p) => t('readiness.action.open', { file: source(p) });

  function copyButton(name) {
    const status = el('span', { class: 'pc-copy-status', role: 'status' });
    const button = el('button', { type: 'button', class: 'pc-copy', title: t('prototypes.copyId'),
      'aria-label': `${t('prototypes.copyId')} ${name}`, onclick: async () => {
        try {
          await navigator.clipboard.writeText(name);
          status.textContent = t('prototypes.copied');
        } catch { status.textContent = t('problems.copyFailed'); }
        setTimeout(() => { status.textContent = ''; }, 2500);
      } }, el('span', { class: 'pc-copy-icon', 'aria-hidden': 'true' }));
    return el('span', { class: 'pc-copy-wrap' }, button, status);
  }

  const nameRow = (group) => {
    const first = group.items[0];
    const display = group.items.find(p => p.displayName)?.displayName;
    const recipes = group.items.filter(p => recipeOf(p));
    const thumbnail = group.items.find(p => p.icon) ?? recipes[0] ?? first;
    const stats = prototypeStats(group);
    const copies = [...new Set(group.items.map(p => p.copyOf).filter(Boolean))];
    const sameFile = group.items.every(p => p.file === first.file);
    const block = !touched && group.items.find(p => blockFiles.has(p.file));
    const label = display || group.name;
    return el('article', { class: 'pc-card', 'aria-label': label, 'data-testid': 'proto-row' },
      el('div', { class: 'pc-top' },
        el('button', { type: 'button', class: 'pc-open', title: openLabel(first), onclick: () => openFile(first.file, first.line) },
          el('span', { class: 'pc-art' }, icon(thumbnail)),
          el('span', { class: 'pc-title' },
            el('strong', { text: label }),
            display && display !== group.name && el('span', { class: 'mono muted pc-id', text: group.name }),
            group.items.some(missing) && el('span', { class: 'badge warning proto-noname', 'data-testid': 'proto-noname',
              title: t('prototypes.noNameTitle'), text: t('prototypes.noName') }))),
        copyButton(group.name)),
      (stats.length || copies.length) > 0 && el('div', { class: 'pc-stats' },
        stats.map(([key, value]) => el('span', {}, t('prototypes.' + key), el('b', { text: fmtNum(value) }))),
        copies.map(name => el('span', { class: 'pc-origin', 'data-testid': 'proto-copy-of', title: t('prototypes.copyOfTitle'), text: t('prototypes.copyOf', { name }) }))),
      recipes.map(p => recipeLine(recipeOf(p), p.copyOf)),
      el('footer', { class: 'pc-footer' },
        group.items.map((p) => el('button', { type: 'button', class: 'pc-source', title: openLabel(p),
          'aria-label': `${p.type} · ${openLabel(p)}`, onclick: () => openFile(p.file, p.line) },
          el('span', { class: `fi-icon ${familyOf(p.type).icon}`, 'aria-hidden': 'true' }),
          el('span', { class: 'mono', text: p.type }),
          el('span', { class: 'muted mono', text: sameFile ? ':' + p.line : source(p) }))),
        (sameFile || block) && el('span', { class: 'pc-links' },
          sameFile && el('span', { class: 'pc-path mono muted', text: first.file, title: first.file }),
          block && el('button', { type: 'button', class: 'pc-block linklike', text: t('tabs.blocks'), title: blockLabel,
            onclick: () => openBlock(block.file) }))));
  };

  // ------------------------------------------------------------ content

  function refresh() {
    const filter = state.protoFilter.trim().toLowerCase();
    clear.hidden = !(filter || state.protoFamily || state.protoType || state.protoMissingOnly);
    const matchesText = (p) => matchesPrototype(p, filter, recipeOf(p));
    const base = list.filter((p) => matchesText(p) && (!state.protoMissingOnly || missing(p)));
    const shown = base.filter((p) => (!state.protoFamily || familyOf(p.type).id === state.protoFamily) && (!state.protoType || p.type === state.protoType));

    // Chips count what the text filters leave, so they say where the matches are.
    const chip = ({ mono, ...attrs }, iconClass, label, n, onclick) => el('button', {
      type: 'button', class: 'chip proto-chip', onclick, ...attrs, disabled: !n && attrs['aria-pressed'] !== 'true' ? true : null,
    }, iconClass && el('span', { class: `fi-icon ${iconClass}`, 'aria-hidden': 'true' }), el('span', { class: mono ? 'mono' : null, text: label }),
    el('span', { class: 'ov-count', text: String(n) }));
    const pick = (family, type) => {
      if (family !== state.protoFamily) state.protoTypesExpanded = false;
      state.protoFamily = family;
      state.protoType = type;
      refresh();
    };

    const focused = document.activeElement;
    const owner = chips.contains(focused) ? chips : typeChips.contains(focused) ? typeChips : null;
    const families = base.length === list.length ? allFamilies : groupByFamily(base);
    const familyCount = (id) => families.find((f) => f.id === id)?.items.length ?? 0;
    chips.replaceChildren(
      chip({ 'aria-pressed': state.protoFamily ? 'false' : 'true' }, null, t('prototypes.all'), base.length, () => pick('', '')),
      ...allFamilies.map((f) => chip({ 'data-family': f.id, 'aria-pressed': state.protoFamily === f.id ? 'true' : 'false' },
        f.icon, t(`prototypes.family.${f.id}`), familyCount(f.id), () => pick(state.protoFamily === f.id ? '' : f.id, ''))));

    const familyTypes = state.protoFamily ? types.filter(([type]) => familyOf(type).id === state.protoFamily) : [];
    typeChips.hidden = familyTypes.length < 2;
    if (!typeChips.hidden) {
      const counts = new Map(typeCounts(base));
      const visible = state.protoTypesExpanded || familyTypes.length <= TYPE_CHIPS + 1
        ? familyTypes
        : familyTypes.filter(([type], i) => i < TYPE_CHIPS || type === state.protoType);
      const hiddenCount = familyTypes.length - visible.length;
      // No "all types" chip: the family chip above already is that; a second click on the chosen type clears it.
      typeChips.replaceChildren(
        ...visible.map(([type]) => chip({ 'data-type': type, mono: true, 'aria-pressed': state.protoType === type ? 'true' : 'false' },
          null, type, counts.get(type) || 0, () => pick(state.protoFamily, state.protoType === type ? '' : type))),
        hiddenCount > 0 && el('button', { type: 'button', class: 'chip proto-chip proto-more', 'data-testid': 'proto-more-types', title: t('prototypes.moreTypes', { n: hiddenCount }),
          onclick: () => { state.protoTypesExpanded = true; refresh(); }, text: `+${hiddenCount}` }),
        state.protoTypesExpanded && familyTypes.length > TYPE_CHIPS + 1 && el('button', { type: 'button', class: 'linklike small', 'data-testid': 'proto-fewer-types',
          onclick: () => { state.protoTypesExpanded = false; refresh(); }, text: t('prototypes.fewerTypes') }));
    }

    if (owner) {
      const replacement = [...owner.querySelectorAll('button')].find(btn =>
        btn.dataset.type === focused.dataset.type && btn.dataset.family === focused.dataset.family &&
        btn.dataset.testid === focused.dataset.testid);
      (replacement ?? owner.querySelector('button') ?? search).focus({ preventScroll: true });
    }
    const groups = groupByName(shown);
    viewButtons[0].textContent = t('prototypes.viewName') + ' ' + groups.length;
    if (missingBtn) missingBtn.setAttribute('aria-pressed', state.protoMissingOnly ? 'true' : 'false');
    for (const button of viewButtons) button.setAttribute('aria-pressed', button.dataset.testid === `proto-view-${state.protoView}` ? 'true' : 'false');
    count.textContent = shown.length === list.length ? t('count.prototype', { n: list.length }) : `${t('count.prototype', { n: shown.length })} / ${list.length}`;

    if (!shown.length) {
      content.replaceChildren(el('p', { class: 'muted ov-empty', 'data-testid': 'proto-empty', text: t('prototypes.noMatch') }));
      return;
    }

    // Each section (and the by-name list) has its own row limit, so a big family never starves the ones after it.
    state.protoAllRows ||= new Set();
    const limited = (key, items) => (state.protoAllRows.has(key) ? items : items.slice(0, MAX_ROWS));
    const more = (key, total) => total > MAX_ROWS && !state.protoAllRows.has(key) && el('div', { class: 'proto-more-rows' },
      el('span', { class: 'muted small', text: t('prototypes.showing', { shown: MAX_ROWS, total }) }),
      el('button', { type: 'button', class: 'linklike small', 'data-testid': 'proto-show-all', onclick: () => { state.protoAllRows.add(key); refresh(); }, text: t('prototypes.showAll') }));

    if (state.protoView === 'name') {
      content.replaceChildren(el('div', { class: 'pc-grid' }, limited('name', groups).map(nameRow)),
        ...(groups.length > MAX_ROWS && !state.protoAllRows.has('name') ? [more('name', groups.length)] : []));
      return;
    }

    const forced = !!filter || !!state.protoFamily || state.protoMissingOnly;
    const sections = groupByFamily(shown).map((family) => {
      const breakdown = typeCounts(family.items);
      const section = el('details', { class: 'proto-family', 'data-family': family.id, open: !state.protoCollapsed.has(family.id) || forced },
        el('summary', {},
          el('span', { class: `fi-icon ${family.icon}`, 'aria-hidden': 'true' }),
          el('span', { text: t(`prototypes.family.${family.id}`) }),
          el('span', { class: 'ov-count', text: String(family.items.length) }),
          breakdown.length > 1 && el('span', { class: 'muted small proto-breakdown', text: breakdown.map(([type, n]) => `${type} ${n}`).join(' · ') })),
        el('div', { class: 'proto-list' }, limited(family.id, family.items).map(typeRow), more(family.id, family.items.length)));
      // While a filter or a chosen family forces sections open, opening is not the user's choice and must not forget a collapse.
      section.addEventListener('toggle', () => {
        if (!section.isConnected) return;
        if (!section.open) state.protoCollapsed.add(family.id);
        else if (!forced) state.protoCollapsed.delete(family.id);
      });
      return section;
    });
    content.replaceChildren(...sections);
  }

  refresh();
  return el('div', { class: 'proto-panel pc-panel' }, head, blocks,
    el('div', { class: 'files-viewbar proto-bar' }, search, missingBtn, el('div', { class: 'files-switch', role: 'group', 'aria-label': t('files.viewLabel') }, viewButtons), count),
    el('div', { class: 'pc-families' }, chips, clear), typeChips, content);
}
