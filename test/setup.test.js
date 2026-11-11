import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { configuredTexBin, environmentFile } from '../lib/environment.js';
import {
  tinytexPlatform,
  selectTinytexAsset,
  assertDigest,
  inspectEnvironment,
} from '../lib/setup.js';

test('installer picks native assets and refuses unsupported or unverifiable releases', () => {
  assert.equal(tinytexPlatform('darwin', 'arm64'), 'darwin');
  assert.equal(tinytexPlatform('darwin', 'x64'), 'darwin');
  assert.equal(tinytexPlatform('win32', 'x64'), 'windows');
  assert.equal(tinytexPlatform('linux', 'x64', true), 'linuxmusl-x86_64');
  assert.equal(tinytexPlatform('linux', 'arm64'), 'linux-arm64');
  assert.throws(() => tinytexPlatform('linux', 'arm64', true));
  assert.throws(() => tinytexPlatform('win32', 'arm64'));
  const name = 'TinyTeX-1-darwin-v2026.11.tar.xz';
  const asset = {
    name,
    digest: 'sha256:' + 'a'.repeat(64),
    browser_download_url: `https://github.com/rstudio/tinytex-releases/releases/download/v2026.11/${name}`,
  };
  assert.equal(selectTinytexAsset({ tag_name: 'v2026.11', assets: [asset] }, 'darwin'), asset);
  assert.throws(() =>
    selectTinytexAsset({ tag_name: 'v2026.11', assets: [{ ...asset, digest: null }] }, 'darwin'),
  );
  assert.throws(() =>
    selectTinytexAsset(
      {
        tag_name: 'v2026.11',
        assets: [{ ...asset, browser_download_url: 'https://example.com/payload' }],
      },
      'darwin',
    ),
  );
  assert.doesNotThrow(() => assertDigest('a'.repeat(64), asset.digest));
  assert.throws(() => assertDigest('b'.repeat(64), asset.digest), /SHA-256/);
});

test('environment discovery uses only absolute configured paths and tolerates corrupt config', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inleaf-env-'));
  const env = { DSH_HOME: root };
  const file = environmentFile(env);
  await mkdir(join(root, 'inleaf'));
  try {
    assert.equal(await configuredTexBin(env), null);
    await writeFile(file, JSON.stringify({ texBin: '../fake' }));
    assert.equal(await configuredTexBin(env), null);
    await writeFile(file, JSON.stringify({ texBin: join(root, 'TinyTeX', 'bin', 'native') }));
    assert.equal(await configuredTexBin(env), join(root, 'TinyTeX', 'bin', 'native'));
    await writeFile(file, 'invalid');
    assert.equal(await configuredTexBin(env), null);
    const report = await inspectEnvironment({ xelatex: join(root, 'missing') });
    assert.equal(report.ready, false);
    assert.ok(report.missing.includes('xelatex'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('interrupted installer downloads resume at the saved offset and still require the exact digest', async () => {
  const { downloadTinytex } = await import('../lib/setup.js');
  const { createHash } = await import('node:crypto');
  const { readFile } = await import('node:fs/promises');
  const root = await mkdtemp(join(tmpdir(), 'inleaf-download-'));
  const archive = join(root, 'bundle');
  const bytes = Buffer.from('verified release bytes');
  const asset = {
    browser_download_url: 'https://example.invalid/asset',
    digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
  };
  let count = 0;
  const fetcher = async (url, options) => {
    count++;
    if (count === 1)
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.subarray(0, 4));
            setTimeout(() => controller.error(new Error('disconnected')), 30);
          },
        }),
      );
    assert.equal(options.headers.Range, 'bytes=4-');
    return new Response(bytes.subarray(4), {
      status: 206,
      headers: { 'content-range': `bytes 4-${bytes.length - 1}/${bytes.length}` },
    });
  };
  try {
    await downloadTinytex(asset, archive, () => {}, fetcher);
    assert.deepEqual(await readFile(archive), bytes);
    assert.equal(count, 2);
    await assert.rejects(
      downloadTinytex(
        { ...asset, digest: 'sha256:' + '0'.repeat(64) },
        join(root, 'bad'),
        () => {},
        async () => new Response(bytes),
      ),
      /SHA-256/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
