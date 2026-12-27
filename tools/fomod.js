const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const assert = require('assert/strict');
const { escapeXml, writePackage, file } = require('../fomod-package');

function checkCover(file) {
  const png = fs.readFileSync(file);
  assert(png.length >= 33 && png.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
    png.toString('ascii', 12, 16) === 'IHDR' && png.readUInt32BE(16) === 1280 && png.readUInt32BE(20) === 720,
    'Expected a 1280 x 720 PNG cover: ' + file);
}

/** Writes an 8-bit RGB or RGBA PNG at half size for the Mods menu detail panel. */
function writeMenuCover(source, target) {
  const png = fs.readFileSync(source);
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const [depth, type, , , interlace] = png.subarray(24, 29);
  assert(depth === 8 && (type === 2 || type === 6) && !interlace, 'Expected an 8-bit RGB or RGBA cover: ' + source);
  const channels = type === 6 ? 4 : 3;
  const chunks = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString('ascii', at + 4, at + 8) === 'IDAT') chunks.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const data = zlib.inflateSync(Buffer.concat(chunks));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (stride + 1)];
    const row = data.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? pixels[y * stride + x - channels] : 0;
      const b = y ? pixels[(y - 1) * stride + x] : 0;
      const c = x >= channels && y ? pixels[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const predict = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      pixels[y * stride + x] = row[x] + predict;
    }
  }
  const w = width >> 1, h = height >> 1, out = Buffer.alloc((w * channels + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w * channels; x++) {
      const at = 2 * y * stride + 2 * x - x % channels;
      out[y * (w * channels + 1) + 1 + x] =
        (pixels[at] + pixels[at + channels] + pixels[at + stride] + pixels[at + stride + channels] + 2) >> 2;
    }
  }
  const chunk = (name, body) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(name, 'ascii'), body])));
    return Buffer.concat([head, Buffer.from(name, 'ascii'), body, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, type, 0, 0, 0], 8);
  fs.writeFileSync(target, Buffer.concat([png.subarray(0, 8), chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(out, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
}

function buildAssets(project, stage, output, version) {
  const coverSource = path.join(project, 'artwork', 'cover.png');
  checkCover(coverSource);
  const manifest = JSON.parse(fs.readFileSync(path.join(project, 'fomod.json'), 'utf8'));
  assert(/^[ -z|~]+$/.test(manifest.description), 'The description must be printable ASCII without braces');
  assert(!/Requires (?:a Win32 ASI loader|Asset Composition)|Configure options in the in-game Mods menu/
    .test(manifest.description), 'The builder writes the loader, framework and Mods menu sentences');
  const info = { name: manifest.name ?? path.basename(path.resolve(project)), version,
    author: manifest.author ?? require('../info.json').author, category: manifest.category, description: manifest.description,
    requires: manifest.requires };
  assert(typeof info.author === 'string' && info.author.trim(), 'Expected a mod author');
  const files = fs.readdirSync(stage, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(stage, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, '\\'));
  assert(files.length, 'Missing install assets');
  const descriptors = files.filter(name => name.endsWith('.jc2settings.json'));
  assert(descriptors.length === 1, 'Expected one in-game settings descriptor');
  const descriptor = JSON.parse(fs.readFileSync(path.join(stage, ...descriptors[0].split('\\')), 'utf8'));
  if (descriptor.frameworkVersion) {
    const minimum = descriptor.frameworkVersion;
    assert(/^\d+\.\d+\.\d+$/.test(minimum), 'Invalid framework version');
    info.requires = { ...info.requires, 'Asset Composition': '>=' + minimum };
    info.description += ' Configure options in the in-game Mods menu.';
  }
  if (files.some(name => name.endsWith('.asi'))) info.description += ' Requires a Win32 ASI loader.';
  if (descriptor.frameworkVersion)
    info.description += ' Requires Asset Composition ' + descriptor.frameworkVersion + ' or later.';
  assert(!files.some(name => name.endsWith('.ini')), 'Settings must be managed in game');
  assert(!files.some(name => /(?:^|[\\/]|-)install\.md$/i.test(name)), 'Installation instructions belong on the mod page');
  assert(/^\d+\.\d+\.\d+$/.test(version), 'Expected a single release version');
  // The Mods menu detail panel reads the brief, author and cover from the installed descriptor.
  const menuCover = path.join(path.dirname(descriptors[0]), descriptor.id, 'cover.png');
  assert(!files.includes(menuCover), 'The builder writes the Mods menu cover: ' + menuCover);
  Object.assign(descriptor, { brief: manifest.description, author: info.author, cover: 'cover.png' });
  fs.cpSync(stage, output, { recursive: true });
  fs.writeFileSync(path.join(output, ...descriptors[0].split('\\')), JSON.stringify(descriptor, null, 2) + '\n');
  fs.mkdirSync(path.join(output, path.dirname(menuCover)), { recursive: true });
  writeMenuCover(coverSource, path.join(output, menuCover));
  files.push(menuCover);
  files.sort();
  const cover = 'fomod\\cover.png';
  fs.mkdirSync(path.join(output, 'fomod'), { recursive: true });
  fs.copyFileSync(coverSource, path.join(output, 'fomod', 'cover.png'));
  writePackage(output, info.name, '<requiredInstallFiles>' +
    files.map(name => file(escapeXml(name))).join('') + '</requiredInstallFiles>', info, cover);
}

if (require.main === module) {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === '--check-cover') checkCover(args[0]);
  else buildAssets(mode, ...args);
}
module.exports = { writePackage, file };
