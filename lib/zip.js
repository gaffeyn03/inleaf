/**
 * Minimal, safe ZIP read/write for the Overleaf exchange.
 *
 * Overleaf downloads a conventional ZIP. The Studio needs no archive
 * dependency, so this module implements the small supported subset (stored and
 * deflated entries, UTF-8 names) and rejects anything that could escape the
 * project directory.
 */

import { deflateRawSync, inflateRawSync, crc32 as zlibCrc32 } from 'node:zlib';

const MAX_ENTRIES = 3000;
const MAX_TOTAL_BYTES = 80 * 1024 * 1024;
const MAX_ENTRY_BYTES = 24 * 1024 * 1024;
const UTF8_FLAG = 0x0800;

let crcTable;
function crc32(buffer) {
  if (typeof zlibCrc32 === 'function') return zlibCrc32(buffer) >>> 0;
  if (crcTable === undefined) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const time =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    Math.floor(date.getSeconds() / 2);
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/** Normalize an archive member path or throw. */
export function safeZipPath(raw) {
  if (typeof raw !== 'string' || raw.length === 0) throw new Error('empty archive path');
  if (raw.includes('\u0000')) throw new Error('NUL in archive path');
  const normalized = raw.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`absolute archive path: ${raw}`);
  }
  if (/[:\x00-\x1f]/.test(normalized)) throw new Error('Invalid archive name');
  const parts = normalized.split('/').filter((part) => part.length > 0 && part !== '.');
  if (parts.some((part) => part === '..'))
    throw new Error(`archive path escapes the project: ${raw}`);
  if (parts.length === 0) return '';
  return parts.join('/');
}

/** Create a ZIP archive from `{path, data}` entries. */
export function createZip(entries, now = new Date()) {
  if (entries.length > MAX_ENTRIES) throw new Error('Too many ZIP entries');
  const { time, day } = dosDateTime(now);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const name = safeZipPath(entry.path);
    if (name.length === 0) throw new Error('Empty ZIP member name');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const nameBuffer = Buffer.from(name, 'utf8');
    let method = 0;
    let payload = data;
    if (data.length > 64) {
      const compressed = deflateRawSync(data, { level: 9 });
      if (compressed.length < data.length) {
        method = 8;
        payload = compressed;
      }
    }
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuffer, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuffer);

    offset += local.length + nameBuffer.length + payload.length;
  }

  const centralBuffer = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuffer, end]);
}

/**
 * Read a ZIP archive into ordered `{path, data}` entries.
 * Directories, macOS resource forks, and unsafe paths are skipped or rejected.
 */
export function readZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new Error('Not a ZIP archive');
  let endOffset = -1;
  const floor = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= floor; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      endOffset = i;
      break;
    }
  }
  if (endOffset < 0) throw new Error('ZIP end-of-central-directory record not found');
  const count = buffer.readUInt16LE(endOffset + 10);
  const centralOffset = buffer.readUInt32LE(endOffset + 16);
  const centralSize = buffer.readUInt32LE(endOffset + 12);
  if (
    buffer.readUInt16LE(endOffset + 4) !== 0 ||
    buffer.readUInt16LE(endOffset + 6) !== 0 ||
    count !== buffer.readUInt16LE(endOffset + 8)
  )
    throw new Error('Split archives are unsupported');
  if (centralOffset + centralSize !== endOffset)
    throw new Error('Invalid central directory bounds or ZIP64 archive');
  if (count > MAX_ENTRIES) throw new Error(`ZIP contains too many entries (${count})`);
  if (centralOffset >= buffer.length) throw new Error('ZIP central directory is out of bounds');

  const entries = [];
  const seen = new Set();
  let total = 0;
  let cursor = centralOffset;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > buffer.length) throw new Error('Truncated ZIP central directory');
    if (buffer.readUInt32LE(cursor) !== 0x02014b50)
      throw new Error('Invalid ZIP central directory entry');
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const externalAttributes = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    if (nameStart + nameLength > buffer.length) throw new Error('Truncated ZIP entry name');
    const name = buffer.subarray(nameStart, nameStart + nameLength).toString('utf8');
    cursor = nameStart + nameLength + extraLength + commentLength;

    safeZipPath(name);
    if (name.endsWith('/')) continue;
    if (name.startsWith('__MACOSX/') || name.endsWith('.DS_Store')) continue;
    if ((flags & 0x0001) !== 0) throw new Error(`Encrypted ZIP entry is not supported: ${name}`);
    const fileType = (externalAttributes >>> 16) & 0o170000;
    if (fileType === 0o120000) throw new Error(`Symlink ZIP entry is not supported: ${name}`);
    const path = safeZipPath(name);
    if (path.length === 0) continue;
    if (seen.has(path.normalize('NFC').toLowerCase()))
      throw new Error(`Duplicate ZIP entry: ${path}`);
    seen.add(path.normalize('NFC').toLowerCase());
    if (uncompressedSize > MAX_ENTRY_BYTES) throw new Error(`ZIP entry is too large: ${path}`);
    total += uncompressedSize;
    if (total > MAX_TOTAL_BYTES) throw new Error('ZIP expands beyond the size limit');

    if (localOffset + 30 > buffer.length) throw new Error(`Truncated ZIP entry: ${path}`);
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50)
      throw new Error(`Invalid ZIP entry: ${path}`);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const localName = buffer
      .subarray(localOffset + 30, localOffset + 30 + localNameLength)
      .toString('utf8');
    if (localName !== name || buffer.readUInt16LE(localOffset + 8) !== method)
      throw new Error(`ZIP header mismatch: ${path}`);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > centralOffset) throw new Error(`Truncated ZIP payload: ${path}`);
    const payload = buffer.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) data = Buffer.from(payload);
    else if (method === 8) data = inflateRawSync(payload, { maxOutputLength: MAX_ENTRY_BYTES });
    else throw new Error(`Unsupported ZIP compression method ${method}: ${path}`);
    if (data.length !== uncompressedSize) throw new Error(`ZIP size mismatch: ${path}`);
    if (crc32(data) !== expectedCrc) throw new Error(`ZIP checksum mismatch: ${path}`);
    entries.push({ path, data });
  }
  return entries;
}

const IGNORED_SEGMENTS = new Set([
  '.git',
  '.hg',
  '.svn',
  '.inleaf',
  '.latex-studio',
  'build',
  'dist',
  'out',
  'node_modules',
  '__MACOSX',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  '.idea',
  '.vscode',
  '.DS_Store',
  'Thumbs.db',
]);
const IGNORED_SUFFIXES = [
  '.aux',
  '.log',
  '.out',
  '.toc',
  '.lof',
  '.lot',
  '.fls',
  '.fdb_latexmk',
  '.synctex.gz',
  '.synctex(busy)',
  '.blg',
  '.bcf',
  '.run.xml',
  '.nav',
  '.snm',
  '.vrb',
  '.bbl',
  '.brf',
  '.tmp',
  '.bak',
  '.swp',
  '.swo',
  '~',
];
const SENSITIVE_NAMES = [
  '.env',
  '.netrc',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  '.codex',
  '.claude',
  '.agents',
  '.mcp.json',
];

/** Publish exclusion: build products, VCS data, caches and secrets. */
export function publishExclusions(path, mainFile) {
  const parts = path.split('/');
  for (const part of parts) if (IGNORED_SEGMENTS.has(part)) return 'vcs-or-cache';
  const name = parts[parts.length - 1];
  if (
    parts.some((part) => SENSITIVE_NAMES.includes(part)) ||
    name.startsWith('.env.') ||
    /\.(pem|key|p12|pfx)$/i.test(name) ||
    /(?:credential|secret|token)s?.*\.(?:json|ya?ml|toml|ini)$/i.test(name)
  )
    return 'sensitive';
  if (name.startsWith('.')) return 'project-config';
  if (name.startsWith('.#') || name.startsWith('.~lock.')) return 'editor-lock';
  for (const suffix of IGNORED_SUFFIXES) if (name.endsWith(suffix)) return 'build-artifact';
  if (mainFile !== undefined) {
    const mainBase = mainFile
      .split('/')
      .at(-1)
      .replace(/\.[^./]+$/, '');
    if (name === `${mainBase}.pdf`) return 'compiled-pdf';
  }
  return undefined;
}

/** Tree visibility: hide VCS/cache and generated build products. */
export function treeExclusion(path, mainFile) {
  if (publishExclusions(path, mainFile) === 'sensitive') return true;
  const parts = path.split('/');
  for (const part of parts) {
    if (IGNORED_SEGMENTS.has(part) && part !== '.vscode') return true;
  }
  const name = parts[parts.length - 1];
  for (const suffix of IGNORED_SUFFIXES) {
    if (suffix === '.bbl' || suffix === '.tmp') continue;
    if (name.endsWith(suffix)) return true;
  }
  if (mainFile !== undefined) {
    const mainBase = mainFile.replace(/\.[^./]+$/, '');
    if (name === `${mainBase}.pdf`) return true;
  }
  return false;
}
