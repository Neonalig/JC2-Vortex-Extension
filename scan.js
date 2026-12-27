const fs = require('fs').promises;
const path = require('path');
const { framework } = require('./installer');
const { inspect, hash } = require('./patch');
const { settingsDescriptors } = require('./mod-settings');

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

/** Returns the contribution list a manifest's saved settings select, or undefined when the settings cannot be read. */
async function selectContributions(root, mod) {
  if (mod.settings === undefined) return mod.contributions;
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!object(mod.settings) || !object(mod.contributions)) return;
  const { file, section, flags, choices = {}, requires = {}, defaults = {} } = mod.settings;
  if (typeof file !== 'string' || !/^\w+$/.test(file) || typeof section !== 'string' || !object(flags) ||
      !object(choices) || !object(requires) || !object(defaults)) return;
  const names = Object.keys(flags).sort();
  const frameworkPath = path.join(root, framework);
  const marker = await fs.readFile(path.join(frameworkPath, 'profile.txt'), 'utf8').catch(err => {
    if (err.code === 'ENOENT') return '';
    throw err;
  });
  const profile = marker.split(/\r?\n/, 1)[0];
  const id = typeof mod.id === 'string' && mod.id && !/[\\/:]|\.\./.test(mod.id) ? mod.id : undefined;
  const selected = id && path.join(frameworkPath, 'config', /^[A-Za-z0-9_-]{1,64}$/.test(profile) ? profile : 'default', id + '.ini');
  const saved = selected && await fs.stat(selected).catch(err => {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  });
  const values = await iniSection(saved?.isFile() ? selected : path.join(root, file + '.ini'), section);
  const enabled = new Set(names.filter(name => values.get(name.toLowerCase()) ?? flags[name]));
  for (const name of enabled) {
    if (Object.hasOwn(requires, name)) enabled.add(requires[name]);
  }
  let key = names.map(name => enabled.has(name) ? '1' : '0').join('');
  for (const name of Object.keys(choices).sort()) {
    const options = choices[name];
    if (!Array.isArray(options) || !options.length) return;
    key += String(Math.max(0, options.indexOf(values.get(name.toLowerCase()) ?? defaults[name]))).padStart(String(options.length - 1).length, '0');
  }
  return mod.contributions[key];
}

function acceptsRebuild(asset, rule, edit) {
  if (!Array.isArray(rule?.extensions) || !rule.extensions.includes(path.win32.extname(asset)) ||
      path.win32.basename(asset) !== asset) return false;
  const ranges = rule.integers ?? {};
  return typeof ranges === 'object' && !Array.isArray(ranges) && Object.entries(ranges).every(([key, range]) =>
    Array.isArray(range) && range.length === 2 && range.every(Number.isSafeInteger) && range[0] <= range[1] &&
    (!Object.hasOwn(edit, key) || (Number.isSafeInteger(edit[key]) && edit[key] >= range[0] && edit[key] <= range[1])));
}

/** Returns accepted loose file digests, or '*' for a rebuild declared by the installed framework. */
function looseBases(item, capability) {
  if (capability?.loose !== true || !Array.isArray(item.operations) || item.operations.length !== 1) return [];
  const edit = item.operations[0];
  if (typeof edit?.op !== 'string') return [];
  const rules = capability.looseOperations;
  if (edit.op === 'patch-asset') {
    if (!Array.isArray(edit.loose)) return [];
    const digests = [];
    for (const variant of edit.loose) {
      if (typeof variant?.rebuild === 'string') {
        if (acceptsRebuild(item.asset, rules?.[variant.rebuild], variant)) return ['*'];
      } else if (typeof variant?.expect_sha256 === 'string' && /^[a-f0-9]{64}$/.test(variant.expect_sha256)) {
        digests.push(variant.expect_sha256);
      }
    }
    return digests;
  }
  if (!acceptsRebuild(item.asset, rules?.[edit.op], edit) || edit.deflate || 'payload_sha256' in edit ||
      'loose' in edit || !Array.isArray(edit.sources) || edit.sources.length !== 1) return [];
  const hash = edit.sources[0]?.hash;
  return Number.isInteger(hash) && hash > 0 && hash <= 0xffffffff &&
    typeof edit.expect_sha256 === 'string' && /^[a-f0-9]{64}$/.test(edit.expect_sha256) ? ['*'] : [];
}

async function manifestAssets(root, mod, capabilities) {
  const items = await selectContributions(root, mod);
  if (!Array.isArray(items)) return [];
  const assets = [];
  for (const item of items) {
    if (typeof item?.asset !== 'string' || !item.asset) continue;
    const compatible = looseBases(item, capabilities?.[item.schema]);
    assets.push({ name: path.win32.basename(item.asset).toLowerCase(), compatible });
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
      if (entry.isDirectory() && name !== 'assetcomposition-generated') await walk(file);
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
  const composer = plugins.includes('assetcomposition.asi');
  const ac = path.join(root, framework);
  const enabled = (await names(ac)).includes('compose.enabled');
  const ids = new Map();
  const targets = new Map();
  const folder = path.join(ac, 'mods');
  const descriptors = await settingsDescriptors(folder);
  const settings = new Map();
  let capabilities;
  for (const [file, descriptor] of descriptors) {
    if (file.toLowerCase() === 'jc2.asset-composition.jc2settings.json' || descriptor?.id === 'jc2.asset-composition') {
      capabilities = descriptor?.assetComposition;
      continue;
    }
    if (descriptor?.version !== 1 || typeof descriptor.id !== 'string' || !Array.isArray(descriptor.settings)) continue;
    const id = descriptor.id.toLowerCase();
    if (settings.has(id)) issues.push('Duplicate settings ID ' + id + ': ' + settings.get(id) + ', ' + file);
    settings.set(id, file);
    if (typeof descriptor.asi === 'string' && /^[\w.-]+\.asi$/i.test(descriptor.asi) &&
        !plugins.includes(descriptor.asi.toLowerCase()))
      issues.push('Missing plugin for ' + file + ': ' + descriptor.asi);
  }
  const manifests = (await entries(folder)).filter(e => e.isFile() && /\.jc2mod\.json$/i.test(e.name));
  const needsFramework = manifests.length > 0 || settings.size > 0;
  for (const entry of manifests) {
    let mod;
    try {
      mod = JSON.parse((await fs.readFile(path.join(folder, entry.name), 'utf8')).replace(/^\uFEFF/, ''));
    } catch {
      continue;
    }
    if (!mod || typeof mod !== 'object') continue;
    if (typeof mod.id === 'string') {
      if (ids.has(mod.id)) issues.push('Duplicate ID ' + mod.id + ': ' + ids.get(mod.id) + ', ' + entry.name);
      ids.set(mod.id, entry.name);
    }
    for (const target of await manifestAssets(root, mod, capabilities).catch(() => [])) {
      if (!targets.has(target.name)) targets.set(target.name, []);
      targets.get(target.name).push(target.compatible);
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
  if ((count || needsFramework) && loader !== 'Missing' && !loader.startsWith('Ultimate')) {
    issues.push('Verify the existing loader supports Win32 InitializeASI.');
  }
  if (needsFramework && !composer) issues.push('Install Asset Composition for the deployed mods.');
  if (manifests.length && composer && !enabled) issues.push('Composition disabled. Check AssetComposition/compose.enabled.');
  for (const [name, recipes] of targets) {
    const loose = assets.get(name);
    if (!loose) continue;
    if (composer && enabled && loose.length === 1) {
      const exact = recipes.filter(recipe => !recipe.includes('*'));
      if (!exact.length) continue;
      const digest = exact.every(recipe => recipe.length) && await fs.readFile(path.join(root, loose[0])).then(hash, () => '');
      if (digest && exact.every(recipe => recipe.includes(digest))) continue;
    }
    issues.push('Overrides composition: ' + loose.join(', '));
  }
  await checkArchives(root, issues);
  const { patch, digest, build } = await inspect(root);
  const diagnostics = issues.slice();
  if (loader === 'Missing') issues.push('Install the Win32 ASI loader.');
  if (patch === 'Available') issues.push('4 GB patch available.');
  const report = [
    'Executable: ' + (build || 'Unrecognized build'),
    '4 GB patch: ' + patch,
    'ASI loader: ' + loader,
    'Asset Composition: ' + (composer ? (enabled ? 'Enabled' : 'Disabled') : (needsFramework ? 'Missing' : 'Optional')),
    assets.size + ' loose assets, ' + count + ' ASI plugins, ' + manifests.length + ' manifests',
    '', ...(issues.length ? issues : ['No issues detected.']),
  ].join('\n');
  return { report, issues, diagnostics, loader, composer, needsFramework, patch, build, digest };
}

module.exports = { scan };
