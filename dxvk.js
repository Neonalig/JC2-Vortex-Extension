const fs = require('fs').promises;
const path = require('path');
const { promisify } = require('util');
const gunzip = promisify(require('zlib').gunzip);
const { hash } = require('./patch');
const { dxvk } = require('./packages.json');

const names = Object.keys(dxvk.files);
const conflicts = [...names, 'd3d10.dll', 'd3d10_1.dll'];

async function wrappers(root) {
  return (await fs.readdir(root)).filter(file => conflicts.includes(file.toLowerCase()));
}

// Read only the three regular files in the pinned release. Archive paths never reach the filesystem.
async function extract(archive) {
  const tar = await gunzip(archive, { maxOutputLength: 64 * 1024 * 1024 });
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

async function validate(stage, root) {
  for (const file of names) {
    if (hash(await fs.readFile(path.join(stage, file))) !== dxvk.files[file])
      throw new Error('DXVK changed. Remove the mod and run Check Setup again.');
  }
  for (const file of await wrappers(root)) {
    const expected = dxvk.files[file.toLowerCase()];
    if (!expected || hash(await fs.readFile(path.join(root, file))) !== expected)
      throw new Error('Another graphics wrapper is present: ' + file);
  }
}

module.exports = { wrappers, extract, validate };
