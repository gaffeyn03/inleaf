import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertEditablePath, backupProject, safeTarget, sha256 } from './project.js';

export async function currentBytes(root, path) {
  const target = await safeTarget(root, path);
  try {
    return await readFile(target);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
export function hash(bytes) {
  return bytes === null ? null : sha256(bytes);
}

async function replace(root, path, bytes) {
  const target = await safeTarget(root, path);
  if (bytes === null) return rm(target, { force: true });
  await mkdir(dirname(target), { recursive: true });
  const temporary = target + '.tmp-' + randomUUID();
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** Write-ahead journal permits rollback after an interrupted multi-file apply. */
export async function recoverTransactions(root) {
  const directory = join(root, '.inleaf', 'transactions');
  let folders;
  try {
    folders = await readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const folder of folders) {
    const journal = join(directory, folder, 'journal.json');
    let data;
    try {
      data = JSON.parse(await readFile(journal, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (data.status !== 'pending') continue;
    // Refuse to erase an external edit made after interruption.
    for (const item of data.items) {
      const actual = hash(await currentBytes(root, item.path));
      if (actual !== item.beforeHash && actual !== item.afterHash) {
        throw new Error(`恢复事务需要人工处理外部修改 ${item.path}。备份位于 ${data.backup.path}`);
      }
    }
    for (const item of data.items) {
      const bytes = item.existed ? await readFile(join(directory, folder, item.copy)) : null;
      await replace(root, item.path, bytes);
    }
    data.status = 'rolled-back';
    await writeFile(journal, JSON.stringify(data, null, 2));
  }
}

export async function applyTransaction(root, mainFile, changes, label) {
  if (changes.length === 0) return { applied: [], backup: null };
  const items = [];
  for (const change of changes) {
    assertEditablePath(change.path);
    const before = await currentBytes(root, change.path);
    if (hash(before) !== change.expectedHash)
      throw new Error(`文件已变化，请重新比较 ${change.path}`);
    items.push({ ...change, before });
  }
  const backup = await backupProject(root, mainFile, label);
  const directory = join(root, '.inleaf', 'transactions', randomUUID());
  await mkdir(directory, { recursive: true });
  const data = { status: 'pending', backup, items: [] };
  for (const [index, item] of items.entries()) {
    const copy = `${index}.before`;
    if (item.before !== null) await writeFile(join(directory, copy), item.before);
    data.items.push({
      path: item.path,
      copy,
      existed: item.before !== null,
      beforeHash: hash(item.before),
      afterHash: hash(item.bytes),
    });
  }
  const journal = join(directory, 'journal.json');
  await writeFile(journal, JSON.stringify(data, null, 2));
  try {
    for (const item of items) {
      if (hash(await currentBytes(root, item.path)) !== item.expectedHash)
        throw new Error(`文件已变化 ${item.path}`);
      await replace(root, item.path, item.bytes);
    }
    data.status = 'committed';
    await writeFile(journal, JSON.stringify(data, null, 2));
  } catch (error) {
    await recoverTransactions(root);
    throw error;
  }
  return { applied: items.map((item) => item.path), backup };
}

export function projectMutex() {
  const queues = new Map();
  return async (id, operation) => {
    const pending = queues.get(id) ?? Promise.resolve();
    const current = pending.catch(() => {}).then(operation);
    queues.set(id, current);
    try {
      return await current;
    } finally {
      if (queues.get(id) === current) queues.delete(id);
    }
  };
}
