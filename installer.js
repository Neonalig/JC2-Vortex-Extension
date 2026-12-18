const path = require('path').win32;

const loose = new Set(('asb bin blz bmp csv dds eez ee ent flz lod model pfx rbm rbn rbs ' +
  'sarc tga xml anim hkx mtx pfxc aaf cob cso').split(' '));
const framework = 'JC2AssetComposition';
const marker = framework + '\\compose.enabled';
const manifest = /\.jc2mod\.json(?:\.disabled)?$/i;
const settings = /\.jc2settings\.json$/i;

function partsOf(source) {
  const parts = source.split(/[\\/]/);
  if (parts.some(part => !part || /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error('Invalid archive path: ' + source);
  }
  return parts;
}

function target(parts) {
  const lower = parts.map(p => p.toLowerCase());
  const file = lower.pop();
  const ext = path.extname(file).slice(1);
  if (lower.some(p => ['__macosx', 'jc2assetcomposition-generated', 'generated-staging',
    'backup', 'backups', 'original', 'vanilla', 'screenshots', 'fomod'].includes(p)) ||
    file.startsWith('._') || /^separate_files\.(arc|tab)$/.test(file)) return;

  const ac = lower.lastIndexOf('jc2assetcomposition');
  if (ac >= 0) {
    const dirs = lower.slice(ac + 1);
    if (!dirs.length && file === 'compose.enabled') return marker;
    if (dirs[0] === 'mods' && ((dirs.length === 1 && (manifest.test(file) || settings.test(file))) ||
      (dirs.length === 2 && (ext === 'dds' || /^[a-f0-9]{64}\.bin$/.test(file)))))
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
  if (lower.at(-1) === 'jc2panaumaptools' && ['settlements.csv', 'license.txt', 'notice.txt'].includes(file))
    return path.join('JC2PanauMapTools', file);
  if (loose.has(ext)) return path.join('dropzone', file);
  if (lower.includes('dropzone')) return;
  if (ext === 'asi' || ext === 'ini' || file === 'jc2shadowshaders.dat' ||
    (ext === 'dll' && /^(jc2.+|dinput8|dxgi|d3d10|winmm|version|dsound|xinput1_3|xinput9_1_0)\.dll$/.test(file))) {
    const folder = lower.findLast(p => ['scripts', 'plugins'].includes(p));
    return folder ? path.join(folder, file) : file;
  }
}

function plan(files) {
  const groups = new Map();
  for (const source of files) {
    if (/[\\/]$/.test(source)) continue;
    const destination = target(partsOf(source));
    if (!destination) continue;
    if (!groups.has(destination)) groups.set(destination, []);
    groups.get(destination).push(source);
  }
  for (const dest of groups.keys()) {
    if (dest.startsWith('archives_win32\\')) {
      const other = dest.slice(0, -3) + (dest.endsWith('.arc') ? 'tab' : 'arc');
      if (!groups.has(other)) throw new Error('Missing archive partner: ' + other);
      const folders = name => groups.get(name).map(s => path.dirname(s).toLowerCase()).sort();
      const dirs = folders(dest);
      if (new Set(dirs).size !== dirs.length || JSON.stringify(dirs) !== JSON.stringify(folders(other))) {
        throw new Error('Keep each ARC and TAB pair together in one folder: ' + dest);
      }
    }
  }
  if (!groups.size) throw new Error('No supported JC2 files. Check the mod instructions or repackage the desired option.');
  return groups;
}

async function install(groups, choose, activate) {
  const instructions = [];
  const decisions = new Map();
  for (let [destination, sources] of groups) {
    if (destination === marker && !groups.has('jc2assetcomposition.asi') && groups.size > 1) continue;
    if (destination.endsWith('.jc2mod.json.disabled')) {
      const enabled = destination.slice(0, -9);
      if (!groups.has(enabled) && await activate(enabled)) destination = enabled;
    }
    let source = sources[0];
    if (sources.length > 1) {
      const folders = sources.map(s => path.dirname(s).toLowerCase());
      const key = JSON.stringify([...folders].sort());
      const reusable = new Set(folders).size === sources.length;
      if (reusable && decisions.has(key)) source = sources[folders.indexOf(decisions.get(key))];
      else {
        source = await choose(destination, sources);
        if (reusable) decisions.set(key, path.dirname(source).toLowerCase());
      }
    }
    instructions.push({ type: 'copy', source, destination });
  }
  return { instructions };
}

module.exports = { plan, install, marker, framework };
