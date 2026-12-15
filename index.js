const { fs, selectors, util, log } = require('vortex-api');
const path = require('path');
const { plan, install } = require('./installer');
const { scan } = require('./scan');
const { change, hash } = require('./patch');
const packages = require('./packages.json');

const id = 'justcause2';
const notification = 'jc2-setup';
const exe = 'JustCause2.exe';

async function installLoader(api, stillActive) {
  const { url, name, sha256 } = packages.loader;
  const downloadId = await new Promise((resolve, reject) => {
    const done = (err, key) => {
      if (err?.name === 'AlreadyDownloaded' && err.downloadId) resolve(err.downloadId);
      else if (err) reject(err);
      else resolve(key);
    };
    if (!api.events.emit('start-download', [url], { game: id }, name, done, 'never', { allowInstall: false })) {
      reject(new Error('Vortex download manager is unavailable.'));
    }
  });
  if (!stillActive()) return;
  const state = api.getState();
  const download = state.persistent.downloads.files[downloadId];
  if (!download?.localPath || download.state !== 'finished' || !download.game?.includes(id) ||
      path.basename(download.localPath) !== download.localPath) {
    throw new Error('Loader download incomplete. Check Vortex Downloads.');
  }
  const archive = path.join(selectors.downloadPathForGame(state, id), download.localPath);
  if (hash(await require('fs').promises.readFile(archive)) !== sha256) {
    throw new Error('Loader verification failed. Remove the archive from Downloads and retry.');
  }
  if (stillActive()) api.events.emit('start-install-download', downloadId);
}

async function installMod(api, files) {
  let groups;
  try {
    groups = plan(files);
  } catch (err) {
    throw new util.DataInvalid(err.message);
  }
  async function choose(destination, sources) {
    const result = await api.showDialog('question', 'Choose Variant', {
      text: 'Select a source for ' + destination + '. The same folder wins for matching sets of options.',
      choices: sources.map((text, i) => ({ id: String(i), text, value: i === 0 })),
    }, [{ label: 'Cancel' }, { label: 'Install' }]);
    const index = sources.findIndex((_, i) => result.input?.[i]);
    if (result.action !== 'Install' || index < 0) throw new util.UserCanceled();
    return sources[index];
  }
  async function activate(file) {
    const result = await api.showDialog('question', 'Enable Manifest', {
      text: file + ' is disabled in this archive. Enable it for Asset Composition?',
    }, [{ label: 'Keep Disabled' }, { label: 'Enable' }]);
    return result.action === 'Enable';
  }
  const result = await install(groups, choose, activate);
  log('info', 'JC2 prepared mod files', { count: result.instructions.length });
  return result;
}

function main(context) {
  const { api } = context;
  const active = () => selectors.activeGameId(api.getState()) === id;
  const location = () => selectors.discoveryByGame(api.getState(), id)?.path;
  const error = err => {
    if (!(err instanceof util.UserCanceled)) api.showErrorNotification('JC2 setup failed', err, { allowReport: false });
  };
  context.registerGame({
    id, name: 'Just Cause 2', mergeMods: true, logo: 'gameart.jpg',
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

  async function check(interactive) {
    const root = location();
    if (!active() || !root) return;
    const result = await scan(root);
    if (!active() || root !== location()) return;
    log('info', 'JC2 setup check', { report: result.report, sha256: result.digest });
    api.dismissNotification(notification);
    if (!interactive) {
      if (result.issues.length) api.sendNotification({
        id: notification, type: 'warning', title: 'Just Cause 2', message: result.issues[0],
        actions: [{ title: 'Check Setup', action: inspect }],
      });
      return;
    }
    const buttons = [{ label: 'Close' }, { label: 'Open Dropzone' }];
    if (result.loader === 'Missing') buttons.push({ label: 'Install Loader' });
    if (!result.composer && result.needsFramework) buttons.push({ label: 'Find Framework' });
    if (result.patch === 'Available') buttons.push({ label: 'Apply Patch' });
    if (result.patch === 'Patched (restorable)') buttons.push({ label: 'Restore Original' });
    const { action } = await api.showDialog('info', 'Just Cause 2 Setup', {
      text: result.report + '\n\nClose JC2 before making changes. Enable and deploy installed mods in Vortex.',
    }, buttons);
    if (!active() || root !== location()) return;
    if (action === 'Open Dropzone') return util.opn(path.join(root, 'dropzone'));
    if (action === 'Find Framework') return util.opn(packages.frameworkUrl);
    if (action === 'Install Loader') {
      return installLoader(api, () => active() && root === location());
    } else if (action === 'Apply Patch' || action === 'Restore Original') {
      const restore = action === 'Restore Original';
      const confirm = await api.showDialog('question', action, {
        text: (restore ? 'Restore the matching original JustCause2.exe?' :
          'Back up JustCause2.exe and enable 4 GB addressing? This invalidates any Windows signature.' +
          (!result.build ? '\n\nUnrecognized JC2 build. The game may fail to launch. Only proceed with a trusted copy.' : '')) +
          '\n\nThis affects all profiles and persists after purging mods.\nSHA-256: ' + result.digest,
      }, [{ label: 'Cancel' }, { label: action }]);
      if (confirm.action !== action || !active() || root !== location()) return;
      await change(root, restore, result.digest);
      log('info', 'JC2 executable verified', { action });
      return check(true);
    }
  }
  const inspect = () => check(true).catch(error);
  const refresh = () => check(false).catch(error);
  context.registerAction('mod-icons', 95, 'settings', { pinned: true }, 'Check Setup', inspect, active);
  context.once(() => {
    api.setStylesheet('justcause2-art', path.join(__dirname, 'jc2.scss'));
    api.events.on('gamemode-activated', gameId => {
      if (gameId === id) return refresh();
      api.dismissNotification(notification);
    });
    api.onAsync('did-deploy', async profileId => {
      if (selectors.profileById(api.getState(), profileId)?.gameId === id) await refresh();
    });
  });
  return true;
}

module.exports = { default: main };
