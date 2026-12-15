const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs').promises;
const { plan, install, marker } = require('./installer');
const { scan } = require('./scan');
const patch = require('./patch');
const { headers, enable } = require('./pe');

async function fixture(t) {
  await fs.mkdir('build', { recursive: true });
  const dir = await fs.mkdtemp(path.resolve('build', 'test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'JustCause2.exe'), 'unknown');
  return dir;
}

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
  await assert.rejects(patch.change(dir, false));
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
  await patch.change(dir, false, stock.digest);
  const patched = await patch.inspect(dir);
  assert.equal(patched.digest, 'c97a90372d62a2e099fff0ea9e852308cffc4f4b26bc62b252d9faefbebaf0e5');
  assert.equal(patched.patch, 'Patched (restorable)');
  await assert.rejects(patch.change(dir, false, patched.digest));
  await patch.change(dir, true, patched.digest);
  assert.deepEqual(await patch.inspect(dir), stock);
  await fs.writeFile(path.join(dir, patch.backupName), 'different');
  await assert.rejects(patch.change(dir, false, stock.digest), /Invalid original/);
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
  await assert.rejects(patch.change(dir, false, patch.hash(data)));
  await patch.change(dir, false, before.digest);
  const after = await patch.inspect(dir);
  assert.equal(after.patch, 'Patched (restorable)');
  const backup = path.join(dir, patch.backupName + '-' + after.digest);
  await fs.rename(backup, exe + '.Backup');
  assert.equal((await patch.inspect(dir)).patch, 'Patched (restorable)');
  await fs.writeFile(exe + '.Backup', data);
  assert.equal((await patch.inspect(dir)).patch, 'Already enabled');
  await assert.rejects(patch.change(dir, true, after.digest));
  await fs.writeFile(exe + '.Backup', variant);
  await patch.change(dir, true, after.digest);
  assert.ok(variant.equals(await fs.readFile(exe)));
});

test('Vortex registration, installer, deployment and optional dependency flow', async t => {
  const dir = await fixture(t);
  let game, installer, action, deploy, notice, archive, sheet, opened, buttons;
  const packages = require('./packages.json');
  const record = { state: 'finished', localPath: packages.loader.name, game: ['justcause2'] };
  let choice = 'Close';
  let existing = false;
  const api = {
    getState: () => ({ persistent: { downloads: { files: { downloaded: record } } } }),
    onAsync: (_, f) => deploy = f,
    setStylesheet: (_, file) => sheet = file,
    events: { on() {}, emit: (name, ...args) => {
      if (name === 'start-download') {
        const [urls, info, file, done, mode, options] = args;
        assert.deepEqual(urls, [packages.loader.url]);
        assert.equal(info.game, game.id);
        assert.equal(file, packages.loader.name);
        assert.equal(mode, 'never');
        assert.equal(options.allowInstall, false);
        if (existing) done({ name: 'AlreadyDownloaded', downloadId: 'downloaded' });
        else done(null, 'downloaded');
      } else {
        assert.equal(name, 'start-install-download');
        archive = args[0];
      }
      return true;
    } },
    sendNotification: n => notice = n, dismissNotification() {},
    showDialog: async (_, title, body, actions) => {
      buttons = actions.map(a => a.label);
      assert.ok(buttons.includes(choice));
      return { action: choice };
    },
    showErrorNotification: (_, err) => { throw err; },
  };
  const mock = {
    log() {}, selectors: { activeGameId: () => game.id, discoveryByGame: () => ({ path: dir }),
      downloadPathForGame: () => dir, profileById: (_, gameId) => ({ gameId }) },
    util: { DataInvalid: Error,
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
    registerInstaller: (...args) => installer = args, once: f => f(),
  });
  assert.equal(game.queryArgs.steam[0].id, '8190');
  assert.equal(game.queryArgs.gog[0].id, '1833855510');
  assert.ok(game.queryArgs.registry.some(r => r.id.endsWith('Steam App 8190:InstallLocation')));
  assert.ok(game.queryArgs.registry.some(r => r.id.endsWith('GOG.com\\Games\\1833855510:path')));
  assert.deepEqual(game.requiredFiles, ['JustCause2.exe', 'archives_win32/pc0.tab']);
  assert.equal(game.queryModPath(), '.');
  assert.equal((await installer[2]([], 'other')).supported, false);
  assert.equal((await installer[2]([], 'justcause2')).supported, true);
  for (const config of ['fomod/ModuleConfig.xml', 'Wrapper\\FOMOD\\moduleconfig.XML']) {
    assert.equal((await installer[2]([config, 'Options/1.ini', 'mod.asi'], 'justcause2')).supported, false);
  }
  assert.equal((await installer[3](['mod/test.dds'])).instructions[0].destination, 'dropzone\\test.dds');
  await deploy('other');
  assert.equal(notice, undefined);
  await deploy('justcause2');
  assert.ok(notice);
  await action();
  assert.ok(!buttons.includes('Find Framework'));
  const mods = path.join(dir, 'JC2AssetComposition', 'mods');
  await fs.mkdir(mods, { recursive: true });
  await fs.writeFile(path.join(mods, 'example.jc2mod.json'), JSON.stringify({
    version: 1, id: 'test.mod', contributions: [{ asset: 'gui/frontend.blz' }],
  }));
  choice = 'Find Framework';
  await action();
  assert.equal(opened, packages.frameworkUrl);
  assert.equal(new URL(opened).hostname, 'www.nexusmods.com');
  choice = 'Install Loader';
  const zip = path.join(dir, record.localPath);
  await fs.writeFile(zip, 'invalid');
  await assert.rejects(action(), /verification failed/);
  assert.equal(archive, undefined);
  if (process.env.JC2_LOADER) {
    await fs.copyFile(process.env.JC2_LOADER, zip);
    for (existing of [false, true]) {
      archive = undefined;
      await action();
      assert.equal(archive, 'downloaded');
    }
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
