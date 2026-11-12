import { access } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

export async function findCodex() {
  const candidates = [process.env.INLEAF_CODEX_PATH, process.env.CODEX_CLI_PATH];
  if (process.platform === 'darwin')
    candidates.push(
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
    );
  for (const path of candidates) {
    if (!path || !isAbsolute(path)) continue;
    try {
      await access(path);
      return path;
    } catch {}
  }
  return process.platform === 'win32' ? 'codex.cmd' : 'codex';
}
