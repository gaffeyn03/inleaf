/**
 * Local project discovery, safe file access, backups, and the published
 * baseline used for three-way Overleaf imports.
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  access,
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { publishExclusions, treeExclusion } from './zip.js';
import { compareProjectEntries } from './file-order.js';

export const PROJECT_STATE_DIR = '.inleaf';
const MAX_TREE_FILES = 5000;
const MAX_TREE_DEPTH = 14;

const TEXT_EXTENSIONS = new Set([
  '.tex',
  '.ltx',
  '.bib',
  '.sty',
  '.cls',
  '.bst',
  '.bbx',
  '.cbx',
  '.cfg',
  '.def',
  '.md',
  '.txt',
  '.rst',
  '.csv',
  '.tsv',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.py',
  '.sh',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.css',
  '.html',
  '.xml',
  '.tikz',
  '.pgf',
  '.plots',
  '.gnuplot',
  '.dat',
  '.texinfo',
  '.latexmkrc',
  '.gitignore',
]);
const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.tif',
  '.tiff',
]);
const PDF_EXTENSIONS = new Set(['.pdf']);
const SPECIAL_TEXT_NAMES = new Set(['latexmkrc', 'Makefile', 'makefile', 'README', 'LICENSE']);

export function stateHome() {
  return process.env.DSH_HOME ?? join(homedir(), '.dsh');
}

export function studioStateDir() {
  return join(stateHome(), 'inleaf');
}

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function projectIdFor(realPath) {
  return createHash('sha1').update(realPath).digest('hex').slice(0, 12);
}

export function kindForPath(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (TEXT_EXTENSIONS.has(ext)) return 'text';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (PDF_EXTENSIONS.has(ext)) return 'pdf';
  if (SPECIAL_TEXT_NAMES.has(basename(filePath))) return 'text';
  return 'binary';
}

export function contentTypeForPath(filePath) {
  const ext = extname(filePath).toLowerCase();
  return (
    {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.bmp': 'image/bmp',
      '.tif': 'image/tiff',
      '.tiff': 'image/tiff',
      '.pdf': 'application/pdf',
    }[ext] ?? 'application/octet-stream'
  );
}

/** Reject absolute paths, traversal, and NUL before joining against a root. */
export function cleanRelativePath(raw) {
  if (typeof raw !== 'string') throw new Error('A file path is required');
  if (raw.includes('\u0000')) throw new Error('Invalid file path');
  const normalized = raw.replace(/\\/g, '/');
  if (normalized.startsWith('/') || isAbsolute(normalized) || /^[A-Za-z]:/.test(normalized)) {
    throw new Error('Absolute paths are not allowed');
  }
  const parts = normalized.split('/').filter((part) => part.length > 0 && part !== '.');
  if (parts.length === 0) throw new Error('A file path is required');
  if (parts.some((part) => part === '..')) throw new Error('Path traversal is not allowed');
  return parts.join('/');
}

export function resolveInside(root, relativePath) {
  const clean = cleanRelativePath(relativePath);
  const target = resolve(root, clean);
  const normalizedRoot = resolve(root);
  if (target !== normalizedRoot && !target.startsWith(normalizedRoot + sep)) {
    throw new Error('Path escapes the project');
  }
  return target;
}

/** Resolve a path and verify that symlinks do not lead outside the project. */
export async function resolveExistingInside(root, relativePath) {
  const target = resolveInside(root, relativePath);
  const realRoot = await realpath(root);
  const realTarget = await realpath(target);
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + sep)) {
    throw new Error('Path escapes the project through a symlink');
  }
  return realTarget;
}

/** Validate every existing path component before creating directories. */
export async function safeTarget(root, path) {
  const target = resolveInside(root, path);
  const parts = cleanRelativePath(path).split('/');
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new Error(`Symbolic links cannot be modified: ${path}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      break;
    }
  }
  return target;
}

export function assertEditablePath(path) {
  const clean = cleanRelativePath(path);
  if (
    publishExclusions(clean) !== undefined ||
    clean.split('/').some((part) => part.startsWith('.'))
  ) {
    throw new Error(`Protected or generated file: ${clean}`);
  }
  return clean;
}

export async function pathExists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function atomicWrite(target, data) {
  await mkdir(dirname(target), { recursive: true });
  const temporary = join(
    dirname(target),
    `.${basename(target)}.tmp-${randomBytes(4).toString('hex')}`,
  );
  await writeFile(temporary, data);
  await rename(temporary, target);
}

/** Small JSON store with serialized atomic writes. */
export class ProjectRegistry {
  constructor() {
    this.file = join(studioStateDir(), 'registry.json');
    this.data = undefined;
    this.queue = Promise.resolve();
  }

  async load() {
    if (this.data !== undefined) return this.data;
    try {
      const raw = await readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = {
        version: 1,
        lastProjectId: parsed.lastProjectId,
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      };
    } catch {
      this.data = { version: 1, projects: [] };
      await this.save();
    }
    return this.data;
  }

  async save() {
    const snapshot = JSON.stringify(this.data, null, 2);
    const saved = this.queue.catch(() => {}).then(() => atomicWrite(this.file, snapshot));
    this.queue = saved;
    await saved;
  }

  async list() {
    const data = await this.load();
    return [...data.projects].sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0));
  }

  async last() {
    const data = await this.load();
    return data.projects.find((project) => project.id === data.lastProjectId);
  }

  async get(id) {
    const data = await this.load();
    return data.projects.find((project) => project.id === id);
  }

  async markLast(id) {
    const data = await this.load();
    data.lastProjectId = id;
    await this.save();
  }

  async upsert(project) {
    const data = await this.load();
    const index = data.projects.findIndex((entry) => entry.id === project.id);
    if (index >= 0) data.projects[index] = { ...data.projects[index], ...project };
    else data.projects.push(project);
    data.lastProjectId = project.id;
    await this.save();
    return data.projects.find((entry) => entry.id === project.id);
  }

  async remove(id) {
    const data = await this.load();
    data.projects = data.projects.filter((project) => project.id !== id);
    if (data.lastProjectId === id) data.lastProjectId = undefined;
    await this.save();
  }
}

export function projectSettingsPath(root) {
  return join(root, PROJECT_STATE_DIR, 'project.json');
}

export async function readProjectSettings(root) {
  try {
    return JSON.parse(await readFile(projectSettingsPath(root), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    try {
      return JSON.parse(await readFile(join(root, '.latex-studio', 'project.json'), 'utf8'));
    } catch {
      return {};
    }
  }
}

export async function writeProjectSettings(root, settings) {
  const target = projectSettingsPath(root);
  await mkdir(dirname(target), { recursive: true });
  await atomicWrite(target, JSON.stringify({ version: 1, ...settings }, null, 2));
}

function isTextCandidate(name) {
  return kindForPath(name) === 'text';
}

/** Walk a project for the Studio tree. Symlinks are not followed. */
export async function scanProject(root, mainFile) {
  const files = [];
  const directories = [];
  let truncated = false;

  async function walk(directory, prefix, depth) {
    if (files.length >= MAX_TREE_FILES) {
      truncated = true;
      return;
    }
    if (depth > MAX_TREE_DEPTH) return;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => compareProjectEntries(
      { path: a.name, folder: a.isDirectory() },
      { path: b.name, folder: b.isDirectory() },
    ));
    for (const entry of entries) {
      if (files.length >= MAX_TREE_FILES) {
        truncated = true;
        return;
      }
      const rel = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
      if (treeExclusion(rel, mainFile)) continue;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        directories.push(rel);
        await walk(join(directory, entry.name), rel, depth + 1);
      } else if (entry.isFile()) {
        let info;
        try {
          info = await stat(join(directory, entry.name));
        } catch {
          continue;
        }
        files.push({
          path: rel,
          size: info.size,
          mtimeMs: info.mtimeMs,
          kind: kindForPath(rel),
        });
      }
    }
  }

  await walk(root, '', 0);
  files.sort(compareProjectEntries);
  return { files, directories, truncated };
}

export function detectMainFile(files, preferred) {
  const texFiles = files.filter((file) => file.kind === 'text' && /\.(tex|ltx)$/i.test(file.path));
  if (texFiles.length === 0) return undefined;
  if (preferred && texFiles.some((file) => file.path === preferred)) return preferred;
  const roots = texFiles.filter((file) => !file.path.includes('/'));
  const candidates = roots.length > 0 ? roots : texFiles;
  const preferredNames = [
    'main.tex',
    'paper.tex',
    'manuscript.tex',
    'thesis.tex',
    'article.tex',
    'document.tex',
  ];
  for (const name of preferredNames) {
    const hit = candidates.find((file) => file.path.toLowerCase() === name);
    if (hit) return hit.path;
  }
  return candidates[0].path;
}

/** Read a text file, reporting binary content instead of throwing. */
export async function readProjectFile(root, relativePath, maxBytes) {
  const real = await resolveExistingInside(root, relativePath);
  const info = await lstat(real);
  if (!info.isFile()) throw new Error('Not a file');
  const kind = kindForPath(relativePath);
  // Binary previews stream through the raw route; never load their bytes here.
  if (kind !== 'text') {
    return { text: '', binary: true, size: info.size, mtimeMs: info.mtimeMs, kind };
  }
  const limit = Number(maxBytes);
  if (Number.isFinite(limit) && limit > 0 && info.size > limit) {
    throw new Error(`File is larger than the ${Math.round(limit / 1024)} KB editor limit`);
  }
  const buffer = await readFile(real);
  const sample = buffer.subarray(0, 8192);
  const binary = sample.includes(0) || buffer.toString('utf8').includes('\uFFFD');
  if (binary) return { text: '', binary: true, size: info.size, mtimeMs: info.mtimeMs, kind };
  return {
    text: buffer.toString('utf8'),
    binary: false,
    size: info.size,
    mtimeMs: info.mtimeMs,
    kind,
  };
}

export async function readProjectBuffer(root, relativePath) {
  const real = await resolveExistingInside(root, relativePath);
  const info = await lstat(real);
  if (!info.isFile()) throw new Error('Not a file');
  return { buffer: await readFile(real), mtimeMs: info.mtimeMs, size: info.size };
}

/** Copy the previous version of a file into the project backup area. */
export async function backupFile(root, relativePath, stamp) {
  const source = resolveInside(root, relativePath);
  if (!(await pathExists(source))) return undefined;
  const target = join(root, PROJECT_STATE_DIR, 'backups', stamp, relativePath);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(source, target);
  return relative(join(root, PROJECT_STATE_DIR, 'backups', stamp), target);
}

export function backupStamp(label = 'edit') {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${stamp}-${label.replace(/[^a-z0-9-]+/gi, '-').slice(0, 24)}-${randomUUID().slice(0, 8)}`;
}

/** Atomically replace a text file, optionally preserving the previous copy. */
export async function writeProjectFile(root, relativePath, text, options = {}) {
  assertEditablePath(relativePath);
  const target = await safeTarget(root, relativePath);
  const parent = dirname(target);
  await mkdir(parent, { recursive: true });
  const realRoot = await realpath(root);
  const realParent = await realpath(parent);
  if (realParent !== realRoot && !realParent.startsWith(realRoot + sep)) {
    throw new Error('Path escapes the project through a symlink');
  }
  if (options.createOnly === true && (await pathExists(target))) {
    throw new Error('That file already exists');
  }
  let backup;
  if (options.backup === true && (await pathExists(target))) {
    backup = await backupFile(root, relativePath, backupStamp(options.label ?? 'edit'));
  }
  await atomicWrite(target, text);
  const info = await stat(target);
  return { mtimeMs: info.mtimeMs, size: info.size, backup };
}

/** Preserve every ordinary project file, including hidden files and build output. */
export async function backupProject(root, mainFile, label = 'import') {
  const stamp = backupStamp(label);
  const targetRoot = join(root, PROJECT_STATE_DIR, 'backups', stamp);
  const manifest = { createdAt: new Date().toISOString(), label, files: [] };
  async function walk(directory, prefix = '') {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === '.inleaf' || entry.name === '.latex-studio') continue;
      const path = prefix + entry.name;
      if (entry.isSymbolicLink()) {
        manifest.files.push({ path, symlink: true });
      } else if (entry.isDirectory()) {
        await walk(join(directory, entry.name), path + '/');
      } else if (entry.isFile()) {
        const destination = join(targetRoot, 'files', path);
        await mkdir(dirname(destination), { recursive: true });
        await copyFile(join(directory, entry.name), destination);
        manifest.files.push({ path });
      }
    }
  }
  await walk(root);
  await mkdir(targetRoot, { recursive: true });
  await writeFile(join(targetRoot, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return {
    path: relative(root, targetRoot),
    files: manifest.files.length,
    createdAt: manifest.createdAt,
  };
}

/** Save the current project as the Overleaf comparison baseline. */
export async function snapshotPublished(root, mainFile, entries) {
  const stamp = backupStamp('published');
  const targetRoot = join(root, PROJECT_STATE_DIR, 'baseline', stamp);
  const filesDir = join(targetRoot, 'files');
  const manifest = { id: stamp, createdAt: new Date().toISOString(), mainFile, files: [] };
  for (const entry of entries) {
    const relativePath = assertEditablePath(entry.path);
    const buffer = entry.data;
    const destination = join(filesDir, relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, buffer);
    manifest.files.push({ path: relativePath, size: buffer.length, sha256: sha256(buffer) });
  }
  await mkdir(targetRoot, { recursive: true });
  await writeFile(join(targetRoot, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const settings = await readProjectSettings(root);
  const previous = settings.baselineId;
  await writeProjectSettings(root, {
    ...settings,
    baselineId: stamp,
    publishedAt: manifest.createdAt,
  });
  if (typeof previous === 'string' && /^[a-zA-Z0-9-]+$/.test(previous) && previous !== stamp) {
    await rm(join(root, PROJECT_STATE_DIR, 'baseline', previous), { recursive: true, force: true });
  }
  return manifest;
}

/** Load the published baseline, including file bytes for three-way comparison. */
export async function loadPublishedBaseline(root) {
  const settings = await readProjectSettings(root);
  if (typeof settings.baselineId !== 'string') return undefined;
  if (!/^[a-zA-Z0-9-]+$/.test(settings.baselineId)) throw new Error('Invalid baseline id');
  const rootDir = join(root, PROJECT_STATE_DIR, 'baseline', settings.baselineId);
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(rootDir, 'manifest.json'), 'utf8'));
  } catch {
    return undefined;
  }
  const files = new Map();
  for (const entry of manifest.files ?? []) {
    try {
      const buffer = await readFile(
        await resolveExistingInside(join(rootDir, 'files'), entry.path),
      );
      files.set(entry.path, {
        buffer,
        text: buffer.toString('utf8'),
        sha256: entry.sha256 ?? sha256(buffer),
      });
    } catch {
      // A missing baseline file is treated as absent, not as an error.
    }
  }
  return { id: manifest.id, createdAt: manifest.createdAt, mainFile: manifest.mainFile, files };
}

/** Remove stale recovery folders, keeping the newest `keep`. */
export async function pruneBackups(root, keep = 12) {
  const directory = join(root, PROJECT_STATE_DIR, 'backups');
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  const folders = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse();
  for (const folder of folders.slice(keep)) {
    await rm(join(directory, folder), { recursive: true, force: true }).catch(() => {});
  }
}

/** List publishable files with their exclusion reasons. */
export async function collectPublishFiles(root, mainFile) {
  const { files } = await scanProject(root, mainFile);
  const included = [];
  const excluded = [];
  for (const file of files) {
    const reason = publishExclusions(file.path, mainFile);
    if (reason === undefined) included.push(file);
    else excluded.push({ path: file.path, reason });
  }
  return { included, excluded };
}

/** Delete a project file into the backup area rather than unlinking it outright. */
export async function trashProjectFile(root, relativePath) {
  assertEditablePath(relativePath);
  const source = await safeTarget(root, relativePath);
  const target = join(root, PROJECT_STATE_DIR, 'backups', backupStamp('deleted'), relativePath);
  await mkdir(dirname(target), { recursive: true });
  await rename(source, target);
  return relative(join(root, PROJECT_STATE_DIR, 'backups'), target);
}

/** Copy ordinary project entries without following symlinks or overwriting files. */
export async function copyProjectEntry(root, sourcePath, destinationPath) {
  const source = assertEditablePath(sourcePath);
  const destination = assertEditablePath(destinationPath);
  if (destination === source || destination.startsWith(source + '/'))
    throw new Error('不能复制到自身或其子目录');
  const from = await safeTarget(root, source);
  const to = await safeTarget(root, destination);
  if (await pathExists(to)) throw new Error('目标已存在');
  const entries = [];
  let bytes = 0;
  async function inspect(path, rel = '') {
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw new Error('不能复制包含符号链接的文件夹');
    if (entries.length >= 5000) throw new Error('复制文件数量过多');
    entries.push({ rel, folder: info.isDirectory(), path });
    if (info.isDirectory()) {
      for (const entry of await readdir(path)) {
        const next = rel ? rel + '/' + entry : entry;
        assertEditablePath(source + '/' + next);
        await inspect(join(path, entry), next);
      }
    } else if (info.isFile()) {
      bytes += info.size;
      if (bytes > 200 * 1024 * 1024) throw new Error('复制总量超过 200 MB');
    } else throw new Error('不支持此文件类型');
  }
  await inspect(from);
  const staging = join(root, PROJECT_STATE_DIR, 'copy-' + randomUUID());
  try {
    for (const entry of entries) {
      const target = entry.rel ? join(staging, entry.rel) : staging;
      if (entry.folder) await mkdir(target, { recursive: true });
      else {
        await mkdir(dirname(target), { recursive: true });
        await copyFile(entry.path, target);
      }
    }
    await mkdir(dirname(to), { recursive: true });
    if (await pathExists(to)) throw new Error('目标已存在');
    await rename(staging, to);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/** Remove an empty temporary path, used by import/export cleanup. */
export async function removeQuietly(target) {
  await rm(target, { recursive: true, force: true }).catch(() => {});
}

export { unlink };
