const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const yauzl = require('yauzl');
const sax = require('sax');
const { categoryId } = require('./categories');

const cache = new Map();
const limit = 128 * 1024;

function parseXml(xml, partial) {
  const parser = sax.parser(true, { strictEntities: true });
  const stack = [];
  const fields = new Map();
  const groups = [];
  let text = '';
  let image;
  parser.ondoctype = () => { throw new Error('Unsupported FOMOD doctype'); };
  parser.onopentag = tag => {
    stack.push(tag.name.toLowerCase());
    if (stack.join('/') === 'config/moduleimage') image = tag.attributes.path;
    text = '';
  };
  parser.ontext = parser.oncdata = value => { text += value; };
  parser.onclosetag = () => {
    const value = text.trim();
    if (stack.join('/') === 'fomod/groups/element' && value) groups.push(value);
    if (stack.length === 2 && stack[0] === 'fomod' && value) fields.set(stack[1], value);
    stack.pop();
    text = '';
  };
  parser.write(xml);
  if (!partial) parser.close();
  if (image) return { image };
  if (partial) return;
  const name = fields.get('name');
  if (!name) return;
  const attributes = { name, customFileName: name, source: 'user-generated' };
  for (const key of ['author', 'description', 'version']) {
    if (fields.has(key)) attributes[key] = fields.get(key);
  }
  if (attributes.description) attributes.shortDescription = attributes.description;
  return { attributes, groups };
}

async function readEntry(archive, entry, max, headerOnly = false) {
  if (!entry || entry.isEncrypted()) return;
  if (!headerOnly && (entry.uncompressedSize > max || entry.compressedSize > max)) return;
  const stream = await archive.openReadStreamPromise(entry);
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    if (headerOnly && size + chunk.length >= max) {
      chunks.push(chunk.subarray(0, max - size));
      break;
    }
    size += chunk.length;
    if (size > max) return;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readXml(archive, entry, headerOnly = false) {
  const data = await readEntry(archive, entry, limit, headerOnly);
  if (!data) return;
  const encoding = data[0] === 0xff && data[1] === 0xfe ? 'utf16le' : 'utf8';
  return parseXml(data.toString(encoding), data.length < entry.uncompressedSize);
}

async function coverUrl(archive, entries, prefix, folder) {
  // The module image precedes the installer choices, which can span thousands of combinations.
  const config = await readXml(archive, entries.get(prefix + 'fomod/moduleconfig.xml'), true);
  const image = config?.image?.replaceAll('\\', '/').toLowerCase();
  if (!image || !/\.(png|jpe?g|webp)$/.test(image)) return;
  const data = await readEntry(archive, entries.get(prefix + image), 8 * 1024 * 1024);
  if (!data) return;
  return cacheCover(folder, data, path.extname(image));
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
      const match = /^((?:[^/]+\/)?)fomod\/(?:info|moduleconfig)\.xml$/.exec(name);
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
  if (!download?.game?.includes('justcause2') || download.modInfo?.nexus || meta?.source === 'nexus') return {};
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
    const category = info.groups.map(group => categoryId(state, group)).find(Boolean);
    const result = { ...info.attributes };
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
