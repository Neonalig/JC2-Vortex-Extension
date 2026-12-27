const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { execFileSync } = require('node:child_process');
const { preserveLegacySettings } = require('./mod-settings');
const { scan } = require('./scan');

async function fixture(t) {
  await fs.mkdir('build', { recursive: true });
  const root = await fs.mkdtemp(path.resolve('build', 'generic-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const mods = path.join(root, 'AssetComposition', 'mods');
  await fs.mkdir(mods, { recursive: true });
  await fs.writeFile(path.join(root, 'JustCause2.exe'), 'unknown');
  const descriptor = { version: 1, id: 'example.survey', name: 'Survey', section: 'Map',
    legacy: 'Old Survey.ini', settings: [{ key: 'Enabled' }] };
  const write = (name, data) => fs.writeFile(path.join(mods, name + '.jc2settings.json'), '\uFEFF' + JSON.stringify(data));
  return { root, mods, descriptor, write, config: path.join(root, 'AssetComposition', 'config', 'one') };
}

test('third-party settings keep root values and import missing per-option INIs', async t => {
  const { root, mods, config, descriptor, write } = await fixture(t);
  descriptor.settings = [
    { key: 'Enabled', legacyOption: 'Old/options.ini' },
    { key: 'Zoom', legacyOption: 'Old/options.ini' },
    { key: 'Other.Zoom', section: 'Other', legacyOption: 'Old/options.ini' },
  ];
  await write('Custom', descriptor);
  await fs.writeFile(path.join(mods, 'bad.jc2settings.json'), '{');
  await fs.writeFile(path.join(root, descriptor.legacy), '\uFEFF[Map]\nEnabled=0\n; Keep\nExtra=1\n', 'utf16le');
  await fs.mkdir(path.join(root, 'Old'));
  await fs.writeFile(path.join(root, 'Old', 'options.ini'), '[Map]\nEnabled=1\nZoom=4\n[Other]\nZoom=5');
  await preserveLegacySettings(root, 'one');
  const saved = path.join(config, 'example.survey.ini');
  const text = await fs.readFile(saved, 'utf8');
  assert.match(text, /\[Map\]\s+zoom=4\s+Enabled=0\s+; Keep\s+Extra=1\s+\[Other\]\s+zoom=5/);
  await fs.writeFile(saved, 'user edit');
  await preserveLegacySettings(root, 'one');
  assert.equal(await fs.readFile(saved, 'utf8'), 'user edit');
});

test('invalid legacy paths, device names and junctions cannot escape the game directory', async t => {
  const { root, config, descriptor, write } = await fixture(t);
  await fs.writeFile(path.join(root, descriptor.legacy), '[Map]\nEnabled=1');
  const link = path.join(root, 'link');
  await fs.mkdir(link);
  await fs.copyFile(path.join(root, descriptor.legacy), path.join(link, descriptor.legacy));
  const lstat = fs.lstat;
  t.mock.method(fs, 'lstat', async file => file === link ? { isSymbolicLink: () => true } : lstat(file));
  await write('badId', { ...descriptor, id: '../outside' });
  await write('device', { ...descriptor, id: 'con.test' });
  await write('badSource', { ...descriptor, legacy: 'link/Old Survey.ini' });
  await write('badOption', { ...descriptor, legacy: 'Absent.ini',
    settings: ['link/Old Survey.ini', '../Old Survey.ini', 'C:/Old Survey.ini'].map(legacyOption => ({ key: 'Enabled', legacyOption })) });
  await preserveLegacySettings(root, 'one');
  await assert.rejects(fs.stat(config), { code: 'ENOENT' });
});

test('settings-only mods report missing framework, missing plugins and duplicate IDs', async t => {
  const { root, descriptor, write } = await fixture(t);
  await write('one', descriptor);
  const first = await scan(root);
  assert.equal(first.needsFramework, true);
  assert.match(first.report, /Install Asset Composition/);
  assert.doesNotMatch(first.report, /Missing plugin/);
  await write('two', { ...descriptor, asi: 'Survey.asi' });
  const second = await scan(root);
  assert.match(second.report, /Duplicate settings ID example.survey/);
  assert.match(second.report, /Missing plugin.*Survey\.asi/);
  await fs.mkdir(path.join(root, 'scripts'));
  await fs.writeFile(path.join(root, 'scripts', 'survey.asi'), '');
  await fs.writeFile(path.join(root, 'AssetComposition.asi'), '');
  assert.doesNotMatch((await scan(root)).report, /Missing plugin|Install Asset Composition/);
});

test('the FOMOD and menu credit the author declared by the mod', async t => {
  const { root, descriptor } = await fixture(t);
  const stage = path.join(root, 'stage');
  const output = path.join(root, 'output');
  const file = descriptor.id + '.jc2settings.json';
  await fs.mkdir(stage);
  await fs.mkdir(path.join(root, 'artwork'));
  await fs.copyFile('artwork/cover.png', path.join(root, 'artwork', 'cover.png'));
  await fs.writeFile(path.join(root, 'fomod.json'), JSON.stringify({
    name: 'Survey', author: 'A & B', category: 'Gameplay', description: 'Show survey markers.',
  }));
  await fs.writeFile(path.join(stage, file), JSON.stringify(descriptor));
  execFileSync(process.execPath, ['tools/fomod.js', root, stage, output, '1.0.0']);
  assert.match(await fs.readFile(path.join(output, 'fomod', 'info.xml'), 'utf8'), /<Author>A &amp; B<\/Author>/);
  assert.equal(JSON.parse(await fs.readFile(path.join(output, file), 'utf8')).author, 'A & B');
});
