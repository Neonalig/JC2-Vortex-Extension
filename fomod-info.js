const fs = require('node:fs/promises');
const path = require('node:path');
const { createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { createHash, randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const yauzl = require('yauzl');
const sax = require('sax');
const { categoryId } = require('./categories');
const { zipName: dxvkZip } = require('./dxvk');

const cache = new Map();

async function readXml(archive, entry, headerOnly = false) {
  if (!entry || entry.isEncrypted()) return;
  const parser = sax.parser(true, { strictEntities: true });
  const stack = [];
  const fields = new Map();
  const groups = [];
  const requirements = new Map();
  let text = '';
  let image;
  parser.ondoctype = () => { throw new Error('Unsupported FOMOD doctype'); };
  parser.onopentag = tag => {
    stack.push(tag.name.toLowerCase());
    if (stack.join('/') === 'fomod/requires') {
      const name = tag.attributes.name?.trim();
      const range = tag.attributes.versionMatch?.trim() || '*';
      if (name && name.length <= 160 && range.length <= 128) requirements.set(name, range);
    }
    if (stack.join('/') === 'config/moduleimage') image = tag.attributes.path;
    text = '';
  };
  parser.ontext = parser.oncdata = value => { if (!headerOnly && stack.length <= 3) text += value; };
  parser.onclosetag = () => {
    const value = text.trim();
    if (stack.join('/') === 'fomod/groups/element' && value) groups.push(value);
    if (stack.length === 2 && stack[0] === 'fomod' && value) fields.set(stack[1], value);
    stack.pop();
    text = '';
  };
  const stream = await archive.openReadStreamPromise(entry);
  let decoder;
  for await (const chunk of stream) {
    decoder ??= new TextDecoder(chunk[0] === 0xff ? 'utf-16le' : chunk[0] === 0xfe ? 'utf-16be' : 'utf-8');
    parser.write(decoder.decode(chunk, { stream: true }));
    if (headerOnly && image) return { image };
  }
  parser.write(decoder?.decode() ?? '').close();
  if (headerOnly) return;
  const name = fields.get('name');
  if (!name) return;
  const attributes = { name, customFileName: name, logicalFileName: name, source: 'user-generated' };
  if (requirements.size) attributes.jc2Requirements = [...requirements].map(([logicalFileName, versionMatch]) =>
    ({ logicalFileName, versionMatch }));
  for (const key of ['author', 'description', 'version']) {
    if (fields.has(key)) attributes[key] = fields.get(key);
  }
  if (attributes.description) attributes.shortDescription = attributes.description;
  return { attributes, groups };
}

async function coverUrl(archive, entries, prefix, folder) {
  // The module image precedes the installer choices, which can span thousands of combinations.
  const config = await readXml(archive, entries.get(prefix + 'fomod/moduleconfig.xml'), true);
  const image = config?.image?.replaceAll('\\', '/').toLowerCase();
  if (!image || !/\.(png|jpe?g|webp)$/.test(image)) return;
  const entry = entries.get(prefix + image);
  if (!entry || entry.isEncrypted()) return;
  await fs.mkdir(folder, { recursive: true });
  const temp = path.join(folder, randomUUID() + '.tmp');
  try {
    const hash = createHash('sha256');
    const stream = await archive.openReadStreamPromise(entry);
    await pipeline(stream, async function* (chunks) {
      for await (const chunk of chunks) {
        hash.update(chunk);
        yield chunk;
      }
    }, createWriteStream(temp, { flags: 'wx' }));
    const target = path.join(folder, hash.digest('hex') + path.extname(image));
    await fs.rename(temp, target).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    return pathToFileURL(target).href;
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function cacheCover(folder, data, extension) {
  const name = createHash('sha256').update(data).digest('hex') + extension;
  await fs.mkdir(folder, { recursive: true });
  const target = path.join(folder, name);
  await fs.writeFile(target, data, { flag: 'wx' }).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });
  return pathToFileURL(target).href;
}

async function readInfo(file, folder) {
  const archive = await yauzl.openPromise(file, { autoClose: false });
  try {
    const entries = new Map();
    let prefix;
    for await (const entry of archive.eachEntry()) {
      const name = entry.fileName.toLowerCase();
      const match = /^((?:[^/]+\/)*)fomod\/(?:info|moduleconfig)\.xml$/.exec(name);
      if (match) {
        if (prefix !== undefined && prefix !== match[1]) return;
        prefix = match[1];
      }
      if (/\.(xml|png|jpe?g|webp)$/.test(name)) entries.set(name, entry);
    }
    if (prefix === undefined) return;
    const info = await readXml(archive, entries.get(prefix + 'fomod/info.xml')) ?? { attributes: {}, groups: [] };
    if (folder)
      info.cover = await coverUrl(archive, entries, prefix, folder).catch(() => undefined);
    return info;
  } finally {
    archive.close();
  }
}

async function fomodAttributes({ download, meta }, state, downloadPathForGame, folder) {
  if (!download?.game?.includes('justcause2')) return {};
  const name = download.localPath;
  if (typeof name !== 'string' || !/^[^\\/:]+\.zip$/i.test(name)) return {};
  try {
    const file = path.join(downloadPathForGame(state, 'justcause2'), name);
    const { size, mtimeMs } = await fs.stat(file);
    const cached = cache.get(file);
    if (!cached || cached.size !== size || cached.mtimeMs !== mtimeMs) {
      if (cache.size >= 256) cache.delete(cache.keys().next().value);
      cache.set(file, { size, mtimeMs, info: readInfo(file, folder).catch(() => undefined) });
    }
    const info = await cache.get(file).info;
    if (!info?.attributes) return {};
    if (download.modInfo?.nexus || meta?.source === 'nexus') {
      const { jc2Requirements } = info.attributes;
      return jc2Requirements ? { jc2Requirements } : {};
    }
    const category = info.groups.map(group => categoryId(state, group)).find(Boolean);
    const result = { ...info.attributes };
    if (name.toLowerCase().startsWith(dxvkZip.slice(0, -4).toLowerCase()) && result.name === 'DXVK' &&
        result.author === 'doitsujin')
      result.jc2Setup = 'dxvk';
    if (category) result.category = category;
    if (info.cover && !meta?.pictureUrl && !download.modInfo?.pictureUrl && !download.modInfo?.meta?.pictureUrl)
      result.pictureUrl = info.cover;
    return result;
  } catch {
    // Downloads can be moved or removed while Vortex refreshes the list.
    return {};
  }
}

// Vortex's beta table only derives row thumbnails for Nexus URLs.
function localThumbnails(api, folder, active) {
  if (typeof document === 'undefined' || !document.head || !api.onStateChange) return;
  const prefix = pathToFileURL(folder + path.sep).href;
  const style = document.createElement('style');
  document.head.appendChild(style);
  function refresh() {
    const rules = [];
    const mods = active() ? api.getState().persistent.mods?.justcause2 : undefined;
    for (const [key, mod] of Object.entries(mods ?? {})) {
      const url = mod.attributes?.pictureUrl;
      if (typeof url !== 'string' || !url.startsWith(prefix) ||
          !/^[0-9a-f]{64}\.(png|jpe?g|webp)$/.test(url.slice(prefix.length))) continue;
      const row = '[data-testid="table-row-' + CSS.escape(key) + '"] .nxm-image-mod';
      rules.push(row + ':has(.nxm-image-fallback){background:center/cover url("' + url + '")}',
        row + ' .nxm-image-fallback{visibility:hidden}');
    }
    const css = rules.join('\n');
    if (css !== style.textContent) style.textContent = css;
  }
  api.onStateChange(['persistent', 'mods', 'justcause2'], refresh);
  api.onStateChange(['settings', 'profiles', 'activeProfileId'], refresh);
  refresh();
}

module.exports = { fomodAttributes, localThumbnails, cacheCover };
