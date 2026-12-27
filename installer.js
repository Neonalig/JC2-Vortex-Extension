const path = require('path').win32;

const loose = new Set(('asb bin blz bmp csv dds eez ee ent flz lod model pfx rbm rbn rbs ' +
  'sarc tga xml anim hkx mtx pfxc aaf cob cso nlz afsm epe mvdoll').split(' '));
const framework = 'AssetComposition';
const marker = framework + '\\compose.enabled';
const manifest = /\.jc2mod\.json(?:\.disabled)?$/i;
const settings = /\.jc2settings\.json$/i;

function partsOf(source) {
  const parts = source.split(/[\\/]/);
  if (parts.some(part => !part || /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) ||
    /^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3]) *(?:\.|$)|~\d+(?:\.|$)/i.test(part))) {
    throw new Error('Invalid archive path: ' + source);
  }
  return parts;
}

function target(parts, plugins) {
  const lower = parts.map(p => p.toLowerCase());
  const file = lower.pop();
  const ext = path.extname(file).slice(1);
  if (lower.some(p => ['__macosx', 'assetcomposition-generated', 'jc2assetcomposition-generated', 'generated-staging',
    'backup', 'backups', 'original', 'vanilla', 'screenshots', 'fomod'].includes(p)) ||
    file.startsWith('._') || file === 'desktop.ini' || /^separate_files\.(arc|tab)$/.test(file)) return;

  const ac = lower.findLastIndex(p => p === 'assetcomposition' || p === 'jc2assetcomposition');
  if (ac >= 0) {
    const dirs = lower.slice(ac + 1);
    if (!dirs.length && file === 'compose.enabled') return marker;
    if (dirs[0] === 'mods' && (dirs.length > 1 || manifest.test(file) || settings.test(file)))
      return path.join(framework, ...dirs, file);
    return;
  }
  if (manifest.test(file) || settings.test(file)) return path.join(framework, 'mods', file);
  if (['arc', 'tab'].includes(ext)) {
    if (/^x_.+\.(arc|tab)$/.test(file)) return path.join('archives_win32', file);
    throw new Error('Unsupported archive replacement: ' + file + '. Install only matching x_ archives.');
  }
  if (lower.includes('dlc') || lower.includes('archives_win32')) return;
  if (ext === 'fsb' && lower.includes('fmod')) return path.join('sound', 'fmod', file);
  const sibling = name => plugins.has([...lower, name + '.asi'].join('\\'));
  const folder = lower.at(-1);
  if (folder === 'panaumaptools' && !lower.includes('dropzone') && ['settlements.csv', 'license.txt', 'notice.txt'].includes(file))
    return path.join('PanauMapTools', file);
  if (folder && !lower.includes('dropzone') && ['csv', 'json', 'dat', 'txt'].includes(ext) &&
      plugins.has([...lower.slice(0, -1), folder + '.asi'].join('\\'))) {
    const root = lower.slice(0, -1).findLast(p => ['scripts', 'plugins'].includes(p));
    return path.join(root || '', folder, file);
  }
  if (loose.has(ext) || (ext === 'sst' && lower.includes('dropzone'))) return path.join('dropzone', file);
  if (lower.includes('dropzone')) return;
  if (ext === 'asi' || ext === 'ini' || file === 'jc2shadowshaders.dat' || (ext === 'dat' && sibling(path.parse(file).name)) ||
    (ext === 'dll' && /^(jc2.+|dinput8|dxgi|d3d10|winmm|version|dsound|xinput1_3|xinput9_1_0)\.dll$/.test(file))) {
    const root = lower.findLast(p => ['scripts', 'plugins'].includes(p));
    return root ? path.join(root, file) : file;
  }
}

class UnsupportedArchive extends Error {}

function guidance(files) {
  const has = pattern => files.some(file => pattern.test(file));
  if (has(/\.sav$/i)) return 'Save games require manual installation. Close JC2 and back up your saves first.';
  if (has(/\.ct$/i)) return 'Open the table in Cheat Engine.';
  if (has(/\.(zip|rar|7z)$/i)) return 'Extract the nested archives and drop the desired archive onto Mods.';
  if (has(/\.(exe|msi|bat|cmd|ps1|py|sh|jar|vbs|scr|reg|lnk|dll)$/i))
    return 'Check the mod page for separate program, script or DLL instructions.';
  if (has(/\.fsb$/i)) return 'Place sound banks under sound/fmod in the archive.';
  if (files.length && files.every(file => /\.(txt|md|pdf|rtf|docx?|png|jpe?g|gif|webp|url)$/i.test(file)))
    return 'Only documentation or pictures found. Check the mod page for the main download.';
  return 'Check the mod instructions or repackage the desired option.';
}

function plan(files, skipped = []) {
  const groups = new Map();
  const plugins = new Set(files.filter(f => /\.asi$/i.test(f)).map(f => f.replaceAll('/', '\\').toLowerCase()));
  const seen = new Set();
  for (const source of files) {
    if (/[\\/]$/.test(source)) {
      partsOf(source.slice(0, -1));
      continue;
    }
    const destination = target(partsOf(source), plugins);
    if (!destination) {
      if (/\.(sav|ct|zip|rar|7z|exe|msi|bat|cmd|ps1|py|sh|jar|vbs|scr|reg|lnk|dll|fsb)$/i.test(source)) skipped.push(source);
      continue;
    }
    const normalized = source.replaceAll('/', '\\').toLowerCase();
    if (seen.has(normalized)) throw new Error('Duplicate archive path: ' + source);
    seen.add(normalized);
    if (!groups.has(destination)) groups.set(destination, []);
    groups.get(destination).push(source);
  }
  for (const dest of groups.keys()) {
    if (dest.startsWith('archives_win32\\')) {
      const other = dest.slice(0, -3) + (dest.endsWith('.arc') ? 'tab' : 'arc');
      if (!groups.has(other)) throw new Error('Missing archive partner: ' + other);
      const folders = name => groups.get(name).map(s => path.dirname(s.replaceAll('/', '\\')).toLowerCase()).sort();
      const dirs = folders(dest);
      if (new Set(dirs).size !== dirs.length || JSON.stringify(dirs) !== JSON.stringify(folders(other))) {
        throw new Error('Keep each ARC and TAB pair together in one folder: ' + dest);
      }
    }
  }
  if (!groups.size) throw new UnsupportedArchive(guidance(files.filter(f => !/[\\/]$/.test(f))));
  return groups;
}

function components(groups) {
  const entries = [];
  for (const [destination, sources] of groups) {
    for (const source of sources) {
      const dirs = source.split(/[\\/]/).slice(0, -1);
      const root = dirs.findIndex(p => /^(dropzone|assetcomposition|jc2assetcomposition|archives_win32|scripts|plugins|sound|fmod)$/i.test(p) ||
        (destination.startsWith('dropzone\\') && /^(textures|models|meshes|gui|effects|assets)$/i.test(p)));
      const sidecar = dirs.length && destination.toLowerCase().startsWith(dirs.at(-1).toLowerCase() + '\\');
      const depth = root >= 0 ? root : dirs.length - (sidecar ? 1 : 0);
      entries.push({ source, destination, dirs, depth });
    }
  }
  // The first distinguishing folder owns the variant, including files in sibling subfolders.
  const branches = new Set();
  const counts = new Map();
  for (const entry of entries) {
    entry.prefixes = entry.dirs.map((_, i) => entry.dirs.slice(0, i + 1).join('\\').toLowerCase());
    if (groups.get(entry.destination).length === 1) continue;
    for (const prefix of entry.prefixes) {
      const key = entry.destination + '|' + prefix;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  for (const { destination, prefixes } of entries) {
    if (groups.get(destination).length === 1 || !prefixes.length) continue;
    branches.add(prefixes.find(prefix => counts.get(destination + '|' + prefix) === 1) ?? prefixes.at(-1));
  }
  const folders = new Map();
  const parents = new Set();
  for (const { source, destination, dirs, depth, prefixes } of entries) {
    const branch = prefixes.findLastIndex(prefix => branches.has(prefix));
    const size = branch < 0 ? depth : branch + 1;
    const label = dirs.slice(0, size).join('\\');
    for (let i = 0; i < size - 1; i++) parents.add(prefixes[i]);
    const key = label.toLowerCase();
    if (!folders.has(key)) folders.set(key, { label: label || 'Top Folder', files: new Map() });
    const unit = folders.get(key);
    if (unit.files.has(destination)) throw new Error('Duplicate destination in ' + unit.label + ': ' + destination);
    unit.files.set(destination, source);
  }
  const units = [...folders.values()];
  for (const [key, unit] of folders) {
    const common = !key || /(^|\\)(common|shared|required|core|base|main)$/i.test(key) || parents.has(key);
    unit.required = common && [...unit.files.keys()].every(dest => groups.get(dest).length === 1);
    unit.optional = /(^|\\)(optional|extras?|add[ -]?ons?)\b/i.test(key);
  }
  return units;
}

function conflict(units) {
  const seen = new Set();
  for (const unit of units) {
    for (const destination of unit.files.keys()) {
      if (seen.has(destination)) return destination;
      seen.add(destination);
    }
  }
}

async function install(groups, select, activate) {
  const instructions = [];
  const units = components(groups);
  let selected = units;
  if (units.length > 1) {
    selected = await select(units);
    if (!selected.length || conflict(selected) || units.some(unit => unit.required && !selected.includes(unit)))
      throw new Error('Invalid component selection.');
    const sources = new Set(selected.flatMap(unit => [...unit.files.values()]));
    groups = new Map([...groups].map(([dest, files]) => [dest, files.filter(file => sources.has(file))])
      .filter(([, files]) => files.length));
  }
  for (let [destination, [source]] of groups) {
    if (destination === marker && !groups.has('assetcomposition.asi') && groups.size > 1) continue;
    if (destination.endsWith('.jc2mod.json.disabled')) {
      const enabled = destination.slice(0, -9);
      if (!groups.has(enabled) && await activate(enabled)) destination = enabled;
    }
    instructions.push({ type: 'copy', source, destination });
  }
  if (units.length > 1 && units.some(unit => !unit.required)) {
    const labels = selected.filter(unit => !unit.required).map(unit => unit.label);
    instructions.push({ type: 'attribute', key: 'variant', value: labels.join(', ') || 'Base' });
  }
  return { instructions };
}

module.exports = { plan, install, marker, framework, guidance, conflict, UnsupportedArchive };
