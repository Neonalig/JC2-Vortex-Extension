const fs = require('fs').promises;
const path = require('path');
const { framework } = require('./installer');
const { inspect, hash } = require('./patch');

async function entries(dir) {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

async function checkArchives(root, issues) {
  const dir = path.join(root, 'archives_win32');
  const files = new Map();
  for (const entry of await entries(dir)) {
    if (entry.isFile() && /^x_.+\.(tab|arc)$/i.test(entry.name)) {
      files.set(entry.name.toLowerCase(), entry.name);
    }
  }
  const owners = new Map();
  const conflicts = new Map();
  for (const [key, name] of files) {
    const partner = files.get(key.slice(0, -3) + (key.endsWith('tab') ? 'arc' : 'tab'));
    if (!partner) {
      issues.push('Missing archive partner for ' + name);
      continue;
    }
    if (key.endsWith('arc')) continue;
    const file = path.join(dir, name);
    const size = (await fs.stat(path.join(dir, partner))).size;
    if ((await fs.stat(file)).size > 16 * 1024 * 1024) {
      issues.push('Table too large to scan: ' + name);
      continue;
    }
    const table = await fs.readFile(file);
    if (table.length < 4 || (table.length - 4) % 12 !== 0 || table.readUInt32LE(0) !== 0x800) {
      issues.push('Invalid archive table: ' + name);
      continue;
    }
    // A JC2 TAB stores one hash, offset and length per asset.
    for (let i = 4; i < table.length; i += 12) {
      if (table.readUInt32LE(i + 4) + table.readUInt32LE(i + 8) > size) {
        issues.push('Archive entry exceeds file size: ' + partner);
        break;
      }
      const id = table.readUInt32LE(i);
      if (!owners.has(id)) owners.set(id, partner);
      else {
        const pair = owners.get(id) + ' / ' + partner;
        conflicts.set(pair, (conflicts.get(pair) || 0) + 1);
      }
    }
  }
  for (const [pair, count] of conflicts) issues.push('Shared archive entries (' + count + '): ' + pair);
}

async function scan(root) {
  const issues = [];
  const assets = new Map();
  async function walk(dir) {
    for (const entry of await entries(dir)) {
      const name = entry.name.toLowerCase();
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && name !== 'jc2assetcomposition-generated') await walk(file);
      if (!entry.isFile() || name === '__folder_managed_by_vortex'
          || /^(separate_files\.(arc|tab)|desktop\.ini|thumbs\.db)$/.test(name)
          || /\.(disabled|vortex_backup)$/.test(name)) continue;
      if (!assets.has(name)) assets.set(name, []);
      assets.get(name).push(path.relative(root, file));
    }
  }
  await walk(path.join(root, 'dropzone'));
  for (const paths of assets.values()) {
    if (paths.length > 1) issues.push('Duplicate override: ' + paths.join(' / '));
  }

  const names = async dir => (await entries(dir)).filter(e => e.isFile()).map(e => e.name.toLowerCase());
  const files = await names(root);
  const plugins = [...files, ...await names(path.join(root, 'scripts')), ...await names(path.join(root, 'plugins'))];
  const count = plugins.filter(n => n.endsWith('.asi')).length;
  const composer = plugins.includes('jc2assetcomposition.asi');
  const ac = path.join(root, framework);
  const enabled = (await names(ac)).includes('compose.enabled');
  const ids = new Map();
  const targets = new Set();
  const manifests = (await entries(path.join(ac, 'mods'))).filter(e => e.isFile() && e.name.endsWith('.jc2mod.json'));
  for (const entry of manifests) {
    try {
      const mod = JSON.parse(await fs.readFile(path.join(ac, 'mods', entry.name), 'utf8'));
      if (mod.version !== 1 || typeof mod.id !== 'string' || !/^[a-z0-9.-]{1,80}$/.test(mod.id) ||
          !mod.id.includes('.') || !Array.isArray(mod.contributions) || !mod.contributions.length) {
        throw new Error('Expected a v1 manifest with a dotted ID and contributions');
      }
      if (ids.has(mod.id)) issues.push('Duplicate ID ' + mod.id + ': ' + ids.get(mod.id) + ', ' + entry.name);
      ids.set(mod.id, entry.name);
      for (const item of mod.contributions) targets.add(path.win32.basename(item.asset).toLowerCase());
    } catch (err) {
      issues.push(entry.name + ': ' + err.message);
    }
  }

  let loader = 'Missing';
  if (files.includes('dinput8.dll')) {
    const dll = await fs.readFile(path.join(root, 'dinput8.dll'));
    const pkg = require('./packages.json').loader;
    loader = hash(dll) === pkg.dllSha256
      ? 'Ultimate ASI Loader ' + pkg.version : 'Existing dinput8.dll (unverified)';
  } else if (files.some(n => /^(version|dsound|winmm|xinput1_3|xinput9_1_0)\.dll$/.test(n))) {
    loader = 'Possible alternate loader';
  }
  if ((count || manifests.length) && loader !== 'Missing' && !loader.startsWith('Ultimate')) {
    issues.push('Verify the existing loader supports Win32 InitializeASI.');
  }
  if (manifests.length && !composer) issues.push('Install JC2 Asset Composition for the deployed manifests.');
  if (manifests.length && composer && !enabled) issues.push('Composition disabled. Check JC2AssetComposition/compose.enabled.');
  for (const name of targets) {
    if (assets.has(name)) issues.push('Overrides composition: ' + assets.get(name).join(', '));
  }
  await checkArchives(root, issues);
  const { patch, digest, build } = await inspect(root);
  if (patch === 'Unsupported executable') issues.push('Unsupported executable. Patching is disabled.');
  if (count && !build?.startsWith('Steam')) issues.push('Check ASI compatibility. The JC2 plugins were tested on Steam 1.0.0.2.');
  const diagnostics = issues.slice();
  if (loader === 'Missing') issues.push('Install the Win32 ASI loader.');
  if (patch === 'Available') issues.push('4 GB patch available.');
  const report = [
    'Executable: ' + (build || 'Unrecognized build'),
    '4 GB patch: ' + patch,
    'ASI loader: ' + loader,
    'Asset Composition: ' + (composer ? (enabled ? 'Enabled' : 'Disabled') : (manifests.length ? 'Missing' : 'Optional')),
    assets.size + ' loose assets, ' + count + ' ASI plugins, ' + manifests.length + ' manifests',
    '', ...(issues.length ? issues : ['No issues detected.']),
  ].join('\n');
  return { report, issues, diagnostics, loader, composer, needsFramework: manifests.length > 0, patch, build, digest };
}

module.exports = { scan };
