import test from 'node:test';
import assert from 'node:assert/strict';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createDirectoryPicker } from '../lib/directory-picker.js';

test('native picker returns a real folder and concurrent clicks open only one dialog', async () => {
  const folder = await realpath(tmpdir());
  let count = 0,
    release;
  const picker = createDirectoryPicker({
    platform: 'darwin',
    run: async (command, args) => {
      count++;
      assert.equal(command, '/usr/bin/osascript');
      assert.ok(args[1].includes('choose folder'));
      await new Promise((resolve) => {
        release = resolve;
      });
      return { stdout: folder + '\n' };
    },
  });
  const first = picker(),
    second = picker();
  release();
  assert.equal(await first, folder);
  assert.equal(await second, folder);
  assert.equal(count, 1);
});
test('picker cancellation stays cancelled and only a missing Linux picker uses fallback', async () => {
  const cancelled = createDirectoryPicker({
    platform: 'darwin',
    run: async () => ({ stdout: '' }),
  });
  assert.equal(await cancelled(), null);
  let calls = 0;
  const linux = createDirectoryPicker({
    platform: 'linux',
    run: async () => {
      calls++;
      throw Object.assign(new Error('cancel'), { code: 1 });
    },
  });
  assert.equal(await linux(), null);
  assert.equal(calls, 1);
  const unavailable = createDirectoryPicker({
    platform: 'linux',
    run: async () => {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    },
  });
  await assert.rejects(unavailable(), /zenity/);
});
