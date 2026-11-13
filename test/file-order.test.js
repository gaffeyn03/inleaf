import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareNames, compareProjectEntries } from '../lib/file-order.js';
import { scanProject } from '../lib/project.js';

test('explorer keeps folders and their children together with natural numeric and Chinese ordering', () => {
  const entries = [
    { path: 'main.tex' }, { path: '章10', folder: true }, { path: 'fig10.png' },
    { path: '章2/图10.png' }, { path: '章2', folder: true }, { path: 'fig2.png' },
    { path: '章2/图2.png' }, { path: '章2/空文件夹', folder: true },
    { path: '章10/main.tex' }, { path: '阿.tex' }, { path: '波.tex' },
  ];
  assert.deepEqual(entries.sort(compareProjectEntries).map((e) => e.path), [
    '章2', '章2/空文件夹', '章2/图2.png', '章2/图10.png', '章10', '章10/main.tex',
    '阿.tex', '波.tex', 'fig2.png', 'fig10.png', 'main.tex',
  ]);
  assert.ok(compareNames('Fig2.png', 'fig10.png') < 0);
  assert.equal(compareNames('A.tex', 'a.tex'), -compareNames('a.tex', 'A.tex'));
});

test('filesystem scan uses the same natural subtree order as the explorer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inleaf-order-'));
  try {
    await mkdir(join(root, 'chapter10'));
    await mkdir(join(root, 'chapter2'));
    for (const path of ['main.tex', 'chapter10/fig1.tex', 'chapter2/fig10.tex', 'chapter2/fig2.tex'])
      await writeFile(join(root, path), '');
    const tree = await scanProject(root, 'main.tex');
    assert.deepEqual(tree.directories, ['chapter2', 'chapter10']);
    assert.deepEqual(tree.files.map((file) => file.path), [
      'chapter2/fig2.tex', 'chapter2/fig10.tex', 'chapter10/fig1.tex', 'main.tex',
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
