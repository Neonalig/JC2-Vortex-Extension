const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs').promises;
const { plan, install, marker } = require('./installer');
const { scan } = require('./scan');
const patch = require('./patch');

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

test('Steam executable round trip and backup protection', { skip: !process.env.JC2_STOCK }, async t => {
  const dir = await fixture(t);
  const exe = path.join(dir, 'JustCause2.exe');
  await fs.copyFile(process.env.JC2_STOCK, exe);
  assert.equal(await patch.status(dir), 'Stock');
  await patch.change(dir, false);
  assert.equal(await patch.status(dir), 'Patched (restorable)');
  await patch.change(dir, true);
  assert.equal(await patch.status(dir), 'Stock');
  await fs.writeFile(path.join(dir, patch.backupName), 'different');
  await assert.rejects(patch.change(dir, false), /Invalid original/);
  assert.equal(await patch.status(dir), 'Stock');
});

test('Vortex registration, installer, deployment and optional dependency flow', async t => {
  const dir = await fixture(t);
  let game, installer, action, deploy, notice, archive;
  const api = {
    getState: () => ({}), onAsync: (_, f) => deploy = f,
    events: { on() {}, emit: (name, zip) => { assert.equal(name, 'start-install'); archive = zip; } },
    sendNotification: n => notice = n, dismissNotification() {},
    showDialog: async () => ({ action: 'Install Loader' }),
    showErrorNotification: (_, err) => { throw err; },
  };
  const mock = {
    log() {}, selectors: { activeGameId: () => game.id, discoveryByGame: () => ({ path: dir }),
      profileById: (_, gameId) => ({ gameId }) },
    util: { GameStoreHelper: { findByAppId: async app => ({ gamePath: app }) }, DataInvalid: Error },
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
  assert.equal(await game.queryPath(), '8190');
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
  if (process.env.JC2_PACKAGE) {
    await action();
    assert.equal(path.basename(archive), require('./packages.json').loader.name);
    api.showDialog = async () => ({ action: 'Install Framework' });
    await action();
    assert.equal(path.basename(archive), require('./packages.json').framework.name);
  }
});
