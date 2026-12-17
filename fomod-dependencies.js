const fs = require('node:fs/promises');
const path = require('node:path');
const { framework } = require('./installer');

const update = 'JC2_SET_FOMOD_FILES';
const owner = 'jc2FomodFile';
const diagnosticsMarker = 'JC2-Diagnostics-On.txt';

// Vortex's XML installer reads this existing session slice through its plugin delegate.
const dependencyReducer = {
  partial: true,
  defaults: {},
  reducers: {
    [update]: (state, files) => {
      const previous = Object.entries(state.pluginList ?? {});
      if (!Object.keys(files).length && !previous.some(([, entry]) => entry?.[owner])) return state;
      const other = Object.fromEntries(previous.filter(([, entry]) => !entry?.[owner]));
      return { ...state, pluginList: { ...files, ...other } };
    },
  },
};

function relativeParts(file) {
  if (typeof file !== 'string' || path.win32.isAbsolute(file) || /[:\x00]/.test(file)) return undefined;
  const parts = file.split(/[\\/]/);
  return parts.every(part => part && part !== '.' && part !== '..') ? parts : undefined;
}

async function deployedFiles(root, manifests) {
  const candidates = new Map();
  function add(parts, source = '') {
    if (parts) candidates.set(parts.join('/').toLowerCase(), { parts, source });
  }

  for (const manifest of manifests) {
    const target = path.relative(root, manifest.targetPath || root);
    const prefix = target === '' ? [] : relativeParts(target);
    if (!prefix) continue;
    for (const file of manifest.files ?? []) {
      const name = relativeParts(file.relPath);
      const subfolder = file.target ? relativeParts(file.target) : [];
      if (name && subfolder) add([...prefix, ...subfolder, ...name], file.source);
    }
  }

  await Promise.all(['', 'scripts', 'plugins'].map(async folder => {
    const names = await fs.readdir(path.join(root, folder)).catch(() => []);
    for (const name of names) {
      const parts = folder ? [folder, name] : [name];
      if (/\.asi$/i.test(name) && !candidates.has(parts.join('/').toLowerCase())) add(parts);
    }
  }));
  const marker = framework + '/compose.enabled';
  if (!candidates.has(marker.toLowerCase())) add(marker.split('/'));
  if (!candidates.has(diagnosticsMarker.toLowerCase())) add([diagnosticsMarker]);

  const result = Object.create(null);
  const list = [...candidates.values()];
  for (let i = 0; i < list.length; i += 64) {
    await Promise.all(list.slice(i, i + 64).map(async ({ parts, source }) => {
      const filePath = path.join(root, ...parts);
      const file = await fs.stat(filePath).then(stat => stat.isFile(), () => false);
      if (!file) return;

      // The delegate treats native entries as active without an enabled load-order row.
      const entry = { [owner]: true, filePath, modId: source, isNative: true, deployed: true, warnings: {} };
      const key = parts.join('/').toLowerCase();
      result[key] = entry;
      result[key.replaceAll('/', '\\')] = entry;
      const name = parts.at(-1).toLowerCase();
      if (/\.asi$/.test(name) && (parts.length === 1 ||
          (parts.length === 2 && /^(scripts|plugins)$/i.test(parts[0])))) {
        result[name] ??= entry;
      }
    }));
  }
  return result;
}

module.exports = { dependencyReducer, deployedFiles, diagnosticsMarker, update };
