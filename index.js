const { fs, selectors, util, log, actions } = require('vortex-api');
const path = require('path');
const files = require('fs').promises;
const { plan, install, conflict, guidance, UnsupportedArchive } = require('./installer');
const { scan } = require('./scan');
const { restoreLegacy } = require('./patch');
const { setupMods, descriptions } = require('./setup');
const { ensureCategories } = require('./categories');
const { fomodAttributes, localThumbnails } = require('./fomod-info');
const { dependencyReducer, deployedFiles, update: updateFomodFiles } = require('./fomod-dependencies');
const { watchLaunches } = require('./launch-diagnostics');
const { preserveLegacySettings } = require('./mod-settings');
const packages = require('./packages.json');
const { wrappers } = require('./dxvk');

const id = 'justcause2';
const exe = 'JustCause2.exe';
const checkEvent = 'jc2-setup-check';
const generatePatch = 'Generate Patch';
const installLoader = 'Install ASI Loader';
const createDXVK = 'Create DXVK Mod';
const packageDXVK = 'Package DXVK Mod';
const installCUDAVK = 'Install CUDAVK';
const createBoth = 'Create Both Mods';

async function installMod(api, files) {
  async function select(units) {
    const required = units.filter(unit => unit.required);
    const options = units.filter(unit => !unit.required);
    if (!options.length) return required;
    const selected = new Set(required.flatMap(unit => [...unit.files.keys()]));
    let checkboxes = options.map((unit, i) => {
      const destinations = [...unit.files.keys()];
      const value = !unit.optional && !destinations.some(dest => selected.has(dest));
      if (value) destinations.forEach(dest => selected.add(dest));
      return { id: String(i), text: unit.label + ' (' + unit.files.size + ')', value };
    });
    const shared = required.length ? 'Included: ' + required.map(unit => unit.label).join(', ') + '.\n' : '';
    let text = shared + 'Select folders to install. Each folder includes all its files.';
    for (;;) {
      const result = await api.showDialog('question', 'Choose Components', { text, checkboxes },
        [{ label: 'Cancel' }, { label: 'Install' }]);
      if (result.action !== 'Install') throw new util.UserCanceled();
      checkboxes = checkboxes.map(box => ({ ...box, value: result.input?.[box.id] === true }));
      const chosen = [...required, ...options.filter((_, i) => checkboxes[i].value)];
      const duplicate = conflict(chosen);
      if (chosen.length && !duplicate) return chosen;
      text = shared + (duplicate ? 'Choose only one folder containing ' + duplicate + '.' : 'Select at least one folder.');
    }
  }
  async function activate(file) {
    const result = await api.showDialog('question', 'Enable Manifest', {
      text: file + ' is disabled in this archive. Enable it for Asset Composition?',
    }, [{ label: 'Keep Disabled' }, { label: 'Enable' }]);
    return result.action === 'Enable';
  }
  try {
    const skipped = [];
    const groups = plan(files, skipped);
    if (skipped.length) {
      const { action } = await api.showDialog('question', 'Skip Unsupported Files', {
        text: guidance(skipped) + '\n\nExcluded from installation:\n' + skipped.slice(0, 10).join('\n') +
          (skipped.length > 10 ? '\nAnd ' + (skipped.length - 10) + ' more.' : ''),
      }, [{ label: 'Cancel' }, { label: 'Install Supported Files' }]);
      if (action !== 'Install Supported Files') throw new util.UserCanceled();
    }
    const result = await install(groups, select, activate);
    log('info', 'JC2 prepared mod files', { count: result.instructions.length });
    return result;
  } catch (err) {
    if (err instanceof UnsupportedArchive) {
      await api.showDialog('info', 'No Supported Files', { text: err.message }, [{ label: 'Close' }]);
      throw new util.UserCanceled();
    }
    if (err instanceof util.UserCanceled) throw err;
    throw new util.DataInvalid(err.message);
  }
}

function main(context) {
  const { api } = context;
  const active = () => selectors.activeGameId(api.getState()) === id;
  const location = () => selectors.discoveryByGame(api.getState(), id)?.path;
  let launches;
  context.registerReducer(['session', 'plugins'], dependencyReducer);
  const error = err => {
    if (!(err instanceof util.UserCanceled)) api.showErrorNotification('JC2 setup failed', err, { allowReport: false });
  };
  context.registerGame({
    id, name: 'Just Cause 2', mergeMods: true, logo: 'gameart.png',
    queryArgs: {
      steam: [{ id: '8190', prefer: 1 }],
      gog: [{ id: '1833855510', prefer: 2 }],
      registry: ['SOFTWARE', 'SOFTWARE\\WOW6432Node'].flatMap(base => [
        { id: 'HKEY_LOCAL_MACHINE:' + base + '\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 8190:InstallLocation' },
        { id: 'HKEY_LOCAL_MACHINE:' + base + '\\GOG.com\\Games\\1833855510:path' },
        { id: 'HKEY_LOCAL_MACHINE:' + base + '\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\1833855510_is1:InstallLocation' },
      ]),
    },
    executable: () => exe, requiredFiles: [exe, 'archives_win32/pc0.tab'],
    requiresLauncher: async (root, store) =>
      launches?.prepareLaunch(root, store, selectors.discoveryByGame(api.getState(), id)?.parameters),
    queryModPath: () => '.',
    setup: discovery => fs.ensureDirWritableAsync(path.join(discovery.path, 'dropzone'), () => Promise.resolve()),
    environment: { SteamAppId: '8190', GogAppId: '1833855510' },
    details: { steamAppId: 8190, gogAppId: '1833855510' },
  });
  context.registerInstaller('jc2-mod', 25,
    async (files, gameId) => ({
      supported: gameId === id && !files.some(f => /(^|[\\/])fomod[\\/]moduleconfig\.xml$/i.test(f)),
      requiredFiles: [],
    }),
    files => installMod(api, files));

  let managed;
  const refresh = () => api.events.emit('trigger-test-run', checkEvent);
  const covers = () => path.join(util.getVortexPath('userData'), 'jc2-covers');
  const attributes = input => fomodAttributes(input, api.getState(), selectors.downloadPathForGame, covers());
  // Vortex merges higher priorities first. Specific images win over the installer cover.
  context.registerAttributeExtractor(200, async input => {
    const { pictureUrl } = await attributes(input);
    return pictureUrl ? { pictureUrl } : {};
  });
  context.registerAttributeExtractor(5, async input => {
    const { pictureUrl, ...metadata } = await attributes(input);
    return metadata;
  });
  let pending;
  async function current() {
    const root = location();
    if (!active() || !root) return;
    if (pending?.root !== root) {
      const task = scan(root).finally(() => { if (pending?.task === task) pending = undefined; });
      pending = { root, task };
    }
    const result = await pending.task;
    if (active() && root === location()) return { ...result, root };
  }

  let queue = Promise.resolve();
  const offerMarker = () => path.join(util.getVortexPath('userData'), 'jc2-dxvk-offered');
  async function offerVulkan() {
    const root = location();
    if (!active() || !root || managed.existing('dxvk') || !selectors.activeProfile(api.getState())?.id) return;
    if (await files.stat(offerMarker()).catch(() => undefined)) return;
    if ((await wrappers(root)).length || !active() || root !== location()) return;
    return fix('dxvk', root, true);
  }

  function fix(kind, root, automatic = false) {
    const profileId = selectors.activeProfile(api.getState())?.id;
    const task = queue.then(() => runFix(kind, root, profileId, automatic));
    queue = task.catch(() => {});
    return task;
  }

  async function runFix(kind, root, profileId, automatic) {
    try {
      const result = await current();
      const sameProfile = () => profileId && selectors.activeProfile(api.getState())?.id === profileId;
      if (!result || result.root !== root || !sameProfile()) return;
      let both = false;
      if (kind === 'patch') {
        if (result.patch !== 'Available') return;
        const confirm = await api.showDialog('question', generatePatch, {
          text: 'Generate a 4 GB patch from your copy of JustCause2.exe? The patched copy loses its Windows signature.',
        }, [{ label: 'Cancel' }, { label: generatePatch }]);
        if (confirm.action !== generatePatch) return;
      } else if (kind === 'cudavk') {
        if (managed.existing(kind)) return;
        const confirm = await api.showDialog('question', installCUDAVK, {
          text: descriptions.cudavk + '\n\nDownload CUDAVK ' + packages.cudavk.version +
            ' from GitHub? Enable CUDAVK and DXVK, then deploy from Mods.',
        }, [{ label: 'Cancel' }, { label: installCUDAVK }]);
        if (confirm.action !== installCUDAVK) return;
      } else if (kind === 'dxvk') {
        const repack = managed.canPackageDXVK();
        if (!repack && (managed.existing(kind) || (await wrappers(root)).length)) return;
        if (automatic && await files.stat(offerMarker()).catch(() => undefined)) return;
        const label = repack ? packageDXVK : createDXVK;
        const offerBoth = !repack && !managed.existing('cudavk');
        const buttons = [{ label: 'Cancel' }, { label }];
        if (offerBoth) buttons.push({ label: createBoth });
        const confirm = await api.showDialog('question', label, {
          text: repack ? 'Create a ZIP from the verified DXVK files already in Vortex staging?' :
            descriptions.dxvk + '\n\nDownload DXVK ' + packages.dxvk.version +
              ' from GitHub and create a disabled mod? Enable DXVK and deploy from Mods to try Vulkan.' +
              (offerBoth ? '\n\n' + descriptions.cudavk + ' Create Both Mods also downloads CUDAVK ' +
                packages.cudavk.version + ' from GitHub as a separate disabled mod.' : ''),
        }, buttons);
        await files.writeFile(offerMarker(), '1').catch(err => log('warn', 'Could not save DXVK prompt preference', { error: err.message }));
        both = offerBoth && confirm.action === createBoth;
        if (!both && confirm.action !== label) return;
      } else if (result.loader !== 'Missing') return;
      if (!sameProfile()) return;
      await managed.install(kind, root, result);
      if (both && sameProfile()) await managed.install('cudavk', root, result);
      log('info', kind === 'dxvk' || kind === 'cudavk' ? 'JC2 graphics mod staged' :
        'JC2 setup mod deployed and verified', { kind, both });
    } finally {
      refresh();
    }
  }

  const checks = [
    ['patch', r => r.patch === 'Available', '4 GB patch available'],
    ['loader', r => r.loader === 'Missing', 'Ultimate ASI Loader missing'],
  ];
  for (const [kind, needed, short] of checks) {
    context.registerTest('justcause2-' + kind, checkEvent, async () => {
      const result = await current();
      if (!result || !managed || !needed(result) || managed.existing(kind)) return;
      return {
        severity: 'warning', allowSuppress: true,
        description: { short, long: descriptions[kind], localize: false },
        automaticFix: () => fix(kind, result.root),
      };
    });
  }

  async function check() {
    const result = await current();
    if (!result) return;
    const { root } = result;
    const buttons = [{ label: 'Close' }, { label: 'Open Dropzone' }];
    if (result.loader === 'Missing') buttons.push({ label: installLoader });
    if (!result.composer && result.needsFramework) buttons.push({ label: 'Find Framework' });
    if (result.patch === 'Available') buttons.push({ label: generatePatch });
    if (result.patch === 'Patched (restorable)') buttons.push({ label: 'Restore Original' });
    const graphics = await wrappers(root);
    const dxvk = managed.existing('dxvk');
    if (!graphics.length && !dxvk) buttons.push({ label: createDXVK });
    if (managed.canPackageDXVK()) buttons.push({ label: packageDXVK });
    if (await managed.canInstallCUDAVK(root)) buttons.push({ label: installCUDAVK });
    const status = dxvk ? 'Manage DXVK on the Mods page' :
      graphics.length ? 'Existing graphics files: ' + graphics.join(', ') : 'Optional';
    const { action } = await api.showDialog('info', 'Just Cause 2 Setup', {
      text: result.report + '\n\nDXVK (Vulkan): ' + status,
    }, buttons);
    if (!active() || root !== location()) return;
    if (action === 'Open Dropzone') return util.opn(path.join(root, 'dropzone'));
    if (action === 'Find Framework') return util.opn(packages.frameworkUrl);
    if (action === installLoader) return fix('loader', root);
    if (action === installCUDAVK) return fix('cudavk', root);
    if (action === createDXVK || action === packageDXVK) return fix('dxvk', root);
    if (action === generatePatch) return fix('patch', root);
    if (action === 'Restore Original') {
      const confirm = await api.showDialog('question', action, {
        text: 'Restore the verified original executable for this manually patched installation?',
      }, [{ label: 'Cancel' }, { label: action }]);
      if (confirm.action !== action || !active() || root !== location()) return;
      await restoreLegacy(root, result.digest);
      refresh();
    }
  }
  const inspect = () => check().catch(error);
  context.registerTest('justcause2-extensions', checkEvent, async () => {
    if (!active()) return;
    const known = api.getState().session?.gameMode?.known ?? [];
    const folders = new Map();
    for (const game of known) {
      if (game.id !== id || !game.extensionPath) continue;
      const folder = path.win32.resolve(game.extensionPath);
      folders.set(folder.toLowerCase(), path.win32.basename(folder));
    }
    if (folders.size < 2) return;
    return { severity: 'warning', description: {
      short: 'Multiple Just Cause 2 extensions enabled',
      long: 'Mod installers may conflict. In Extensions, keep one Just Cause 2 extension enabled and restart Vortex.\n\n' +
        [...folders.values()].join('\n'),
      localize: false,
    } };
  });
  context.registerTest('justcause2-files', checkEvent, async () => {
    const result = await current();
    if (!result) return;
    log('info', 'JC2 setup check', { report: result.report, sha256: result.digest });
    if (!result.diagnostics.length) return;
    return { severity: 'warning', description: {
      short: result.diagnostics[0], long: result.diagnostics.join('\n'), localize: false,
    } };
  });
  context.registerAction('mod-icons', 95, 'settings', { pinned: false }, 'Check Setup', inspect, active);
  context.registerAction('mod-icons', 96, 'settings', { pinned: false }, 'Last Launch',
    () => launches?.showLast(), active);
  context.once(() => {
    localThumbnails(api, covers(), active);
    managed = setupMods(api, { selectors, actions, util, log }, covers());
    launches = watchLaunches(api, () => active() ? location() : undefined,
      () => util.getVortexPath('userData'), util.opn, log, actions);
    let deploymentGeneration = 0;
    let pendingDependencies;
    function clearDependencies() {
      deploymentGeneration++;
      pendingDependencies = undefined;
      api.store.dispatch({ type: updateFomodFiles, payload: {} });
    }

    async function refreshDependencies() {
      const root = location();
      if (!root || !active()) return;
      if (pendingDependencies?.root === root) return pendingDependencies.task;
      const state = api.getState();
      const generation = deploymentGeneration;
      const types = new Set(['', ...Object.values(state.persistent.mods?.[id] ?? {}).map(mod => mod.type || '')]);
      const task = Promise.all([...types].map(async type => {
        try {
          return await util.getManifest?.(api, type, id);
        } catch (err) {
          log('warn', 'Could not read JC2 deployment manifest for FOMOD dependencies', { type, error: err.message });
        }
      })).then(manifests => deployedFiles(root, manifests.filter(m => m && (!m.gameId || m.gameId === id))))
        .then(files => {
          if (!active() || root !== location()) return;
          if (generation !== deploymentGeneration) return refreshDependencies();
          api.store.dispatch({ type: updateFomodFiles, payload: files });
        })
        .finally(() => {
          if (pendingDependencies?.task === task) pendingDependencies = undefined;
        });
      pendingDependencies = { root, task };
      return task;
    }

    api.events.on('did-install-mod', (gameId, archiveId, modId, info) => {
      if (gameId !== id || !modId || !Array.isArray(info?.jc2Requirements)) return;
      // Vortex tries to download every unresolved rule on enable, even for local ZIPs.
      api.store.dispatch(actions.setModAttribute(id, modId, 'jc2Requirements', info.jc2Requirements));
    });

    function registerRequirements(profile) {
      const mods = api.getState().persistent.mods?.[id] ?? {};
      for (const [modId, mod] of Object.entries(mods)) {
        const pending = mod.attributes?.jc2Requirements;
        if (!profile.modState?.[modId]?.enabled || !Array.isArray(pending) || !pending.length) continue;
        for (const { logicalFileName, versionMatch } of pending) {
          if (mod.rules?.some(rule => rule.type === 'requires' &&
              rule.reference?.logicalFileName === logicalFileName &&
              rule.reference.versionMatch === versionMatch)) continue;
          api.store.dispatch(actions.addModRule(id, modId, {
            type: 'requires', reference: { logicalFileName, versionMatch },
          }));
        }
        api.store.dispatch(actions.setModAttribute(id, modId, 'jc2Requirements', []));
      }
    }

    api.onAsync('will-install-mod', async (gameId, _archiveId, _modId, info) => {
      const root = location();
      if (gameId !== id || !root || !active() ||
          (info?.profileId && info.profileId !== selectors.activeProfile(api.getState())?.id)) return;

      await preserveLegacySettings(root, selectors.activeProfile(api.getState())?.id);
      await refreshDependencies();
    });
    const addCategories = gameId => {
      if (gameId === id) queueMicrotask(() => ensureCategories(api, actions));
    };
    api.events.on('update-categories', addCategories);
    if (active()) addCategories(id);
    api.setStylesheet('justcause2-art', path.join(__dirname, 'jc2.scss'));
    api.events.on('gamemode-activated', gameId => {
      clearDependencies();
      addCategories(gameId);
      refresh();
      if (gameId === id) return offerVulkan().catch(error);
    });
    api.events.on('profile-will-change', clearDependencies);
    api.events.on('startup', async () => {
      refresh();
      await managed.refreshCovers();
      const { mods, downloads } = api.getState().persistent;
      for (const mod of Object.values(mods?.[id] ?? {})) {
        if (!mod.archiveId || mod.attributes?.pictureUrl || (mod.attributes?.jc2Setup && mod.attributes.jc2Setup !== 'cudavk')) continue;
        const download = downloads?.files?.[mod.archiveId];
        if (download?.state !== 'finished') continue;
        const { pictureUrl } = await attributes({ download, meta: mod.attributes });
        const current = api.getState().persistent.mods?.[id]?.[mod.id];
        if (pictureUrl && current?.archiveId === mod.archiveId && !current.attributes?.pictureUrl &&
            current.attributes?.source !== 'nexus')
          api.store.dispatch(actions.setModAttribute(id, mod.id, 'pictureUrl', pictureUrl));
      }
    });
    api.events.on('profile-did-change', refresh);
    for (const event of ['did-deploy', 'did-purge']) {
      api.onAsync(event, async profileId => {
        const profile = selectors.profileById(api.getState(), profileId);
        if (profile?.gameId === id) {
          const root = location();
          if (root && /^[A-Za-z0-9_-]{1,64}$/.test(profile.id)) {
            const marker = path.join(root, 'AssetComposition', 'profile.txt');
            const framework = await files.stat(path.join(root, 'AssetComposition.asi')).catch(() => undefined);
            if (event === 'did-deploy' && framework?.isFile()) {
              await files.mkdir(path.dirname(marker), { recursive: true });
              await files.writeFile(marker + '.tmp', profile.id + '\n', 'ascii');
              await files.rename(marker + '.tmp', marker);
              await preserveLegacySettings(root, profile.id);
            } else if (event === 'did-purge') {
              const previous = await files.readFile(marker, 'utf8').catch(() => '');
              if (previous.trim() === profile.id) await files.unlink(marker).catch(err => {
                if (err.code !== 'ENOENT') throw err;
              });
            }
          }
          if (event === 'did-deploy') registerRequirements(profile);
          clearDependencies();
          await refreshDependencies();
          refresh();
        }
      });
    }
    refresh();
  });
  return true;
}

module.exports = { default: main };
