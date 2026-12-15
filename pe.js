const LAA = 0x20;

function headers(data) {
  if (data.length < 64 || data.readUInt16LE(0) !== 0x5a4d) return;
  const pe = data.readUInt32LE(0x3c);
  const optional = pe + 24;
  if (pe < 64 || pe % 4 || optional > data.length ||
      data.readUInt32LE(pe) !== 0x4550 || data.readUInt16LE(pe + 4) !== 0x14c) return;
  const count = data.readUInt16LE(pe + 6);
  const size = data.readUInt16LE(pe + 20);
  const flags = data.readUInt16LE(pe + 22);
  const sections = optional + size;
  if (!count || count > 96 || size < 96 || sections + count * 40 > data.length ||
      !(flags & 2) || (flags & 0x2000) || data.readUInt16LE(optional) !== 0x10b ||
      !data.readUInt32LE(optional + 16) || data.readUInt16LE(optional + 68) !== 2) return;
  const headerSize = data.readUInt32LE(optional + 60);
  const directories = data.readUInt32LE(optional + 92);
  if (headerSize < sections + count * 40 || headerSize > data.length || 96 + directories * 8 > size) return;
  let identity = false;
  let code = false;
  for (let i = 0; i < count; i++) {
    const offset = sections + i * 40;
    const start = data.readUInt32LE(offset + 20);
    const length = data.readUInt32LE(offset + 16);
    if (!length) continue;
    if (start < headerSize || start + length > data.length) return;
    if (data.readUInt32LE(offset + 36) & 0x20000000) code = true;
    if (data.toString('ascii', offset, offset + 5) === '.rsrc') {
      const resources = data.subarray(start, start + length);
      identity = ['JustCause2.exe', 'Just Cause 2', 'Avalanche Studios']
        .every(value => resources.includes(value + '\0', 0, 'utf16le'));
    }
  }
  if (!code) return;
  if (directories > 4) {
    const certificate = data.readUInt32LE(optional + 128);
    const length = data.readUInt32LE(optional + 132);
    if (length && (certificate < headerSize || certificate + length > data.length)) return;
  }
  return { flags: pe + 22, checksum: optional + 64, enabled: Boolean(flags & LAA), identity };
}

// Fold the sum of little-endian words with the four checksum bytes cleared.
function enable(data) {
  const info = headers(data);
  if (!info || info.enabled) throw new Error('Expected an unpatched Win32 executable.');
  const result = Buffer.from(data);
  result.writeUInt16LE(data.readUInt16LE(info.flags) | LAA, info.flags);
  result.writeUInt32LE(0, info.checksum);
  let sum = 0;
  for (let i = 0; i < result.length; i += 2) {
    sum += result[i] | (result[i + 1] << 8);
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  result.writeUInt32LE(sum + result.length, info.checksum);
  return result;
}

module.exports = { headers, enable };
