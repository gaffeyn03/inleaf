import trash from 'trash';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
async function systemRecycle(paths, options) {
  if (process.platform === 'darwin') {
    // Use the native helper directly: never fall back to a project-local .Trash folder.
    const binary = fileURLToPath(new URL('./lib/macos-trash', import.meta.resolve('trash')));
    await run(binary, paths, { timeout: 30000 });
  } else await trash(paths, options);
}
import { lstat } from 'node:fs/promises';
import { assertEditablePath, safeTarget, pathExists } from './project.js';

export async function moveToSystemTrash(root, path, recycle = systemRecycle) {
  const target = await safeTarget(root, assertEditablePath(path));
  await lstat(target);
  // No glob expansion: literal filenames such as [draft].tex must remain literal.
  await recycle([target], { glob: false });
  if (await pathExists(target)) throw new Error('系统未能将文件移到废纸篓/回收站');
}
