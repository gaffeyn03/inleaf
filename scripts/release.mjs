import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const out = join(root, 'release');
await mkdir(out, { recursive: true });
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
// Release CI runs on Linux; npm pack honors the package's explicit files allowlist.
const packed = JSON.parse(
  execFileSync(npm, ['pack', '--ignore-scripts', '--pack-destination', out, '--json'], {
    cwd: root,
    encoding: 'utf8',
  }),
);
const archive = packed[0].filename;
const files = new Set(packed[0].files.map((file) => file.path));
if (files.has('chatgpt/mcp.json')) throw new Error('发布包不能包含本机 MCP/项目配置');
for (const required of [
  '.agents/plugins/marketplace.json',
  'chatgpt/web.mjs',
  'lib/codex-chat.js',
  'web/app.js',
])
  if (!files.has(required)) throw new Error('发布包缺少 ' + required);
const digest = createHash('sha256')
  .update(await readFile(join(out, archive)))
  .digest('hex');
await writeFile(join(out, 'SHA256SUMS'), `${digest}  ${archive}\n`);
console.log(`release/${archive}`);
