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
    const table = await fs.open(file, 'r');
    try {
      const length = (await table.stat()).size;
      const buffer = Buffer.allocUnsafe(12 * 8192);
      if (length < 4 || (length - 4) % 12 || (await table.read(buffer, 0, 4)).bytesRead !== 4 ||
          buffer.readUInt32LE(0) !== 0x800) {
        issues.push('Invalid archive table: ' + name);
        continue;
      }
      // Keep batches aligned to complete hash, offset and length records.
      records: for (let left = length - 4; left > 0;) {
        const bytes = Math.min(left, buffer.length);
        for (let pos = 0; pos < bytes;) {
          const { bytesRead } = await table.read(buffer, pos, bytes - pos);
          if (!bytesRead) {
            issues.push('Truncated archive table: ' + name);
            break records;
          }
          pos += bytesRead;
        }
        left -= bytes;
        for (let i = 0; i < bytes; i += 12) {
          if (buffer.readUInt32LE(i + 4) + buffer.readUInt32LE(i + 8) > size) {
            issues.push('Archive entry exceeds file size: ' + partner);
            break records;
          }
          const id = buffer.readUInt32LE(i);
          if (!owners.has(id)) owners.set(id, partner);
          else if (owners.get(id) !== partner) {
            const pair = owners.get(id) + ' / ' + partner;
            conflicts.set(pair, (conflicts.get(pair) || 0) + 1);
          }
        }
      }
    } finally {
      await table.close();
    }
  }
  for (const [pair, count] of conflicts) issues.push('Shared archive entries (' + count + '): ' + pair);
}

async function iniSection(file, section) {
  const values = new Map();
  let data;
  try {
    data = await fs.readFile(file);
  } catch (err) {
    if (err.code === 'ENOENT') return values;
    throw err;
  }
  const text = data.toString(data[0] === 0xff && data[1] === 0xfe ? 'utf16le' : 'utf8');
  let active = false;
  for (const line of text.split(/\r?\n/)) {
    const header = line.trim().match(/^\[([^\]]+)\]/);
    if (header) active = header[1].toLowerCase() === section.toLowerCase();
    const field = active && line.match(/^\s*(\w+)\s*=\s*([+-]?\d+)/);
    if (field) values.set(field[1].toLowerCase(), Number(field[2]));
  }
  return values;
}

async function selectContributions(root, mod) {
  if (mod.settings === undefined) return mod.contributions;
  const { file, section, flags, choices = {}, requires = {}, defaults = {} } = mod.settings;
  const token = name => typeof name === 'string' && /^\w+$/.test(name);
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!token(file) || !file.startsWith('JC2') || !token(section) || !object(flags) ||
      !object(choices) || !object(requires) || !object(mod.contributions)) throw new Error('Invalid settings');
  const names = Object.keys(flags).sort();
  if (names.some(name => !token(name) || typeof flags[name] !== 'boolean'))
    throw new Error('Invalid INI flags');
  const frameworkPath = path.join(root, framework);
  const marker = await fs.readFile(path.join(frameworkPath, 'profile.txt'), 'utf8').catch(err => {
    if (err.code === 'ENOENT') return '';
    throw err;
  });
  const profile = marker.split(/\r?\n/, 1)[0];
  const selected = path.join(frameworkPath, 'config', /^[A-Za-z0-9_-]{1,64}$/.test(profile) ? profile : 'default', mod.id + '.ini');
  const saved = await fs.stat(selected).catch(err => {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  });
  const values = await iniSection(saved?.isFile() ? selected : path.join(root, file + '.ini'), section);
  const enabled = new Set(names.filter(name => values.get(name.toLowerCase()) ?? flags[name]));
  for (const [name, dependency] of Object.entries(requires)) {
    if (!names.includes(name) || !names.includes(dependency)) throw new Error('Invalid flag dependency');
  }
  for (const name of enabled) {
    if (Object.hasOwn(requires, name)) enabled.add(requires[name]);
  }
  let key = names.map(name => enabled.has(name) ? '1' : '0').join('');
  for (const name of Object.keys(choices).sort()) {
    const options = choices[name];
    if (!token(name) || !Array.isArray(options) || !options.length ||
        !options.every(Number.isInteger)) throw new Error('Invalid INI choices');
    key += String(Math.max(0, options.indexOf(values.get(name.toLowerCase()) ?? defaults[name]))).padStart(String(options.length - 1).length, '0');
  }
  if (!Object.hasOwn(mod.contributions, key)) throw new Error('Missing settings variant ' + key);
  return mod.contributions[key];
}

async function manifestAssets(root, folder, mod) {
  const items = await selectContributions(root, mod);
  if (!Array.isArray(items) || (!items.length && mod.settings === undefined)) throw new Error('Invalid contributions');
  const assets = [];
  for (const { asset, schema, operations } of items) {
    if (typeof asset !== 'string' || !asset || !/^[a-z0-9_.\/-]+$/.test(asset) ||
        /(^\/|\/$|\/\/|\.\.)/.test(asset) || typeof schema !== 'string' || !schema ||
        !Array.isArray(operations) || !operations.length)
      throw new Error('Invalid contribution');
    const name = path.win32.basename(asset);
    const target = { name, compatible: [] };
    assets.push(target);
    if (schema === 'jc2.asset-delta/1') {
      if (!/^[a-z0-9_.-]+\.(bin|eez|pal)$/.test(asset) || operations.length !== 1) throw new Error('Invalid asset delta target');
      const edit = operations[0];
      if (edit.op !== 'patch-asset' || !/^[a-f0-9]{64}$/.test(edit.payload_sha256) ||
          !/^[a-f0-9]{64}$/.test(edit.expect_sha256) || !Array.isArray(edit.sources) || !edit.sources.length)
        throw new Error('Invalid asset delta');
      const stat = await fs.lstat(path.join(folder, mod.id, edit.payload_sha256 + '.bin'));
      if (!stat.isFile() || !stat.size) throw new Error('Invalid asset delta payload');
      const variants = edit.loose ?? [];
      const hex = value => typeof value === 'string' && value.length > 0 && value.length <= 65536 &&
        value.length % 2 === 0 && /^[a-f0-9]+$/.test(value);
      if (!Array.isArray(variants) || variants.length > 8 || variants.some(item =>
          !/^[a-f0-9]{64}$/.test(item.expect_sha256) || !Array.isArray(item.replace) ||
          !item.replace.length || item.replace.length > 16 || item.replace.some(replacement =>
            !hex(replacement.before) || !hex(replacement.after))))
        throw new Error('Invalid compatible loose asset recipe');
      target.compatible = variants.map(item => item.expect_sha256);
      continue;
    }
    if (schema !== 'jc2.blz/1') {
      if (!asset.includes('/')) throw new Error('Expected jc2.blz/1 for ' + asset);
      continue;
    }
    if (!name.endsWith('.blz') || name.startsWith('.')) throw new Error('Invalid BLZ name');
    const directory = path.join(folder, mod.id);
    if (!(await fs.lstat(directory)).isDirectory()) throw new Error('Invalid payload folder');
    const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
    for (const edit of operations) {
      const { op, member, expect_sha256: expected, payload_sha256: payload = expected } = edit;
      if (!['replace-member', 'replace-block', 'patch-member', 'patch-block'].includes(op) ||
          (op.startsWith('patch-') && !Object.hasOwn(edit, 'payload_sha256')) || typeof member !== 'string' ||
          !/^[ -~]+$/.test(member) || !digest(expected) || !digest(payload))
        throw new Error('Invalid BLZ operation');
      const stat = await fs.lstat(path.join(directory, payload + '.bin'));
      if (!stat.isFile() || !stat.size) throw new Error('Invalid BLZ payload for ' + member);
    }
  }
  return assets;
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
  const targets = new Map();
  const folder = path.join(ac, 'mods');
  const manifests = (await entries(folder)).filter(e => e.isFile() && e.name.endsWith('.jc2mod.json'));
  for (const entry of manifests) {
    try {
      const file = path.join(folder, entry.name);
      const mod = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
      if (mod.version !== 1 || typeof mod.id !== 'string' || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(mod.id))
        throw new Error('Expected a v1 manifest with a dotted ID');
      const selected = await manifestAssets(root, folder, mod);
      if (ids.has(mod.id)) issues.push('Duplicate ID ' + mod.id + ': ' + ids.get(mod.id) + ', ' + entry.name);
      ids.set(mod.id, entry.name);
      for (const target of selected) {
        if (!targets.has(target.name)) targets.set(target.name, []);
        targets.get(target.name).push(target.compatible);
      }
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
  let compatibleFramework = false;
  try {
    const descriptor = JSON.parse(await fs.readFile(path.join(folder, 'jc2.asset-composition.jc2settings.json'), 'utf8'));
    compatibleFramework = descriptor.assetComposition?.['jc2.asset-delta/1']?.loose === true;
  } catch {}
  for (const [name, recipes] of targets) {
    const loose = assets.get(name);
    if (!loose) continue;
    if (composer && enabled && compatibleFramework && loose.length === 1 && recipes.length === 1 && recipes[0].length) {
      const digest = await fs.readFile(path.join(root, loose[0])).then(hash, () => '');
      if (recipes[0].includes(digest)) continue;
    }
    issues.push('Overrides composition: ' + loose.join(', '));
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
