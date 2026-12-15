const fs = require('fs').promises;
const path = require('path');
const { createHash, randomUUID } = require('crypto');
const { headers, enable } = require('./pe');

const stock = '66893ec7e0dcce8e480a2db59b347f0605ef22253cd0438c747aa3788a160cda';
const patched = 'c97a90372d62a2e099fff0ea9e852308cffc4f4b26bc62b252d9faefbebaf0e5';
const gog = '69e0899113fe053cf2b6b4f0bb284e3d352fdf89aa9219fb8948e29794de7c4e';
const hash = data => createHash('sha256').update(data).digest('hex');
const backupName = 'JustCause2.exe.jc2-original';
const builds = new Map([
  [stock, 'Steam 1.0.0.2 (251893)'],
  [patched, 'Steam 1.0.0.2 (251893)'],
  [gog, 'GOG 1.0.0.2 (v1/v2)'],
]);

function backupPath(root, outputHash) {
  return path.join(root, outputHash === patched ? backupName : backupName + '-' + outputHash);
}

async function readExe(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > 128 * 1024 * 1024) throw new Error('Unexpected executable file.');
  return fs.readFile(file);
}

async function originalFor(root, digest) {
  const candidates = [backupPath(root, digest), path.join(root, 'JustCause2.exe.Backup')];
  for (const file of candidates) {
    try {
      const data = await readExe(file);
      const info = headers(data);
      if (!info || info.enabled || (!info.identity && !builds.has(hash(data)))) continue;
      if (hash(enable(data)) === digest) return data;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
}

async function inspect(root) {
  const data = await readExe(path.join(root, 'JustCause2.exe'));
  const digest = hash(data);
  const info = headers(data);
  const original = info?.enabled ? await originalFor(root, digest) : undefined;
  const build = builds.get(original ? hash(original) : digest);
  let patch = 'Unsupported executable';
  if (info && (build || info.identity)) {
    patch = info.enabled ? (original ? 'Patched (restorable)' : 'Already enabled') : 'Available';
  }
  return { digest, build, patch };
}

async function change(root, restore, expected) {
  const exe = path.join(root, 'JustCause2.exe');
  const original = await readExe(exe);
  const info = headers(original);
  if (!info || info.enabled !== restore || hash(original) !== expected ||
      (!info.identity && !builds.has(expected) && !restore)) {
    throw new Error('Unexpected JustCause2.exe. Run Check Setup again.');
  }
  let data;
  if (restore) {
    data = await originalFor(root, expected);
    if (!data) throw new Error('No matching original backup.');
  } else {
    data = enable(original);
    const digest = hash(data);
    if (expected === stock && digest !== patched) throw new Error('Steam patch verification failed.');
    const backup = backupPath(root, digest);
    try {
      await fs.writeFile(backup, original, { flag: 'wx' });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    if (hash(await readExe(backup)) !== expected) throw new Error('Invalid original backup. No files replaced.');
  }
  const temp = exe + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temp, data, { flag: 'wx' });
  try {
    if (!(await readExe(temp)).equals(data) || hash(await readExe(exe)) !== expected) {
      throw new Error('Executable verification failed.');
    }
    await fs.rename(temp, exe);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

module.exports = { inspect, change, hash, backupName };
