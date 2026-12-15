const fs = require('fs').promises;
const path = require('path');
const { createHash, randomUUID } = require('crypto');

const stock = '66893ec7e0dcce8e480a2db59b347f0605ef22253cd0438c747aa3788a160cda';
const patched = 'c97a90372d62a2e099fff0ea9e852308cffc4f4b26bc62b252d9faefbebaf0e5';
const hash = data => createHash('sha256').update(data).digest('hex');
const backupName = 'JustCause2.exe.jc2-original';

async function status(root) {
  const digest = hash(await fs.readFile(path.join(root, 'JustCause2.exe')));
  if (digest === stock) return 'Stock';
  if (digest !== patched) return 'Unknown build';
  try {
    if (hash(await fs.readFile(path.join(root, backupName))) === stock) return 'Patched (restorable)';
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return 'Patched';
}

async function change(root, restore) {
  const exe = path.join(root, 'JustCause2.exe');
  const backup = path.join(root, backupName);
  const original = await fs.readFile(exe);
  const expected = restore ? patched : stock;
  if (hash(original) !== expected || (await fs.lstat(exe)).isSymbolicLink()) {
    throw new Error('Unexpected JustCause2.exe. Run Check Setup again.');
  }
  if (!restore) {
    try {
      await fs.writeFile(backup, original, { flag: 'wx' });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  const data = await fs.readFile(backup);
  if (hash(data) !== stock) throw new Error('Invalid original backup. No files replaced.');
  if (!restore) {
    // Steam 251893 COFF characteristics and PE checksum from the NTCore-patched build.
    data[0x13e] |= 0x20;
    data.writeUInt16LE(0x9c4a, 0x180);
  }
  const temp = exe + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temp, data, { flag: 'wx' });
  try {
    if (hash(await fs.readFile(temp)) !== (restore ? stock : patched) ||
        hash(await fs.readFile(exe)) !== expected) throw new Error('Executable verification failed.');
    await fs.rename(temp, exe);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

module.exports = { status, change, hash, backupName };
