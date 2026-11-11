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
const digest = createHash('sha256')
  .update(await readFile(join(out, archive)))
  .digest('hex');
await writeFile(join(out, 'SHA256SUMS'), `${digest}  ${archive}\n`);
console.log(`release/${archive}`);
