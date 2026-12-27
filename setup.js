const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');
const fs = require('fs').promises;
const { prepare, hash, inspect } = require('./patch');
const { scan } = require('./scan');
const { loader, dxvk, cudavk } = require('./packages.json');
const vulkan = require('./dxvk');
const { categoryId } = require('./categories');
const { cacheCover, fomodAttributes } = require('./fomod-info');

const game = 'justcause2';
const exe = 'JustCause2.exe';
const loaderUrl = 'https://github.com/ThirteenAG/Ultimate-ASI-Loader';
const cudavkUrl = 'https://github.com/Neonalig/CUDAVK';
const dxvkUrl = 'https://github.com/doitsujin/dxvk';
const descriptions = {
  patch: "On 64-bit Windows, the 4 GB patch raises JC2's memory limit from 2 GB to 4 GB. This can reduce out-of-memory crashes with high-resolution textures.",
  loader: 'Ultimate ASI Loader lets ASI plugins run custom code inside Just Cause 2. This allows mods to change gameplay mechanics and fix engine bugs.',
  cudavk: 'CUDAVK adds experimental support for the original GPU Water Simulation and Bokeh Filter on non-NVIDIA cards, including AMD and Intel. Requires DXVK and Vulkan 1.3. Replaces cudart.dll, cufft.dll and dxvk.conf while deployed.\n\nWe don\'t have AMD or Intel cards to test. How did it go on yours? Please share your GPU, driver version and results on GitHub, whether the effects worked or not.',
  dxvk: 'DXVK translates Direct3D 10 to Vulkan and may help with decal crashes on modern hardware. Prefer DirectX? Bug Fixes skips invalid decal triangles while keeping decals enabled. Windows support is unofficial.',
};

function request(api, event, ...args) {
  return new Promise((resolve, reject) => {
    const done = (err, value) => err ? reject(err) : resolve(value);
    if (!api.events.emit(event, ...args, done)) reject(new Error('Missing Vortex event: ' + event));
  });
}

async function download(api, selectors, pkg, sourceKind) {
  const modInfo = sourceKind ? { game, jc2SetupSource: sourceKind } : { game };
  let reused = false;
  const downloadId = await new Promise((resolve, reject) => {
    const done = (err, key) => {
      if (err?.name === 'AlreadyDownloaded' && err.downloadId) {
        reused = true;
        resolve(err.downloadId);
      }
      else if (err) reject(err);
      else resolve(key);
    };
    if (!api.events.emit('start-download', [pkg.url], modInfo, pkg.name, done, 'never', { allowInstall: false })) {
      reject(new Error('Vortex download manager is unavailable.'));
    }
  });
  const state = api.getState();
  const record = state.persistent.downloads.files[downloadId];
  if (!record?.localPath || record.state !== 'finished' || !record.game?.includes(game) ||
      path.basename(record.localPath) !== record.localPath) {
    throw new Error(pkg.name + ' download incomplete. Check Vortex Downloads.');
  }
  const archive = path.join(selectors.downloadPathForGame(state, game), record.localPath);
  const data = await fs.readFile(archive);
  if (hash(data) !== pkg.sha256) {
    throw new Error(pkg.name + ' verification failed. Remove the archive from Downloads and retry.');
  }
  return { downloadId, data, owned: !reused || (sourceKind && record.modInfo?.jc2SetupSource === sourceKind) };
}

function setupMods(api, { selectors, actions, util, log }, coverFolder) {
  const mods = () => Object.values(api.getState().persistent?.mods?.[game] || {});
  const profile = () => selectors.activeProfile(api.getState());
  const location = () => selectors.discoveryByGame(api.getState(), game)?.path;
  const staged = mod => path.join(selectors.installPathForGame(api.getState(), game), mod.installationPath);
  const existing = kind => mods().find(mod => mod.attributes?.jc2Setup === kind ||
    (kind === 'cudavk' && mod.attributes?.name === 'CUDAVK' && mod.attributes?.author === 'Neonalig'));

  async function canInstallCUDAVK(root) {
    if (existing('cudavk')) return false;
    const renderer = existing('dxvk');
    try {
      await vulkan.validate(renderer ? staged(renderer) : root, root);
      return true;
    } catch {
      return false;
    }
  }
  const canPackageDXVK = () => {
    const mod = existing('dxvk');
    return Boolean(mod && !mod.archiveId && mod.attributes.version === dxvk.version && actions.setModArchiveId);
  };
  const enabled = (p, mod) => p?.modState?.[mod.id]?.enabled;

  const previousDxvkCover = pathToFileURL(path.join(coverFolder,
    '32e9190076e4985b7c5f2a6cdbba870f3663bb822e2d1fb4d298123b70e97acb.png')).href;

  async function addCover(mod) {
    const kind = mod?.attributes?.jc2Setup;
    const picture = mod.attributes?.pictureUrl;
    if (picture && !(kind === 'dxvk' && picture === previousDxvkCover)) return;
    if (!['patch', 'loader', 'dxvk'].includes(kind)) return;
    const file = path.join('artwork', kind === 'dxvk' ? 'dxvk-cover.png' :
      kind === 'patch' ? '4gb-patch-cover.png' : 'ultimate-asi-loader-cover.png');
    try {
      const data = await fs.readFile(path.join(__dirname, file));
      const url = await cacheCover(coverFolder, data, path.extname(file));
      const current = api.getState().persistent.mods[game]?.[mod.id];
      if (current?.attributes?.jc2Setup === kind && current.attributes.pictureUrl === picture)
        api.store.dispatch(actions.setModAttribute(game, mod.id, 'pictureUrl', url));
    } catch (err) {
      log('warn', 'Could not add JC2 setup cover', { file, error: err.message });
    }
  }

  const refreshCovers = () => Promise.all(mods().filter(mod => mod.attributes?.jc2Setup).map(addCover));

  function metadata(kind, name, modSize) {
    const category = categoryId(api.getState(), kind === 'loader' ? 'Utilities' : 'Performance');
    return {
      name, customFileName: name, category, modSize, jc2Setup: kind,
      description: descriptions[kind], installTime: new Date(),
    };
  }

  async function validatePatch(mod, root) {
    const { jc2Original, jc2Patched } = mod.attributes;
    const current = hash(await fs.readFile(path.join(root, exe)));
    const expected = current === jc2Original || (current === jc2Patched &&
      hash(await fs.readFile(path.join(root, exe + '.vortex_backup'))) === jc2Original);
    if (!expected || hash(await fs.readFile(path.join(staged(mod), exe))) !== jc2Patched) {
      throw new Error('JustCause2.exe changed. Remove the old 4 GB Patch and run Check Setup again.');
    }
  }

  async function guard(p, singleId) {
    if (p?.gameId !== game) return;
    for (const mod of mods()) {
      const kind = mod.attributes?.jc2Setup;
      if (!['patch', 'dxvk'].includes(kind) || !(singleId ? mod.id === singleId : enabled(p, mod))) continue;
      try {
        if (kind === 'dxvk') await vulkan.validate(staged(mod), location());
        else await validatePatch(mod, location());
      } catch (err) {
        api.store.dispatch(actions.setModEnabled(p.id, mod.id, false));
        api.showErrorNotification(kind === 'dxvk' ? 'DXVK disabled' : 'JC2 patch disabled', err, { allowReport: false });
        throw new util.ProcessCanceled(err.message);
      }
    }
  }

  api.onAsync('will-deploy', pid => guard(selectors.profileById(api.getState(), pid)));
  api.onAsync('will-deploy-single-mod', async (gameId, modId, enable) => {
    if (gameId === game && enable !== false) await guard(profile(), modId);
  });

  async function create(mod, files, ensureActive) {
    if (mods().some(m => m.id === mod.id)) throw new Error('The mod staging path is already used.');
    const dir = staged(mod);
    await fs.mkdir(dir);
    const written = [];
    try {
      for (const [name, data] of Object.entries(files)) {
        const file = path.join(dir, name);
        const handle = await fs.open(file, 'wx');
        written.push(file);
        try {
          await handle.writeFile(data);
        } finally {
          await handle.close();
        }
      }
      ensureActive();
      await request(api, 'create-mod', game, mod);
    } catch (err) {
      if (!mods().some(m => m.id === mod.id)) {
        for (const file of written) await fs.rm(file, { force: true });
        await fs.rmdir(dir);
      }
      throw err;
    }
  }

  async function importZip(files, ensureActive) {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'jc2-dxvk-'));
    try {
      const archive = await vulkan.packageZip(new util.SevenZip(), folder, files, descriptions.dxvk);
      ensureActive();
      const ids = await new Promise((resolve, reject) => {
        if (!api.events.emit('import-downloads', [archive], resolve, true))
          reject(new Error('Vortex could not import the DXVK ZIP.'));
      });
      const archiveId = ids?.[0];
      const record = api.getState().persistent.downloads.files[archiveId];
      if (!record?.game?.includes(game) || record.state !== 'finished' ||
          !record.localPath?.toLowerCase().endsWith('.zip'))
        throw new Error('DXVK ZIP import incomplete. Check Vortex Downloads.');
      return archiveId;
    } finally {
      await fs.rm(folder, { recursive: true, force: true });
    }
  }

  async function install(kind, root, result) {
    const p = profile();
    const ensureActive = () => {
      if (p?.gameId !== game || profile()?.id !== p.id || root !== location()) throw new util.UserCanceled();
    };
    ensureActive();
    let mod = existing(kind);
    if (kind === 'cudavk') {
      if (!await canInstallCUDAVK(root)) return;
      const { downloadId } = await download(api, selectors, cudavk);
      ensureActive();
      if (existing(kind)) return;
      const installed = mods().find(m => m.archiveId === downloadId);
      const id = installed?.id || await request(api, 'start-install-download', downloadId,
        { allowAutoEnable: false, profileId: p.id });
      ensureActive();
      mod = mods().find(m => m.id === id);
      if (!mod) throw new Error('Vortex did not install CUDAVK.');
      if (!installed) api.store.dispatch(actions.setModEnabled(p.id, id, false));
      let size = 0;
      for (const [file, digest] of Object.entries(cudavk.files)) {
        const data = await fs.readFile(path.join(staged(mod), file));
        if (hash(data) !== digest)
          throw new Error('The installed CUDAVK file does not match the verified release: ' + file);
        size += data.length;
      }
      const state = api.getState();
      const record = state.persistent.downloads.files[downloadId];
      const info = await fomodAttributes({ download: record, meta: mod.attributes }, state, selectors.downloadPathForGame, coverFolder);
      ensureActive();
      const attributes = {
        ...metadata(kind, 'CUDAVK', size), ...info, logicalFileName: 'CUDAVK',
        author: 'Neonalig', version: cudavk.version, variant: 'Win32',
        homepage: cudavkUrl, source: 'website', url: cudavkUrl,
        installTime: mod.attributes?.installTime ?? new Date(),
      };
      for (const [key, value] of Object.entries(attributes)) {
        if (mod.attributes?.[key] === value || (installed && mod.attributes?.[key] != null)) continue;
        api.store.dispatch(actions.setModAttribute(game, id, key, value));
      }
      return;
    }
    if (kind === 'dxvk' && canPackageDXVK()) {
      const stage = staged(mod);
      const files = await vulkan.readStage(stage);
      const archiveId = await importZip(files, ensureActive);
      ensureActive();
      if (existing(kind)?.id !== mod.id) throw new util.UserCanceled();
      api.store.dispatch(actions.setModArchiveId(game, mod.id, archiveId));
      await addCover(mod);
      return;
    }
    if (kind === 'dxvk') {
      if (mod) return;
      const { data, downloadId, owned } = await download(api, selectors, dxvk, 'dxvk');
      ensureActive();
      const files = await vulkan.extract(data);
      if ((await vulkan.wrappers(root)).length) throw new Error('A graphics wrapper is already installed.');
      ensureActive();
      const archiveId = await importZip(files, ensureActive);
      const id = 'jc2-dxvk-' + dxvk.version;
      const size = Object.values(files).reduce((sum, dll) => sum + dll.length, 0);
      mod = {
        id, type: '', state: 'installed', installationPath: id, archiveId,
        attributes: {
          ...metadata(kind, 'DXVK', size), logicalFileName: 'DXVK',
          author: 'doitsujin', version: dxvk.version, variant: 'Win32',
          homepage: dxvkUrl, source: 'website', url: dxvkUrl,
        },
      };
      await create(mod, files, ensureActive);
      api.store.dispatch(actions.setModEnabled(p.id, mod.id, false));
      await addCover(mod);
      if (owned && !mods().some(installed => installed.archiveId === downloadId)) {
        await request(api, 'remove-download', downloadId).catch(err =>
          log('warn', 'Could not remove the DXVK source download', { error: err.message }));
      }
      return;
    }
    if (kind === 'patch') {
      const current = await inspect(root);
      if (current.patch !== 'Available' || result.digest !== current.digest) throw new Error('Run Check Setup again.');
      if (!mod) {
        const data = await prepare(root, current.digest);
        ensureActive();
        const id = 'jc2-4gb-' + current.digest.slice(0, 16);
        mod = {
          id, type: '', state: 'installed', installationPath: id,
          attributes: {
            ...metadata(kind, '4 GB Patch', data.length),
            author: require('./info.json').author, source: 'user-generated',
            version: current.build ? '1.0.0.2' : 'Local', variant: current.build || current.digest.slice(0, 12),
            jc2Original: current.digest, jc2Patched: hash(data),
          },
        };
        await create(mod, { [exe]: data }, ensureActive);
      }
      await validatePatch(mod, root);
    } else {
      let newInstall = false;
      if (!mod) {
        const { downloadId: archive } = await download(api, selectors, loader);
        ensureActive();
        const installed = mods().find(m => m.archiveId === archive);
        newInstall = !installed;
        const modId = installed?.id || await request(api, 'start-install-download', archive,
          { allowAutoEnable: false, profileId: p.id });
        mod = mods().find(m => m.id === modId);
        if (!mod) throw new Error('Vortex did not install the loader.');
      }
      const dll = await fs.readFile(path.join(staged(mod), 'dinput8.dll'));
      if (hash(dll) !== loader.dllSha256) {
        throw new Error('The installed loader does not match the verified release.');
      }
      ensureActive();
      if ((await scan(root)).loader !== 'Missing') throw new Error('The loader changed. Run Check Setup again.');
      const attributes = newInstall ? {
        ...metadata(kind, 'Ultimate ASI Loader', dll.length),
        author: 'ThirteenAG', version: loader.version, variant: 'Win32',
        homepage: loaderUrl, source: 'website', url: loaderUrl,
        installTime: mod.attributes?.installTime ?? new Date(),
      } : { jc2Setup: kind };
      for (const [key, value] of Object.entries(attributes)) {
        if (mod.attributes?.[key] === value) continue;
        api.store.dispatch(actions.setModAttribute(game, mod.id, key, value));
      }
    }
    await addCover(api.getState().persistent.mods?.[game]?.[mod.id]);
    ensureActive();
    if (!enabled(profile(), mod)) api.store.dispatch(actions.setModEnabled(p.id, mod.id, true));
    await request(api, 'deploy-mods');
    ensureActive();
    if (kind === 'patch') {
      const backup = await fs.readFile(path.join(root, exe + '.vortex_backup'));
      if (hash(backup) !== mod.attributes.jc2Original) throw new Error('Check the Vortex executable backup.');
    }
    const output = await fs.readFile(path.join(root, kind === 'patch' ? exe : 'dinput8.dll'));
    if (hash(output) !== (kind === 'patch' ? mod.attributes.jc2Patched : loader.dllSha256)) {
      throw new Error('Check the deployed files and Vortex conflict rules.');
    }
  }

  return { existing, canPackageDXVK, canInstallCUDAVK, install, refreshCovers };
}

module.exports = { setupMods, descriptions };
