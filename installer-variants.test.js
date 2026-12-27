const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const base = path.resolve(process.env.JC2_PACKAGE || '.');
const { plan, install } = require(path.join(base, 'installer.js'));

async function chooseBlue(files) {
  const result = await install(plan(files), units => units.filter(unit => unit.required || /Blue$/i.test(unit.label)));
  return result.instructions.filter(i => i.type === 'copy').map(i => i.source);
}

test('choosing a variant keeps its entire payload and shared files', async () => {
  const files = ['Pack/core.asi', 'Pack/Red/dropzone/skin.dds', 'Pack/Blue/dropzone/skin.dds',
    'Pack/Red/Icons/red.dds', 'Pack/Blue/blue.ini', 'Pack/Blue/AssetComposition/mods/test/texture.bin'];
  assert.deepEqual(await chooseBlue(files), files.filter(file => !file.includes('/Red/')));
});

test('nested Dropzone alternatives use the same case-insensitive conflict path', async () => {
  const files = ['dropzone/Red/Car.dds', 'dropzone/Blue/CAR.dds', 'dropzone/Red/extra.dds', 'dropzone/common.dds'];
  assert.deepEqual(await chooseBlue(files), [files[1], files[3]]);
});

test('nested replacements keep sibling files with their variant', async () => {
  const files = ['Pack/Red/Paint/Cars/body.dds', 'Pack/Blue/Paint/Cars/body.dds',
    'Pack/Red/Details/stripe.dds', 'Pack/Blue/Details/badge.dds', 'Pack/base.asi'];
  assert.deepEqual(await chooseBlue(files), [files[1], files[3], files[4]]);
});

test('loose assets and paired plugin data have distinct destinations', () => {
  const groups = plan(['City.asi', 'City.dat', 'City/towns.csv', 'City/NOTICE.txt', 'other/roads.csv',
    'level.nlz', 'player.afsm', 'jet.epe', 'jet.mvdoll', 'dropzone/extra/test.sst', 'unrelated.dat',
    'scripts/Tools.asi', 'scripts/Tools/data.json']);
  assert.deepEqual([...groups.keys()], ['city.asi', 'city.dat', 'city\\towns.csv', 'city\\notice.txt',
    'dropzone\\roads.csv', 'dropzone\\level.nlz', 'dropzone\\player.afsm', 'dropzone\\jet.epe',
    'dropzone\\jet.mvdoll', 'dropzone\\test.sst', 'scripts\\tools.asi', 'scripts\\tools\\data.json']);
});

test('loose libraries and plugin configuration work without a filename list', async () => {
  const files = ['Pack/cudart.dll', 'Pack/CUFFT.DLL', 'Pack/dxvk.conf', 'Pack/ThirdParty.dll',
    'Pack/ThirdParty.json', 'Pack/ThirdParty.dat', 'Pack/renderer.cfg', 'Pack/options.toml'];
  const { instructions } = await install(plan(files), assert.fail);
  assert.deepEqual(instructions, files.map(source => ({
    type: 'copy', source, destination: path.win32.basename(source).toLowerCase(),
  })));
  assert.deepEqual([...plan(['foo.dll', 'bar.dll', 'unrelated.json']).keys()], ['foo.dll', 'bar.dll']);
});

test('nested DLL dependencies stay with their owner and variant', async () => {
  const files = ['Pack/Fog.asi', 'Pack/Fog/lib/Helper.dll', 'Pack/Fog/lib/Helper.ini',
    'Pack/Renderer.dll', 'Pack/Renderer/bin/codec.dll', 'Pack/scripts/UI/Font.dll',
    'Pack/plugins/Input/Input.asi', 'Pack/plugins/Input/Input/bindings.json'];
  const { instructions } = await install(plan(files), assert.fail);
  assert.deepEqual(instructions.map(i => i.destination),
    files.map(source => source.slice(5).replaceAll('/', '\\').toLowerCase()));
  const variants = ['Red/Cloud.dll', 'Blue/CLOUD.dll', 'Blue/Cloud/lib/fast.dll', 'Red/Cloud/lib/slow.dll'];
  assert.deepEqual(await chooseBlue(variants), variants.slice(1, 3));
});

test('tool dependencies and excluded folders never become game DLLs', () => {
  const skipped = [];
  const files = ['Render.dll', 'Tools/Pack.exe', 'Tools/support.dll', 'Tools/lib/extra.dll',
    'backup/old.dll', 'dropzone/asset.dll', 'fomod/setup.dll', 'DLC/other.dll', 'archives_win32/lib.dll'];
  assert.deepEqual([...plan(files, skipped).keys()], ['render.dll']);
  assert.deepEqual(skipped, files.slice(1));
  assert.throws(() => plan(['../render.dll']), /Invalid archive path/);
  assert.throws(() => plan(['Lib.dll', 'LIB.DLL']), /Duplicate archive path/);
});

test('unsupported archives give specific guidance and unsafe names fail closed', () => {
  for (const [file, pattern] of [['slot.sav', /back up/], ['utility.exe', /program/], ['tool.ct', /Cheat Engine/],
    ['inner.7z', /nested/], ['cover.jpg', /documentation/], ['music.fsb', /sound\/fmod/]]) {
    assert.throws(() => plan([file]), pattern);
  }
  for (const file of ['../', 'CON .ini', 'lpt0.dat', 'MYFILE~1.dds', 'foo\\..\\bad.ini']) {
    assert.throws(() => plan(['ok.asi', file]), /Invalid archive path/);
  }
  assert.throws(() => plan(['A/Sky.dds', 'a\\SKY.DDS']), /Duplicate archive path/);
});

test('Vortex prompts once per archive, retries conflicts, respects cancellation and records selections', async t => {
  class UserCanceled extends Error {}
  const mock = { util: { UserCanceled, DataInvalid: Error }, log() {} };
  const load = Module._load;
  t.mock.method(Module, '_load', function (name, ...args) {
    return name === 'vortex-api' ? mock : load.call(this, name, ...args);
  });
  let run, supports;
  const api = {};
  require(path.join(base, 'index.js')).default({
    api, registerGame() {}, registerAction() {}, registerAttributeExtractor() {}, registerReducer() {},
    registerTest() {}, registerInstaller(_, priority, check, install) { supports = check; run = install; }, once() {},
  });
  const libraries = ['Pack/Library.dll', 'Pack/renderer.conf'];
  assert.equal((await supports(libraries, 'justcause2')).supported, true);
  assert.equal((await supports([...libraries, 'Pack/FOMOD/ModuleConfig.xml'], 'justcause2')).supported, false);
  assert.deepEqual((await run(libraries)).instructions.map(i => i.destination), ['library.dll', 'renderer.conf']);
  const files = ['Shared/base.asi', 'Red/dropzone/paint.dds', 'Blue/dropzone/paint.dds', 'Red/red.ini',
    'Day/sky.dds', 'Night/sky.dds', 'Optional/Extra/menu.blz', 'Optional/Audio/sound/fmod/test.fsb',
    'Red/extras/unique.bin'];
  const ordinary = await run(['Pack/models/jet.eez', 'Pack/textures/body.dds', 'Pack/gui/frontend.blz',
    'Pack/scripts/plugin.asi', 'Pack/dropzone/water.dds', 'Pack/desktop.ini']);
  assert.equal(ordinary.instructions.length, 5);
  let count = 0;
  api.showDialog = (type, title, { text, checkboxes }) => {
    assert.equal(title, 'Choose Components');
    assert.match(text, /Shared/);
    const input = {};
    if (++count === 1) {
      assert.deepEqual(checkboxes.map(b => b.value), [true, false, true, false, false, false]);
    } else {
      assert.match(text, /paint\.dds/);
      assert.ok(checkboxes.every(b => b.value));
    }
    for (const box of checkboxes) input[box.id] = count === 1 || /Blue|Night|Audio/.test(box.text);
    return { action: 'Install', input };
  };
  const { instructions } = await run(files);
  assert.equal(count, 2);
  assert.deepEqual(instructions.filter(i => i.type === 'copy').map(i => i.source), [files[0], files[2], files[5], files[7]]);
  assert.deepEqual(instructions.at(-1), { type: 'attribute', key: 'variant', value: 'Blue, Night, Optional\\Audio' });
  api.showDialog = () => ({ action: 'Cancel' });
  await assert.rejects(run(files), UserCanceled);
  await assert.rejects(run(['tool.exe', 'weather.dds']), UserCanceled);
  api.showDialog = (type, title, { text }) => {
    assert.equal(type, 'info');
    assert.equal(title, 'No Supported Files');
    assert.match(text, /nested archives/);
  };
  await assert.rejects(run(['packed.zip']), UserCanceled);
  api.showDialog = () => ({ action: 'Install Supported Files' });
  assert.deepEqual((await run(['tool.exe', 'weather.dds'])).instructions,
    [{ type: 'copy', source: 'weather.dds', destination: 'dropzone\\weather.dds' }]);
});
