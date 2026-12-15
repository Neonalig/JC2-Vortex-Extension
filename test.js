const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs').promises;
const { plan, install, marker } = require('./installer');
const { scan } = require('./scan');
const { preselectControls } = require('./controls-install');
const { dependencyReducer, deployedFiles } = require('./fomod-dependencies');
const patch = require('./patch');
const { headers, enable } = require('./pe');
const { inspectLaunch } = require('./launch-diagnostics');

async function fixture(t) {
  await fs.mkdir('build', { recursive: true });
  const dir = await fs.mkdtemp(path.resolve('build', 'test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'JustCause2.exe'), 'unknown');
  return dir;
}

test('launch diagnostics report fresh JC2 evidence and the Steam startup exit', async t => {
  const root = await fixture(t);
  const localAppData = path.join(root, 'Local');
  const vortexLog = path.join(root, 'vortex.log');
  const start = Date.now() - 5000;
  const stop = start + 2000;
  const fresh = new Date(start + 500);
  const stale = new Date(start - 500);
  const logs = path.join(root, 'JC2GrappleAimAssist.log');
  const dump = path.join(localAppData, 'CrashDumps', 'JustCause2.exe.812.dmp');
  const oldDump = path.join(localAppData, 'CrashDumps', 'JustCause2.exe.713.dmp');
  const report = path.join(localAppData, 'Microsoft', 'Windows', 'WER', 'ReportArchive',
    'AppCrash_JustCause2.exe_example', 'Report.wer');
  for (const file of [dump, oldDump, report, logs, path.join(path.dirname(dump), 'another_game.exe.55.dmp')]) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'fixture');
    await fs.utimes(file, file === oldDump ? stale : fresh, file === oldDump ? stale : fresh);
  }
  await fs.writeFile(vortexLog, [
    `${stale.toISOString()} [WARN] [RENDERER] child process exited with code: c0000005 {}`,
    `${fresh.toISOString()} [WARN] [RENDERER] child process exited with code: 8000dead {}`,
  ].join('\n'));

  const result = await inspectLaunch({ root, vortexLog, start, stop, localAppData });
  assert.deepEqual(result.logs, [logs]);
  assert.deepEqual(result.dumps, [dump]);
  assert.deepEqual(result.reports, [report]);
  assert.equal(result.code, '8000dead');
});

test('launch diagnostics distinguish a quick close from an uneventful session', async t => {
  const root = await fixture(t);
  const start = Date.now() - 1000;
  const early = await inspectLaunch({ root, start, stop: start + 500 });
  assert.equal(early.code, undefined);
  assert.deepEqual(early.dumps, []);
  assert.equal(await inspectLaunch({ root, start, stop: start + 60_000 }), undefined);
});

test('launch diagnostics report a native exit after a long session', async t => {
  const root = await fixture(t);
  const log = path.join(root, 'JC2GrappleAimAssist.log');
  const start = Date.now() - 120_000;
  const stop = start + 110_000;
  const line = '[12345] Native exit 0x8000DEAD from JustCause2.exe+0x0001BF60, PID 16168, thread 44, stage outside grapple callback.';
  await fs.writeFile(log, line + '\n');
  await fs.utimes(log, new Date(stop), new Date(stop));
  const result = await inspectLaunch({ root, start, stop });
  assert.equal(result.code, '8000dead');
  assert.equal(result.nativeExit, line);
  assert.deepEqual(result.logs, [log]);
  await fs.utimes(log, new Date(start - 1000), new Date(start - 1000));
  assert.equal(await inspectLaunch({ root, start, stop }), undefined);
});

test('current FOMODs keep their native wizard and preselect controls from deployed composition', async t => {
  const root = await fixture(t);
  const state = { app: { appVersion: '2.12.0' } };
  const files = [
    ['JC2-Wingsuit-1.0.1-preview.zip', 'Wingsuit'],
    ['JC2-Panau-Radio-0.1.10-preview.zip', 'Radio'],
    ['JC2IndependentTether-2.0.14-preview-17.zip', 'Tether Controls'],
  ];
  async function expectChoice(name) {
    for (const [archive, step] of files) {
      const info = {};
      await preselectControls(state, root, archive, info);
      assert.deepEqual(info.choices, { type: 'fomod', options: [{
        name: step,
        groups: [{ name: 'Controls Integration', choices: [{
          name, idx: name === 'Standalone' ? 1 : 0,
        }] }],
      }] });
    }
  }

  await expectChoice('Standalone');
  await fs.mkdir(path.join(root, 'plugins'));
  await fs.writeFile(path.join(root, 'plugins', 'JC2AssetComposition.asi'), '');
  await expectChoice('Standalone');
  await fs.mkdir(path.join(root, 'JC2AssetComposition'));
  await fs.writeFile(path.join(root, 'JC2AssetComposition', 'compose.enabled'), '');
  await expectChoice('Asset Composition (recommended)');
  await fs.rename(path.join(root, 'plugins', 'JC2AssetComposition.asi'), path.join(root, 'JC2AssetComposition.asi'));
  await expectChoice('Asset Composition (recommended)');
  await fs.unlink(path.join(root, 'JC2AssetComposition.asi'));
  await expectChoice('Standalone');

  const unchanged = { choices: { type: 'fomod', options: [] } };
  await preselectControls(state, root, files[0][0], unchanged);
  assert.deepEqual(unchanged.choices, { type: 'fomod', options: [] });
  for (const archive of ['JC2-Wingsuit-1.0.0-preview.zip', 'JC2IndependentTether-2.0.13-preview.zip',
    'JC2-Wingsuit-1.0.2-preview.zip', 'JC2IndependentTether-2.0.15-preview.zip', 'JC2FallingControl-1.0.0-preview.zip',
    'JC2-Panau-Radio-0.1.2-preview.zip']) {
    const info = {};
    await preselectControls(state, root, archive, info);
    assert.equal(info.choices, undefined);
  }
  const oldVortex = {};
  await preselectControls({ app: { appVersion: '2.11.0' } }, root, files[0][0], oldVortex);
  assert.equal(oldVortex.choices, undefined);
});

test('FOMOD dependencies include only present deployment files and loader-visible manual ASIs', async t => {
  const root = await fixture(t);
  for (const folder of ['scripts', 'JC2AssetComposition', 'dropzone/skins', 'dropzone/extra']) {
    await fs.mkdir(path.join(root, folder), { recursive: true });
  }
  for (const file of [
    'scripts/Radio.asi', 'JC2AssetComposition/compose.enabled', 'dropzone/skins/Sky.dds',
    'dropzone/extra/Effects.ee', 'dropzone/Unmanaged.dds',
  ]) await fs.writeFile(path.join(root, file), '');
  const files = await deployedFiles(root, [
    { files: [
      { relPath: 'dropzone\\skins\\Sky.dds', source: 'sky' },
      { relPath: 'dropzone/Deleted.dds', source: 'deleted' },
      { relPath: '../elsewhere.asi', source: 'outside' },
      { target: '../../outside', relPath: 'Elsewhere.asi', source: 'outside' },
    ] },
    { targetPath: path.join(root, 'dropzone'), files: [{ relPath: 'extra/Effects.ee', source: 'effects' }] },
    { targetPath: path.resolve(root, '..'), files: [{ relPath: 'outside.asi', source: 'outside' }] },
  ]);
  assert.deepEqual(Object.keys(files).sort(), [
    'dropzone/extra/effects.ee', 'dropzone/skins/sky.dds', 'dropzone\\extra\\effects.ee',
    'dropzone\\skins\\sky.dds', 'jc2assetcomposition/compose.enabled', 'jc2assetcomposition\\compose.enabled',
    'radio.asi', 'scripts/radio.asi', 'scripts\\radio.asi',
  ].sort());
  assert.equal(files['dropzone/skins/sky.dds'].modId, 'sky');
  assert.equal(files['dropzone/extra/effects.ee'].isNative, true);
  assert.equal(files['radio.asi'], files['scripts/radio.asi']);
  const put = dependencyReducer.reducers.JC2_SET_FOMOD_FILES;
  const bethesda = { 'fo4.esm': { isNative: true } };
  const before = { pluginList: bethesda, pluginInfo: { example: true } };
  const published = put(before, files);
  assert.equal(published.pluginList['fo4.esm'], bethesda['fo4.esm']);
  assert.equal(published.pluginList['radio.asi'], files['radio.asi']);
  assert.deepEqual(put(published, {}), before);
});

test('wrapped and loose assets have identical conflict paths', () => {
  for (const name of ['Car.EEZ', 'ZIP/Just Cause 2/DropZone/blue/CAR.eez', 'skins\\car.eez']) {
    assert.deepEqual([...plan([name]).keys()], ['dropzone\\car.eez']);
  }
});

test('mixed mods retain plugin and texture destinations, skip caches and backups', () => {
  const files = ['Readme.md', 'dropzone/', 'dropzone/separate_files.arc', 'separate_files.tab',
    'JC2AssetComposition-generated/frontend.blz', 'backup/old.dds', 'old.asi.disabled',
    'JustCause2.exe', 'steam_api.dll', 'build/JC2Test.asi', 'build/JC2Test.ini',
    'JC2AssetComposition/mods/jc2.test/a.dds', 'mods/test.jc2mod.json', 'sky.dds'];
  assert.deepEqual([...plan(files).keys()], ['jc2test.asi', 'jc2test.ini',
    'JC2AssetComposition\\mods\\jc2.test\\a.dds', 'JC2AssetComposition\\mods\\test.jc2mod.json', 'dropzone\\sky.dds']);
});

test('a unified archive exposes only the manual payload to the JC2 router', () => {
  const groups = plan([
    'JC2Wingsuit.asi', 'JC2Wingsuit.ini', 'JC2AssetComposition/mods/wingsuit.jc2mod.json',
    'fomod/Options/1.ini', 'fomod/ModuleConfig.xml', 'fomod/info.xml', 'fomod/cover.png',
  ]);
  assert.deepEqual([...groups.keys()], [
    'jc2wingsuit.asi', 'jc2wingsuit.ini', 'JC2AssetComposition\\mods\\wingsuit.jc2mod.json',
  ]);
});

test('unsafe paths and stock archive overwrites stop installation', () => {
  for (const file of ['../a.dds', 'C:\\x.asi', '/a.dds', 'NUL.ini', 'dir./a.bin',
    'x:foo.bin', 'archives_win32/pc0.arc', 'DLC/pc_00.tab', 'x_half.tab']) {
    assert.throws(() => plan(['good.dds', file]));
  }
  assert.throws(() => plan(['readme.txt', 'JustCause2.exe']));
});

test('variant choice applies to the entire matching pair', async () => {
  const files = ['A/x_test.arc', 'B/x_test.arc', 'B/x_test.tab', 'A/x_test.tab'];
  let calls = 0;
  const { instructions } = await install(plan(files), (_, options) => { calls++; return options[1]; });
  assert.equal(calls, 1);
  assert.deepEqual(instructions.map(i => i.source), files.slice(1, 3));
  assert.equal(instructions[0].destination, 'archives_win32\\x_test.arc');
});

test('framework owns the shared marker, disabled manifests require consent', async () => {
  const { instructions } = await install(plan(['JC2AssetComposition.asi']));
  assert.equal(instructions[1].destination, marker);
  assert.equal(instructions[1].type, 'generatefile');
  for (const enabled of [true, false]) {
    const result = await install(plan([marker, 'a.jc2mod.json.disabled']), null, () => enabled);
    assert.equal(result.instructions.length, 1);
    assert.equal(result.instructions[0].destination.endsWith('.disabled'), !enabled);
  }
});

test('reports manual collisions, missing dependencies, duplicate IDs and shadowed edits', async t => {
  const dir = await fixture(t);
  for (const folder of ['dropzone/ui', 'dropzone/JC2AssetComposition-generated', 'JC2AssetComposition/mods']) {
    await fs.mkdir(path.join(dir, folder), { recursive: true });
  }
  for (const file of ['ui/FrontEnd.blz', 'frontend.blz', 'JC2AssetComposition-generated/frontend.blz']) {
    await fs.writeFile(path.join(dir, 'dropzone', file), '');
  }
  for (const name of ['one', 'two']) {
    await fs.writeFile(path.join(dir, 'JC2AssetComposition/mods', name + '.jc2mod.json'),
      JSON.stringify({ id: 'test.mod', version: 1, contributions: [{ asset: 'gui/frontend.blz' }] }));
  }
  const { report } = await scan(dir);
  for (const term of ['Duplicate override', 'Duplicate ID', 'Install JC2', 'Win32 ASI', 'Overrides composition']) {
    assert.ok(report.includes(term));
  }
  assert.doesNotMatch(report, /generated/);
  await assert.rejects(patch.prepare(dir, false));
  assert.deepEqual(await fs.readFile(path.join(dir, 'JustCause2.exe'), 'utf8'), 'unknown');
});

test('archive checks detect shared entries, incomplete pairs and bad offsets', async t => {
  const dir = await fixture(t);
  const folder = path.join(dir, 'archives_win32');
  await fs.mkdir(folder);
  const table = Buffer.alloc(16);
  table.writeUInt32LE(0x800);
  table.writeUInt32LE(123, 4);
  table.writeUInt32LE(1, 12);
  for (const name of ['x_a', 'x_b', 'x_c', 'x_d']) {
    await fs.writeFile(path.join(folder, name + '.tab'), table);
    if (name !== 'x_d') await fs.writeFile(path.join(folder, name + '.arc'), name === 'x_c' ? '' : 'a');
  }
  const { report } = await scan(dir);
  assert.match(report, /Shared archive entries \(1\)/);
  assert.match(report, /exceeds file size: x_c/);
  assert.match(report, /Missing archive partner for x_d/);
  assert.throws(() => plan(['a/x_a.arc', 'b/x_a.tab']));
});

test('PE parser rejects truncated, non-Windows and non-x86 files', () => {
  assert.equal(headers(Buffer.alloc(3)), undefined);
  const data = Buffer.alloc(256);
  assert.equal(headers(data), undefined);
  data.writeUInt16LE(0x5a4d);
  data.writeUInt32LE(240, 60);
  assert.equal(headers(data), undefined);
  data.writeUInt32LE(64, 60);
  data.writeUInt32LE(0x4550, 64);
  data.writeUInt16LE(0x8664, 68);
  assert.throws(() => enable(data));
});

test('Steam executable round trip and backup protection', { skip: !process.env.JC2_STOCK }, async t => {
  const dir = await fixture(t);
  const exe = path.join(dir, 'JustCause2.exe');
  await fs.copyFile(process.env.JC2_STOCK, exe);
  const stock = await patch.inspect(dir);
  assert.equal(stock.patch, 'Available');
  const staged = await patch.prepare(dir, stock.digest);
  assert.deepEqual(await patch.inspect(dir), stock);
  await fs.copyFile(exe, exe + '.Backup');
  await fs.writeFile(exe, staged);
  const patched = await patch.inspect(dir);
  assert.ok(['c97a90372d62a2e099fff0ea9e852308cffc4f4b26bc62b252d9faefbebaf0e5',
    '205806a00d6ef79cc7542cfdc3a48b14a45f7c3d225c55ce158b927952ff3cb4'].includes(patched.digest));
  assert.equal(patched.patch, 'Patched (restorable)');
  await assert.rejects(patch.prepare(dir, patched.digest));
  await patch.restoreLegacy(dir, patched.digest);
  assert.deepEqual(await patch.inspect(dir), stock);
});

test('patch follows relocated PE headers and only updates flags and checksum', { skip: !process.env.JC2_STOCK }, async () => {
  const data = await fs.readFile(process.env.JC2_STOCK);
  const pe = data.readUInt32LE(60);
  const end = data.readUInt32LE(pe + 24 + 60);
  data.copyWithin(pe - 4, pe, end);
  data.writeUInt32LE(pe - 4, 60);
  const info = headers(data);
  assert.equal(info.flags, pe - 4 + 22);
  const result = enable(data);
  assert.ok(headers(result).enabled);
  result.writeUInt16LE(data.readUInt16LE(info.flags), info.flags);
  result.writeUInt32LE(data.readUInt32LE(info.checksum), info.checksum);
  assert.ok(data.equals(result));
  assert.equal(headers(data.subarray(0, end)), undefined);
});

test('different JC2 build requires the reviewed hash and a matching backup', { skip: !process.env.JC2_STOCK }, async t => {
  const dir = await fixture(t);
  const exe = path.join(dir, 'JustCause2.exe');
  const data = await fs.readFile(process.env.JC2_STOCK);
  const variant = Buffer.concat([data, Buffer.from([0xab])]);
  await fs.writeFile(exe, variant);
  const before = await patch.inspect(dir);
  assert.equal(before.build, undefined);
  assert.equal(before.patch, 'Available');
  await assert.rejects(patch.prepare(dir, patch.hash(data)));
  await fs.writeFile(exe + '.Backup', variant);
  await fs.writeFile(exe, await patch.prepare(dir, before.digest));
  const after = await patch.inspect(dir);
  assert.equal(after.patch, 'Patched (restorable)');
  await fs.writeFile(exe + '.Backup', data);
  assert.equal((await patch.inspect(dir)).patch, 'Already enabled');
  await assert.rejects(patch.restoreLegacy(dir, after.digest));
  await fs.writeFile(exe + '.Backup', variant);
  await patch.restoreLegacy(dir, after.digest);
  assert.ok(variant.equals(await fs.readFile(exe)));
});

test('Vortex registration, installer, deployment and optional dependency flow', async t => {
  const dir = await fixture(t);
  let game, installer, action, sheet, opened, buttons, extract, pluginReducer;
  const packages = require('./packages.json');
  const record = { state: 'finished', localPath: packages.loader.name, game: ['justcause2'] };
  const mods = {};
  const profile = { id: 'profile', gameId: 'justcause2', modState: {} };
  const state = { session: { plugins: { pluginList: {} } },
    persistent: { downloads: { files: { downloaded: record } }, mods: { justcause2: mods } } };
  const events = {}, checks = {}, hooks = {};
  const staging = path.join(dir, 'stage');
  await fs.mkdir(staging);
  const exe = path.join(dir, 'JustCause2.exe');
  const dll = path.join(dir, 'dinput8.dll');
  const backup = exe + '.vortex_backup';
  let choice = 'Close', existing = false, triggered = 0;
  async function deploy() {
    await hooks['will-deploy'](profile.id);
    for (const mod of Object.values(mods)) {
      if (!profile.modState[mod.id]?.enabled) continue;
      const target = mod.attributes.jc2Setup === 'patch' ? exe : dll;
      if (target === exe && !(await fs.stat(backup).catch(() => false))) await fs.rename(exe, backup);
      await fs.copyFile(path.join(staging, mod.id, path.basename(target)), target);
    }
    await hooks['did-deploy'](profile.id);
  }
  const api = {
    getState: () => state,
    onAsync: (name, f) => hooks[name] = f,
    store: { dispatch: action => {
      if (typeof action === 'function') action();
      else state.session.plugins = pluginReducer.reducers[action.type](state.session.plugins, action.payload);
    } },
    setStylesheet: (_, file) => sheet = file,
    events: { on: (event, f) => events[event] = f, emit: (name, ...args) => {
      const done = args.at(-1);
      if (name === 'trigger-test-run') {
        assert.equal(args[0], 'jc2-setup-check');
        triggered++;
      } else if (name === 'start-download') {
        const [urls, info, file, callback, mode, options] = args;
        assert.deepEqual(urls, [packages.loader.url]);
        assert.equal(info.game, game.id);
        assert.equal(file, packages.loader.name);
        assert.equal(mode, 'never');
        assert.equal(options.allowInstall, false);
        if (existing) callback({ name: 'AlreadyDownloaded', downloadId: 'downloaded' });
        else callback(null, 'downloaded');
      } else if (name === 'start-install-download') {
        assert.equal(args[0], 'downloaded');
        mods.loader = { id: 'loader', installationPath: 'loader', attributes: {}, archiveId: args[0] };
        fs.mkdir(path.join(staging, 'loader')).then(() =>
          fs.copyFile(process.env.JC2_DLL, path.join(staging, 'loader/dinput8.dll'))).then(() => done(null, 'loader'), done);
      } else if (name === 'create-mod') {
        mods[args[1].id] = args[1];
        done(null);
      } else {
        assert.equal(name, 'deploy-mods');
        deploy().then(() => done(null), done);
      }
      return true;
    } },
    showDialog: async (_, title, body, actions) => {
      buttons = actions.map(a => a.label);
      assert.ok(buttons.includes(choice));
      return { action: choice };
    },
    showErrorNotification: (_, err) => { throw err; },
  };
  const mock = {
    log() {}, selectors: { activeGameId: () => game.id, discoveryByGame: () => ({ path: dir }),
      installPathForGame: () => staging, activeProfile: () => profile, downloadPathForGame: () => dir,
      profileById: (_, pid) => pid === profile.id ? profile : undefined },
    actions: { setCategory: (gameId, id, value) => () => {
      state.persistent.categories ??= {};
      state.persistent.categories[gameId] ??= {};
      state.persistent.categories[gameId][id] = value;
    }, setModAttribute: (_, id, key, value) => () => mods[id].attributes[key] = value,
      setModEnabled: (_, id, enabled) => () => profile.modState[id] = { enabled } },
    util: { DataInvalid: Error, ProcessCanceled: Error,
      getManifest: async () => ({ targetPath: dir, files: [{ relPath: 'dropzone/radio.dds', source: 'radio' }] }),
      UserCanceled: class extends Error {}, opn: url => opened = url },
  };
  const Module = require('module');
  const load = Module._load;
  t.mock.method(Module, '_load', function (name, ...args) {
    return name === 'vortex-api' ? mock : load.call(this, name, ...args);
  });
  const base = path.resolve(process.env.JC2_PACKAGE || '.');
  require(path.join(base, 'index.js')).default({
    api, registerGame: g => game = g, registerAction: (...args) => action = args[5],
    registerAttributeExtractor: (_, f) => extract = f,
    registerReducer: (slice, reducer) => {
      assert.deepEqual(slice, ['session', 'plugins']);
      pluginReducer = reducer;
    },
    registerTest: (key, event, callback) => checks[key] = callback,
    registerInstaller: (...args) => installer = args, once: f => f(),
  });
  assert.equal(game.queryArgs.steam[0].id, '8190');
  assert.equal(game.queryArgs.gog[0].id, '1833855510');
  assert.ok(game.queryArgs.registry.some(r => r.id.endsWith('Steam App 8190:InstallLocation')));
  assert.ok(game.queryArgs.registry.some(r => r.id.endsWith('GOG.com\\Games\\1833855510:path')));
  assert.deepEqual(game.requiredFiles, ['JustCause2.exe', 'archives_win32/pc0.tab']);
  assert.equal(game.queryModPath(), '.');
  state.app = { appVersion: '2.12.0' };
  const installInfo = {};
  await hooks['will-install-mod'](game.id, undefined, 'JC2-Wingsuit-1.0.1-preview', installInfo);
  assert.equal(installInfo.choices.options[0].groups[0].choices[0].name, 'Standalone');
  const otherGame = {};
  await hooks['will-install-mod']('other', undefined, 'JC2-Wingsuit-1.0.1-preview', otherGame);
  assert.equal(otherGame.choices, undefined);
  await fs.mkdir(path.join(dir, 'dropzone'), { recursive: true });
  await fs.writeFile(path.join(dir, 'dropzone', 'radio.dds'), '');
  const arbitraryInstaller = {};
  await hooks['will-install-mod'](game.id, undefined, 'Other-JC2-Mod', arbitraryInstaller);
  assert.equal(arbitraryInstaller.choices, undefined);
  assert.equal(state.session.plugins.pluginList['dropzone/radio.dds'].modId, 'radio');
  events['gamemode-activated']('other');
  assert.equal(state.session.plugins.pluginList['dropzone/radio.dds'], undefined);
  await Promise.resolve();
  const categories = state.persistent.categories.justcause2;
  for (const name of ['Vehicles', 'Weapons', 'Models and Textures', 'Gameplay', 'Weather and Lighting']) {
    assert.ok(Object.values(categories).some(c => c.name === name && c.parentCategory === '1'));
  }
  for (const [id, [title, category]] of Object.entries({
    'JC2-Wingsuit': ['Wingsuit', 'Movement'], JC2BugFixes: ['JC2 Bug Fixes', 'Bug Fixes'],
    JC2FallingControl: ['Falling Control', 'Movement'], JC2IndependentTether: ['Independent Tether', 'Grappling Hook'],
    JC2GrappleAimAssist: ['Grapple Aim Assist', 'Grappling Hook'],
  })) {
    const download = { game: [game.id], localPath: id + '-2.1.2-FOMOD-preview3.zip' };
    const attrs = await extract({ download });
    assert.equal(attrs.customFileName, title);
    assert.equal(categories[attrs.category].name, category);
    assert.equal(attrs.author, 'JC2 Modding');
    assert.equal(attrs.version, '2.1.2');
    assert.equal(attrs.source, 'user-generated');
    assert.match(attrs.description, /ASI loader/);
    assert.deepEqual(await extract({ download, meta: { source: 'nexus' } }), {});
    assert.deepEqual(await extract({ download: { ...download, game: ['other'] } }), {});
    assert.deepEqual(await extract({ download: { ...download, modInfo: { nexus: { ids: {} } } } }), {});
  }
  for (const [id, version, name, category, controls = false] of [
    ['JC2-Wingsuit', '1.0.0', 'Wingsuit', 'Movement', true],
    ['JC2-Parachute-Improvements', '3.0.0', 'Parachute Improvements', 'Movement'],
    ['JC2-Vehicle-Camera-Modes', '0.1.1', 'Vehicle Camera Modes', 'Vehicles'],
    ['JC2-Panau-Radio', '0.1.0', 'Panau Radio', 'Audio'],
    ['JC2-Panau-Radio', '0.1.1', 'Panau Radio', 'Audio', true],
    ['JC2-Panau-Radio-Example-Stations', '0.1.1', 'Panau Radio Example Stations', 'Audio'],
    ['JC2-Panau-Map-Tools', '0.1.1', 'Panau Map Tools', 'User Interface'],
    ['JC2-Black-Market-Weapon-Icons', '0.1.1', 'Black Market Weapon Icons', 'User Interface'],
  ]) {
    for (const suffix of ['', '-preview', '-FOMOD-preview', '-manual-preview']) {
      const localPath = id + '-' + version + suffix + '.zip';
      const attrs = await extract({ download: { game: [game.id], localPath } });
      assert.equal(attrs.customFileName, name);
      assert.equal(attrs.version, suffix === '-preview' ? version + '-preview' : version);
      assert.equal(categories[attrs.category].name, category);
      assert.equal(/Asset Composition/.test(attrs.description), controls);
    }
  }
  const framework = await extract({ download: { game: [game.id], localPath: 'JC2-Asset-Composition-0.3.1.zip' } });
  assert.equal(categories[framework.category].name, 'Frameworks');
  const enhanced = await extract({ download: { game: [game.id], localPath: 'JC2-Enhanced-Edition-Active-FOMOD.zip' } });
  assert.equal(categories[enhanced.category].name, 'Overhauls');
  const refreshed = { 1: { name: 'Just Cause 2' }, 5: { name: 'My Textures' }, 25: { name: 'Performance' } };
  state.persistent.categories.justcause2 = refreshed;
  events['update-categories']('other');
  await Promise.resolve();
  assert.equal(Object.keys(refreshed).length, 3);
  events['update-categories'](game.id);
  await Promise.resolve();
  assert.equal(refreshed[5].name, 'My Textures');
  assert.equal(Object.values(refreshed).filter(c => c.name === 'Performance').length, 1);
  assert.deepEqual(await extract({ download: { game: [game.id], localPath: 'other-1.0.0-FOMOD-preview2.zip' } }), {});
  assert.equal((await installer[2]([], 'other')).supported, false);
  assert.equal((await installer[2]([], 'justcause2')).supported, true);
  for (const config of ['fomod/ModuleConfig.xml', 'Wrapper\\FOMOD\\moduleconfig.XML']) {
    assert.equal((await installer[2]([config, 'Options/1.ini', 'mod.asi'], 'justcause2')).supported, false);
  }
  assert.equal((await installer[3](['mod/test.dds'])).instructions[0].destination, 'dropzone\\test.dds');
  assert.equal(triggered, 2);
  events['gamemode-activated']('justcause2');
  await hooks['did-deploy']('other');
  assert.equal(triggered, 3);
  await hooks['did-deploy'](profile.id);
  assert.equal(triggered, 4);
  await action();
  assert.ok(!buttons.includes('Find Framework'));
  const manifests = path.join(dir, 'JC2AssetComposition', 'mods');
  await fs.mkdir(manifests, { recursive: true });
  await fs.writeFile(path.join(manifests, 'example.jc2mod.json'), JSON.stringify({
    version: 1, id: 'test.mod', contributions: [{ asset: 'gui/frontend.blz' }],
  }));
  choice = 'Find Framework';
  await action();
  assert.equal(opened, packages.frameworkUrl);
  assert.equal(new URL(opened).hostname, 'www.nexusmods.com');
  choice = 'Install ASI Loader';
  const zip = path.join(dir, record.localPath);
  await fs.writeFile(zip, 'invalid');
  await assert.rejects(action(), /verification failed/);
  assert.deepEqual(mods, {});
  if (process.env.JC2_LOADER && process.env.JC2_DLL && process.env.JC2_STOCK) {
    await fs.copyFile(process.env.JC2_STOCK, exe);
    const stock = await fs.readFile(exe);
    await fs.copyFile(process.env.JC2_LOADER, zip);
    const loaderFix = await checks['justcause2-loader']();
    const patchFix = await checks['justcause2-patch']();
    assert.match(patchFix.description.long, /2 GB to 4 GB/);
    assert.equal(loaderFix.description.short, 'Ultimate ASI Loader missing');
    assert.match(loaderFix.description.long, /run custom code/);
    assert.doesNotMatch(loaderFix.description.long, /dropzone|Wingsuit|JC2 Bug Fixes/i);
    existing = true;
    await loaderFix.automaticFix();
    assert.equal(mods.loader.attributes.version, '9.7.4');
    assert.equal(mods.loader.attributes.author, 'ThirteenAG');
    assert.equal(refreshed[mods.loader.attributes.category].name, 'Utilities');
    assert.equal(mods.loader.attributes.modSize, (await fs.stat(dll)).size);
    assert.equal(mods.loader.attributes.description, loaderFix.description.long);
    assert.equal(mods.loader.attributes.source, 'website');
    assert.equal(mods.loader.attributes.url, 'https://github.com/ThirteenAG/Ultimate-ASI-Loader');
    assert.equal(mods.loader.attributes.homepage, mods.loader.attributes.url);
    choice = 'Cancel';
    await patchFix.automaticFix();
    assert.equal(Object.keys(mods).length, 1);
    choice = 'Generate Patch';
    await patchFix.automaticFix();
    assert.equal(Object.keys(mods).length, 2);
    const patchMod = Object.values(mods).find(m => m.attributes.jc2Setup === 'patch');
    assert.equal(patchMod.attributes.category, '25');
    assert.equal(patchMod.attributes.author, require('./info.json').author);
    assert.equal(patchMod.attributes.modSize, stock.length);
    assert.equal(patchMod.attributes.description, patchFix.description.long);
    assert.equal(patchMod.attributes.source, 'user-generated');
    for (const { attributes } of Object.values(mods)) {
      assert.ok(attributes.installTime);
      assert.equal(attributes.name, attributes.customFileName);
      assert.ok(attributes.variant && attributes.version);
    }
    delete patchMod.attributes.category;
    delete patchMod.attributes.source;
    mods.loader.attributes.source = 'unsupported';
    events.startup();
    events['gamemode-activated'](game.id);
    assert.equal(patchMod.attributes.category, undefined);
    assert.equal(patchMod.attributes.source, undefined);
    assert.equal(mods.loader.attributes.source, 'unsupported');
    assert.equal((await patch.inspect(dir)).patch, 'Enabled via Vortex');
    const output = await fs.readFile(exe);
    assert.ok(output.equals(enable(stock)));
    assert.ok((await fs.readFile(backup)).equals(stock));
    await assert.rejects(patch.restoreLegacy(dir, patch.hash(output)));
    await fs.unlink(dll);
    await fs.rename(backup, exe);
    await hooks['did-purge'](profile.id);
    assert.ok(stock.equals(await fs.readFile(exe)));
    assert.equal(await checks['justcause2-patch'](), undefined);
    assert.equal(await checks['justcause2-loader'](), undefined);
    await deploy();
    assert.ok(output.equals(await fs.readFile(exe)));
    assert.equal(patch.hash(await fs.readFile(dll)), packages.loader.dllSha256);
    await fs.writeFile(exe, 'changed build');
    await assert.rejects(deploy(), /changed/);
    assert.equal(await fs.readFile(exe, 'utf8'), 'changed build');
  }
  if (process.env.JC2_PACKAGE) {
    assert.equal((await fs.readdir(base)).some(n => /\.(zip|asi|dll|exe)$/i.test(n)), false);
    const styles = await fs.readFile(sheet, 'ascii');
    const rules = styles.split('}');
    for (const [selector, image] of [
      ['/294/tile.jpg', 'gameart.jpg'],
      ['/294/thumbnail.jpg', 'icon.jpg'],
      ['img[src$="/icon_cache/justcause2.jpg"]', 'icon.jpg'],
      ['button[aria-label="Just Cause 2"] > img.object-cover', 'icon.jpg'],
    ]) {
      const rule = rules.find(s => s.includes(selector));
      assert.ok(rule?.includes((await fs.readFile(image)).toString('base64')), selector);
    }
  }
});
