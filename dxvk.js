const fs = require('fs').promises;
const path = require('path');
const { promisify } = require('util');
const gunzip = promisify(require('zlib').gunzip);
const { hash } = require('./patch');
const { dxvk } = require('./packages.json');
const { writePackage, file } = require('./fomod-package');

const names = Object.keys(dxvk.files);
const conflicts = [...names, 'd3d10.dll', 'd3d10_1.dll'];
const zipName = 'JC2-DXVK-Win32-' + dxvk.version + '.zip';

async function wrappers(root) {
  return (await fs.readdir(root)).filter(file => conflicts.includes(file.toLowerCase()));
}

// Read only the three regular files in the pinned release. Archive paths never reach the filesystem.
async function extract(archive) {
  // The pinned release expands to a few MB. The cap stops a damaged or substituted download from exhausting memory.
  const tar = await gunzip(archive, { maxOutputLength: 64 * 1024 * 1024 }).catch(err => {
    throw new Error(err.code === 'ERR_BUFFER_TOO_LARGE' ? 'DXVK archive expands beyond 64 MB.' : 'Invalid DXVK archive.');
  });
  const files = {};
  for (let at = 0; at + 512 <= tar.length && tar[at];) {
    const member = tar.toString('ascii', at, at + 100).split('\0')[0];
    const size = parseInt(tar.toString('ascii', at + 124, at + 136), 8);
    const start = at + 512;
    if (!(size >= 0 && start + size <= tar.length)) throw new Error('Invalid DXVK archive.');
    const name = names.find(n => member === `dxvk-${dxvk.version}/x32/${n}`);
    if (name && tar[at + 156] === 0x30) {
      const data = tar.subarray(start, start + size);
      if (files[name] || hash(data) !== dxvk.files[name]) throw new Error('Invalid DXVK file: ' + name);
      files[name] = data;
    }
    at = start + Math.ceil(size / 512) * 512;
  }
  if (Object.keys(files).length !== names.length) throw new Error('Missing Win32 DXVK files.');
  return files;
}

async function readStage(stage) {
  const files = {};
  for (const file of names) {
    const data = await fs.readFile(path.join(stage, file));
    if (hash(data) !== dxvk.files[file])
      throw new Error('DXVK changed. Remove the mod and run Check Setup again.');
    files[file] = data;
  }
  return files;
}

async function validate(stage, root) {
  await readStage(stage);
  for (const file of await wrappers(root)) {
    const expected = dxvk.files[file.toLowerCase()];
    if (!expected || hash(await fs.readFile(path.join(root, file))) !== expected)
      throw new Error('Another graphics wrapper is present: ' + file);
  }
}

async function packageZip(sevenZip, folder, files, description) {
  const contents = path.join(folder, 'contents');
  await fs.mkdir(contents);
  await Promise.all(names.map(name => fs.writeFile(path.join(contents, name), files[name])));
  writePackage(contents, 'DXVK', '<requiredInstallFiles>' + names.map(name => file(name)).join('') +
    '</requiredInstallFiles>', { author: 'doitsujin', version: dxvk.version, description, category: 'Performance' },
  'fomod\\cover.png');
  await fs.copyFile(path.join(__dirname, 'artwork', 'dxvk-cover.png'), path.join(contents, 'fomod', 'cover.png'));
  const output = path.join(folder, zipName);
  await sevenZip.add(output, [...names, 'fomod'].map(name => path.join(contents, name)));
  return output;
}

module.exports = { wrappers, extract, readStage, validate, packageZip, zipName };
