const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { escapeXml, writePackage, file } = require('../fomod-package');

const { metadata } = require('./metadata');

function checkCover(file) {
  const png = fs.readFileSync(file);
  assert(png.length >= 33 && png.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
    png.toString('ascii', 12, 16) === 'IHDR' && png.readUInt32BE(16) === 1280 && png.readUInt32BE(20) === 720,
    'Expected a 1280 x 720 PNG cover: ' + file);
}

function buildAssets(project, stage, output, id, version) {
  checkCover(path.join(project, 'artwork', 'cover.png'));
  const customFile = path.join(project, 'fomod.json');
  const custom = fs.existsSync(customFile) ? JSON.parse(fs.readFileSync(customFile, 'utf8')) : null;
  const info = custom ? { name: project, version, author: require('../info.json').author,
    category: custom.category, description: custom.description, requires: custom.requires } : metadata(id, version);
  const files = fs.readdirSync(stage, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(stage, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, '\\'))
    .sort();
  assert(files.length, 'Missing install assets');
  const descriptors = files.filter(name => name.endsWith('.jc2settings.json'));
  assert(descriptors.length === 1, 'Expected one in-game settings descriptor');
  const descriptor = JSON.parse(fs.readFileSync(path.join(stage, ...descriptors[0].split('\\')), 'utf8'));
  if (descriptor.frameworkVersion) {
    const minimum = descriptor.frameworkVersion;
    assert(/^\d+\.\d+\.\d+$/.test(minimum), 'Invalid framework version');
    info.requires = { ...info.requires, 'JC2 Asset Composition': '>=' + minimum };
    info.description = info.description.replace(/ Requires JC2 Asset Composition [\d.]+(?: or later)?\./, '') +
      ' Configure options in the in-game Mods menu. Requires JC2 Asset Composition ' + minimum + ' or later.';
  }
  assert(!files.some(name => name.endsWith('.ini')), 'Settings must be managed in game');
  assert(!files.some(name => /(?:^|[\\/]|-)install\.md$/i.test(name)), 'Installation instructions belong on the mod page');
  assert(/^\d+\.\d+\.\d+$/.test(version), 'Expected a single release version');
  const cover = 'fomod\\cover.png';
  fs.cpSync(stage, output, { recursive: true });
  fs.mkdirSync(path.join(output, 'fomod'), { recursive: true });
  fs.copyFileSync(path.join(project, 'artwork', 'cover.png'), path.join(output, 'fomod', 'cover.png'));
  writePackage(output, info.name, '<requiredInstallFiles>' +
    files.map(name => file(escapeXml(name))).join('') + '</requiredInstallFiles>', info, cover);
}

if (require.main === module) {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === '--check-cover') checkCover(args[0]);
  else if (mode === '--assets') buildAssets(...args);
  else buildAssets(mode, ...args);
}
module.exports = { writePackage, file };
