const game = 'justcause2';

// Keep Nexus IDs for the stock categories. Vortex preserves custom IDs above 1000 on sync.
const categories = {
  1: 'Just Cause 2',
  2: 'Miscellaneous',
  3: 'Saved Games',
  4: 'Audio',
  5: 'Models and Textures',
  819001: 'Animation',
  819002: 'Black Market',
  819003: 'Bug Fixes',
  819004: 'Characters and Skins',
  819005: 'Cheats',
  819006: 'Environment',
  819007: 'Frameworks',
  819008: 'Gameplay',
  819009: 'Grappling Hook',
  819010: 'Missions',
  819011: 'Movement',
  819012: 'Overhauls',
  819013: 'Patches',
  819014: 'Performance',
  819015: 'User Interface',
  819016: 'Utilities',
  819017: 'Vehicles',
  819018: 'Visuals and Graphics',
  819019: 'Weapons',
  819020: 'Weather and Lighting',
};

function categoryId(state, name) {
  const current = state.persistent?.categories?.[game] || {};
  const id = Object.keys(categories).find(key => categories[key] === name);
  if (current[id]) return id;
  return Object.keys(current).find(key => current[key]?.name?.toLowerCase() === name.toLowerCase()) ?? id;
}

function ensureCategories(api, actions) {
  const state = api.getState();
  const current = state.persistent?.categories?.[game] || {};
  const root = categoryId(state, categories[1]);
  let order = Math.max(0, ...Object.values(current).map(c => Number(c?.order) || 0));
  for (const [id, name] of Object.entries(categories)) {
    if (current[categoryId(state, name)]) continue;
    const category = { name, order: ++order };
    if (id !== '1') category.parentCategory = root;
    api.store.dispatch(actions.setCategory(game, id, category));
  }
}

module.exports = { categoryId, ensureCategories };
