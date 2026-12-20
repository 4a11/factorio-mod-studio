const ITEM_TYPES = new Set([
  'item', 'ammo', 'armor', 'blueprint', 'blueprint-book', 'capsule', 'copy-paste-tool', 'deconstruction-item', 'gun',
  'item-with-entity-data', 'item-with-inventory', 'item-with-label', 'item-with-tags', 'module', 'rail-planner', 'repair-tool',
  'selection-tool', 'spidertron-remote', 'tool', 'upgrade-item', 'space-platform-starter-pack',
]);
const OTHER_TYPES = new Set([
  'item-group', 'item-subgroup', 'custom-input', 'shortcut', 'sprite', 'font', 'gui-style', 'virtual-signal', 'damage-type',
  'autoplace-control', 'noise-layer', 'noise-expression', 'noise-function', 'map-settings', 'map-gen-presets', 'tips-and-tricks-item',
  'tips-and-tricks-item-category', 'tutorial', 'sound', 'ambient-sound', 'mouse-cursor', 'utility-constants', 'utility-sounds',
  'utility-sprites', 'equipment-grid', 'trivial-smoke', 'collision-layer', 'airborne-pollutant', 'surface-property', 'impact-category',
]);

/** Families in display order: [id, icon class, does a prototype type belong to it]. "entities" takes everything not matched before it. */
const FAMILIES = [
  ['items', 'fi-item', (type) => ITEM_TYPES.has(type)],
  ['recipes', 'fi-recipe', (type) => type === 'recipe'],
  ['technologies', 'fi-tech', (type) => type === 'technology'],
  ['fluids', 'fi-drop', (type) => type === 'fluid'],
  ['equipment', 'fi-grid', (type) => type.endsWith('-equipment')],
  ['tiles', 'fi-tile', (type) => type === 'tile'],
  ['settings', 'fi-sliders', (type) => type.endsWith('-setting')],
  ['misc', 'fi-file', (type) => OTHER_TYPES.has(type) || type.endsWith('-category') || type.endsWith('-achievement')],
  ['entities', 'fi-cube', () => true],
];
const FAMILY_ORDER = ['items', 'recipes', 'technologies', 'entities', 'fluids', 'equipment', 'tiles', 'settings', 'misc'];

/** The family a prototype type belongs to: { id, icon }. */
export function familyOf(type) {
  const [id, icon] = FAMILIES.find(([, , test]) => test(type));
  return { id, icon };
}

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const byType = (a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0);

/** Prototypes grouped by family in display order: [{ id, icon, items }], each sorted by type, then name. */
export function groupByFamily(list) {
  const groups = new Map();
  for (const p of list) {
    const family = familyOf(p.type);
    if (!groups.has(family.id)) groups.set(family.id, { ...family, items: [] });
    groups.get(family.id).items.push(p);
  }
  for (const group of groups.values()) group.items.sort((a, b) => byType(a, b) || byName(a, b));
  return FAMILY_ORDER.filter((id) => groups.has(id)).map((id) => groups.get(id));
}

/** One entry per name: [{ name, items }] sorted by name; items in family order (item before recipe before entity ...). */
export function groupByName(list) {
  const groups = new Map();
  for (const p of list) {
    if (!groups.has(p.name)) groups.set(p.name, { name: p.name, items: [] });
    groups.get(p.name).items.push(p);
  }
  const rank = (p) => FAMILY_ORDER.indexOf(familyOf(p.type).id);
  for (const group of groups.values()) group.items.sort((a, b) => rank(a) - rank(b) || byType(a, b));
  return [...groups.values()].sort(byName);
}

/** Types with their counts, in family order and then by count: [[type, n]]. */
export function typeCounts(list) {
  const counts = new Map();
  for (const p of list) counts.set(p.type, (counts.get(p.type) || 0) + 1);
  const rank = (type) => FAMILY_ORDER.indexOf(familyOf(type).id);
  return [...counts].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

// Names can repeat across files. Each declaration must use its own recipe.
export function indexRecipes(recipes) {
  const key = (entry) => JSON.stringify([entry.name, entry.file, entry.line]);
  const bySite = new Map(recipes.map((recipe) => [key(recipe), recipe]));
  return (prototype) => prototype.type === 'recipe' ? bySite.get(key(prototype)) : undefined;
}

export function matchesPrototype(p, filter, recipe) {
  if (!filter) return true;
  const includes = (value) => value?.toLowerCase().includes(filter);
  return [p.name, p.displayName, p.type, p.file, p.copyOf].some(includes) ||
    !!recipe && (recipe.ingredients.some(i => includes(i.name)) || recipe.results.some(i => includes(i.name)));
}

export function prototypeStats(group) {
  const stats = [];
  for (const key of ['stackSize', 'inventorySize', 'maxHealth', 'craftingSpeed']) {
    const values = [...new Set(group.items.map(p => p.details?.[key]).filter(Number.isFinite))];
    if (values.length === 1) stats.push([key, values[0]]);
  }
  return stats;
}
