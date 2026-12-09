import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  symlink,
  rm,
  realpath,
  rename,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { apply } from '../index.js';
import { moveToSystemTrash } from '../lib/system-trash.js';
import { diffLines, applyHunks } from '../lib/diff.js';
import { createZip, readZip, publishExclusions } from '../lib/zip.js';
import { mergeText } from '../lib/merge.js';
import {
  safeTarget,
  sha256,
  snapshotPublished,
  loadPublishedBaseline,
  assertEditablePath,
  readProjectFile,
} from '../lib/project.js';
import { applyTransaction, currentBytes, hash, recoverTransactions } from '../lib/transaction.js';
import { collectContext, materializeEdits, proposeWithModel, ProposalStore } from '../lib/ai.js';
import { compileProject, detectToolchain } from '../lib/compile.js';
import { parseBib } from '../lib/writing.js';
import { createAgentChat } from '../lib/agent-chat.js';

const temporary = await mkdtemp(join(tmpdir(), 'inleaf-test-'));
process.env.DSH_HOME = join(temporary, 'state');
const root = join(temporary, 'paper');
await mkdir(root);
const routes = new Map();
const cleanups = [];
let tool;
let generatedModel;
const context = {
  llm: {
    listProviders: () => [{ id: 'test', name: 'Test provider' }],
    listModels: async () => [{ provider: 'test', id: 'paper', name: 'Paper model' }],
    resolveModelInfo: async (provider, model) => {
      if (provider !== 'test' || model !== 'paper') throw new Error('Unknown model');
      return {
        provider,
        id: model,
        name: 'Paper model',
        reasoning: { efforts: [{ id: 'high', name: 'High' }] },
      };
    },
    async *stream(options) {
      generatedModel = options;
      yield { type: 'text-delta', text: JSON.stringify({ message: '模型选择已生效', edits: [] }) };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  },
  connection: { requestRejection: () => undefined },
  webServer: {
    register(route) {
      routes.set(route.path, route);
      return () => {};
    },
  },
  tools: {
    register(value) {
      tool = value;
      return () => {};
    },
  },
  inject(names, callback) {
    if (names.every((name) => this[name])) callback(this);
  },
  effect(callback) {
    const cleanup = callback();
    if (typeof cleanup === 'function') cleanups.push(cleanup);
  },
};
const services = new Set([
  'connection',
  'webServer',
  'tools',
  'llm',
  'agents',
  'agentDefaultModel',
]);
function scoped(allowed = new Set()) {
  return new Proxy(context, {
    get(target, key) {
      if (key === 'inject')
        return (names, callback) => {
          if (names.every((name) => target[name]))
            callback(scoped(new Set([...allowed, ...names])));
        };
      if (services.has(key) && !allowed.has(key))
        throw new Error(`cannot get property ${key} without inject`);
      return target[key];
    },
  });
}
const recycled = [];
apply(
  scoped(),
  {},
  {
    trash: async ([path], options) => {
      assert.equal(options.glob, false);
      const target = join(temporary, 'system-trash-' + recycled.length);
      await rename(path, target);
      recycled.push(target);
    },
  },
);
async function api(action, params = {}, origin) {
  const request = Readable.from([Buffer.from(JSON.stringify({ action, params }))]);
  request.headers = { host: 'localhost', ...(origin ? { origin } : {}) };
  request.method = 'POST';
  let status, body;
  const response = {
    writeHead(value) {
      status = value;
    },
    end(value) {
      body = JSON.parse(value.toString());
    },
  };
  await routes.get('/plugins/dsh-inleaf/api').handler(request, response);
  return { status, ...body };
}
async function action(name, params) {
  const response = await api(name, params);
  assert.equal(response.ok, true, response.error?.message);
  return response.data;
}
let id;

test('diff round trips, independent hunks, CRLF and unicode', () => {
  const base = 'alpha\n' + 'same\n'.repeat(10) + 'omega\n';
  const target = 'ALPHA\n' + 'same\n'.repeat(10) + 'OMEGA\n';
  const model = diffLines(base, target);
  assert.equal(model.hunks.length, 2);
  assert.equal(applyHunks(base, target, [0]), 'ALPHA\n' + 'same\n'.repeat(10) + 'omega\n');
  for (const [before, after] of [
    ['', '中\n文'],
    ['a\r\nb\r\n', 'c\r\nb\r\n'],
    [base, target],
    ['abc', ''],
    ['', ''],
  ]) {
    assert.equal(
      applyHunks(
        before,
        after,
        diffLines(before, after).hunks.map((hunk) => hunk.index),
      ),
      after,
    );
  }
});
test('ZIP roundtrip, traversal, duplicate case and checksum checks', () => {
  const entries = [
    { path: '中文/main.tex', data: Buffer.from('a'.repeat(1000)) },
    { path: 'figure.pdf', data: Buffer.from([0, 1, 2, 3]) },
  ];
  assert.deepEqual(readZip(createZip(entries)), entries);
  assert.throws(() => createZip([{ path: '../../outside', data: Buffer.from('x') }]));
  assert.throws(() =>
    readZip(
      createZip([
        { path: 'A.tex', data: '' },
        { path: 'a.tex', data: '' },
      ]),
    ),
  );
  const corrupted = createZip([{ path: 'main.tex', data: 'abc' }]);
  corrupted[38] ^= 1;
  assert.throws(() => readZip(corrupted));
  assert.equal(publishExclusions('.env.local'), 'sensitive');
  assert.equal(publishExclusions('private.key'), 'sensitive');
  assert.equal(publishExclusions('build/source.tex'), 'vcs-or-cache');
});
test('BibTeX metadata preserves nested title braces and numeric years', () => {
  assert.deepEqual(parseBib('@article{x, title={A {LaTeX} paper}, year=2026}')[0], {
    type: 'article',
    key: 'x',
    title: 'A LaTeX paper',
    year: '2026',
  });
});
test('three-way merge combines disjoint edits and detects overlaps', () => {
  assert.equal(mergeText('a\nb\nc\nd\ne', 'A\nb\nc\nd\ne', 'a\nb\nc\nd\nE'), 'A\nb\nc\nd\nE');
  assert.equal(mergeText('a\nb', 'A\nb', 'B\nb'), null);
  assert.equal(mergeText('a', 'A', 'A'), 'A');
});
test('safe paths reject symlinks before directory creation', async () => {
  const outside = join(temporary, 'outside');
  await mkdir(outside);
  await symlink(outside, join(root, 'escape'));
  await assert.rejects(() => safeTarget(root, 'escape/new/path.tex'));
  for (const path of ['../x', '.inleaf/project.json', '.git/config', '.env', 'secret.key'])
    assert.throws(() => assertEditablePath(path));
});
test('transactions reject stale files, preserve complete backup and recover interrupted writes', async () => {
  await writeFile(join(root, 'main.tex'), 'base');
  await writeFile(join(root, 'hidden.bin'), Buffer.from([0, 5, 6]));
  const result = await applyTransaction(
    root,
    'main.tex',
    [{ path: 'main.tex', expectedHash: sha256(Buffer.from('base')), bytes: Buffer.from('next') }],
    'test',
  );
  assert.equal(await readFile(join(root, result.backup.path, 'files/main.tex'), 'utf8'), 'base');
  assert.deepEqual(
    await readFile(join(root, result.backup.path, 'files/hidden.bin')),
    Buffer.from([0, 5, 6]),
  );
  await assert.rejects(() =>
    applyTransaction(
      root,
      'main.tex',
      [{ path: 'main.tex', expectedHash: sha256(Buffer.from('base')), bytes: Buffer.from('bad') }],
      'stale',
    ),
  );
  assert.equal(await readFile(join(root, 'main.tex'), 'utf8'), 'next');
  const journal = join(root, '.inleaf/transactions/interrupted');
  await mkdir(journal, { recursive: true });
  await writeFile(join(journal, '0.before'), 'next');
  await writeFile(join(root, 'main.tex'), 'partial');
  await writeFile(
    join(journal, 'journal.json'),
    JSON.stringify({
      status: 'pending',
      backup: result.backup,
      items: [
        {
          path: 'main.tex',
          existed: true,
          copy: '0.before',
          beforeHash: hash(Buffer.from('next')),
          afterHash: hash(Buffer.from('partial')),
        },
      ],
    }),
  );
  await recoverTransactions(root);
  assert.equal(await readFile(join(root, 'main.tex'), 'utf8'), 'next');
});
test('model context respects file scope and generation-time changes', async () => {
  await writeFile(join(root, 'other.tex'), 'other');
  const files = await collectContext(root, {
    scope: 'file',
    activePath: 'other.tex',
    mainFile: 'main.tex',
    maxChars: 10000,
  });
  assert.deepEqual(
    files.map((file) => file.path),
    ['other.tex'],
  );
  const result = await materializeEdits(root, [{ path: 'new.tex', content: 'new' }]);
  assert.equal(result.files[0].baseHash, null);
  const llm = {
    async *stream() {
      await writeFile(join(root, 'other.tex'), 'external');
      yield {
        type: 'text-delta',
        text: JSON.stringify({
          message: 'proposal',
          edits: [{ path: 'other.tex', content: 'rewritten' }],
        }),
      };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  const proposal = await proposeWithModel({
    llm,
    model: { provider: 'test', model: 'test' },
    project: { id: 'test', path: root, mainFile: 'main.tex' },
    scope: 'file',
    activePath: 'other.tex',
    instruction: 'edit',
    maxChars: 10000,
    store: new ProposalStore(),
  });
  assert.equal(proposal.files.length, 0);
  assert.equal(proposal.rejected.length, 1);
});
test('Host routes open projects and reject foreign origins', async () => {
  id = (await action('open', { path: root })).project.id;
  assert.equal((await api('bootstrap', {}, 'https://foreign.test')).status, 403);
  assert.equal((await action('file', { id, path: 'main.tex' })).text, 'next');
  assert.equal(
    (await action('save', { id, path: 'main.tex', baseMtime: 1, text: 'unsafe' })).conflict,
    true,
  );
});
test('renaming preserves file contents, updates the main file and rejects overwrites', async () => {
  const previousMain = (await action('refresh', { id })).project.mainFile;
  await action('settings', { id, mainFile: 'main.tex' });
  const before = await action('file', { id, path: 'main.tex' });
  await action('renameFile', { id, from: 'main.tex', to: 'sections/renamed.tex' });
  assert.equal((await action('file', { id, path: 'sections/renamed.tex' })).text, before.text);
  assert.equal((await action('refresh', { id })).project.mainFile, 'sections/renamed.tex');
  await assert.rejects(action('renameFile', { id, from: 'sections/renamed.tex', to: 'other.tex' }));
  assert.equal((await action('file', { id, path: 'sections/renamed.tex' })).text, before.text);
  await action('renameFile', { id, from: 'sections/renamed.tex', to: 'main.tex' });
  assert.equal((await action('refresh', { id })).project.mainFile, 'main.tex');
  await action('settings', { id, mainFile: previousMain });
});
test('empty folders persist and folder renames preserve nested main files and media URLs', async () => {
  const folderRoot = join(temporary, 'folder-project');
  await mkdir(folderRoot);
  const project = (await action('open', { path: folderRoot })).project;
  const id = project.id;
  await action('createFolder', { id, path: 'chapters/empty' });
  assert.ok((await action('refresh', { id })).tree.directories.includes('chapters/empty'));
  await assert.rejects(action('createFolder', { id, path: '../outside' }));
  await assert.rejects(action('createFolder', { id, path: 'chapters/empty' }));
  await action('createFile', { id, path: 'chapters/main.tex', text: 'paper' });
  await action('settings', { id, mainFile: 'chapters/main.tex' });
  await action('renameFile', { id, from: 'chapters', to: 'sections' });
  assert.equal((await action('refresh', { id })).project.mainFile, 'sections/main.tex');
  assert.ok((await action('refresh', { id })).tree.directories.includes('sections/empty'));
  await assert.rejects(action('renameFile', { id, from: 'sections', to: 'sections/nested' }));
  await writeFile(join(folderRoot, 'figure.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  await writeFile(join(folderRoot, 'reference.pdf'), '%PDF-1.4');
  for (const [path, kind] of [
    ['figure.png', 'image'],
    ['reference.pdf', 'pdf'],
  ]) {
    const file = await action('file', { id, path });
    assert.equal(file.kind, kind);
    assert.equal(file.binary, true);
    assert.ok(file.url.startsWith('/plugins/dsh-inleaf/raw?'));
  }
});
test('explorer preserves copies and sends folder deletions to the system trash adapter', async () => {
  const folderRoot = join(temporary, 'file-operations');
  await mkdir(folderRoot);
  const { id } = (await action('open', { path: folderRoot })).project;
  await action('createFolder', { id, path: 'figures/empty' });
  const bytes = Buffer.from([0, 255, 1, 2, 0, 128]);
  await writeFile(join(folderRoot, 'figures', 'plot.png'), bytes);
  await action('createFile', { id, path: 'figures/main.tex', text: 'source' });
  await action('settings', { id, mainFile: 'figures/main.tex' });
  const copy = await action('copyFile', { id, from: 'figures', parent: '' });
  assert.equal(copy.to, 'figures 副本');
  assert.deepEqual(await readFile(join(folderRoot, copy.to, 'plot.png')), bytes);
  assert.ok((await action('refresh', { id })).tree.directories.includes(copy.to + '/empty'));
  const again = await action('copyFile', { id, from: 'figures', parent: '' });
  assert.equal(again.to, 'figures 副本 2');
  await assert.rejects(action('copyFile', { id, from: 'figures', parent: 'figures/empty' }));
  await assert.rejects(action('copyFile', { id, from: 'figures', parent: '../outside' }));
  await action('renameFile', { id, from: 'figures', to: 'moved' });
  assert.equal((await action('refresh', { id })).project.mainFile, 'moved/main.tex');
  await assert.rejects(
    moveToSystemTrash(folderRoot, 'moved/plot.png', async () => {
      throw new Error('trash unavailable');
    }),
  );
  assert.deepEqual(await readFile(join(folderRoot, 'moved', 'plot.png')), bytes);
  const removed = await action('deleteFile', { id, path: 'moved' });
  assert.equal(removed.systemTrash, true);
  assert.ok(!(await action('refresh', { id })).tree.directories.includes('moved'));
  assert.deepEqual(await readFile(join(recycled.at(-1), 'plot.png')), bytes);
  assert.equal((await action('file', { id, path: 'figures 副本/main.tex' })).text, 'source');
});
test('complete file lifecycle: import, rename, copy, move, collision, delete and external restore', async () => {
  const projectRoot = join(temporary, 'full-file-lifecycle');
  await mkdir(projectRoot);
  const { id } = (await action('open', { path: projectRoot })).project;
  await action('createFolder', { id, path: 'chapters/experiment/empty' });
  await action('createFile', { id, path: 'chapters/experiment/method.tex', text: 'original' });
  const file = await action('file', { id, path: 'chapters/experiment/method.tex' });
  await action('save', { id, path: file.path, baseMtime: file.mtimeMs, text: 'saved content' });
  await action('renameFile', { id, from: file.path, to: 'chapters/experiment/results.tex' });
  await action('renameFile', { id, from: 'chapters/experiment', to: 'chapters/revised' });
  const copy = await action('copyFile', {
    id,
    from: 'chapters/revised/results.tex',
    parent: 'chapters',
  });
  assert.equal((await action('file', { id, path: copy.to })).text, 'saved content');
  await action('renameFile', { id, from: copy.to, to: 'moved.tex' });
  const folderCopy = await action('copyFile', { id, from: 'chapters/revised', parent: '' });
  await assert.rejects(
    action('renameFile', { id, from: 'moved.tex', to: 'chapters/revised/results.tex' }),
  );
  assert.equal((await action('file', { id, path: 'moved.tex' })).text, 'saved content');
  // Typical paper assets are large enough to expose recursive base64-regex failures.
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(1024 * 1024)]);
  const imported = await action('addFiles', {
    id,
    parent: 'chapters/revised',
    files: [
      { path: 'assets/figure.png', data: png.toString('base64') },
      { path: 'assets/reference.pdf', data: Buffer.from('%PDF-1.4\n').toString('base64') },
      { path: 'assets/.env', data: Buffer.from('secret').toString('base64') },
      {
        path: 'assets/.codex/config.toml',
        data: Buffer.from('private settings').toString('base64'),
      },
    ],
  });
  assert.equal(imported.applied.length, 2);
  assert.deepEqual(imported.excluded, ['assets/.env', 'assets/.codex/config.toml']);
  assert.deepEqual(await readFile(join(projectRoot, 'chapters/revised/assets/figure.png')), png);
  for (const path of imported.applied)
    assert.equal((await action('file', { id, path })).binary, true);
  await assert.rejects(
    action('addFiles', {
      id,
      files: [
        { path: 'not-written.txt', data: 'bmV3' },
        { path: 'moved.tex', data: 'b3ZlcndyaXRl' },
      ],
    }),
  );
  await assert.rejects(readFile(join(projectRoot, 'not-written.txt')));
  await assert.rejects(action('addFiles', { id, files: [{ path: '../escape.tex', data: '' }] }));
  await assert.rejects(action('addFiles', { id, files: [{ path: 'broken.png', data: '!!!!' }] }));
  await action('deleteFile', { id, path: 'moved.tex' });
  await assert.rejects(readFile(join(projectRoot, 'moved.tex')));
  await rename(recycled.at(-1), join(projectRoot, 'moved.tex'));
  assert.equal((await action('file', { id, path: 'moved.tex' })).text, 'saved content');
  await action('deleteFile', { id, path: 'chapters/revised' });
  const recycledFolder = recycled.at(-1);
  assert.deepEqual(await readFile(join(recycledFolder, 'assets/figure.png')), png);
  await rename(recycledFolder, join(projectRoot, 'chapters/revised'));
  const refreshed = await action('refresh', { id });
  assert.ok(refreshed.tree.directories.includes('chapters/revised/empty'));
  assert.ok(
    refreshed.tree.files.some((file) => file.path === 'chapters/revised/assets/reference.pdf'),
  );
  assert.equal(
    (await action('file', { id, path: folderCopy.to + '/results.tex' })).text,
    'saved content',
  );
});
test('notes persist anchors, support deletion, and reject stale updates', async () => {
  const first = await action('commentUpdate', {
    id,
    revision: 0,
    operation: 'add',
    text: '核对公式',
    anchor: { path: 'main.tex', line: 2, quote: 'next' },
  });
  assert.equal(first.threads[0].anchor.line, 2);
  assert.equal(first.threads[0].text, '核对公式');
  assert.equal(first.threads[0].messages, undefined);
  const stale = await api('commentUpdate', { id, revision: 0, operation: 'add', text: '旧版本' });
  assert.equal(stale.ok, false);
  const second = await action('commentUpdate', {
    id,
    revision: 1,
    operation: 'add',
    text: '第二条',
  });
  assert.equal(second.threads.length, 2);
  const edited = await action('commentUpdate', {
    id,
    revision: 2,
    operation: 'edit',
    threadId: second.threads[1].id,
    text: '第二条（改）',
  });
  assert.equal(edited.threads[1].text, '第二条（改）');
  const removed = await action('commentUpdate', {
    id,
    revision: 3,
    operation: 'delete',
    threadId: first.threads[0].id,
  });
  assert.equal(removed.threads.length, 1);
  assert.equal(removed.threads[0].text, '第二条（改）');
  const restored = await action('comments', { id });
  assert.equal(restored.threads.length, 1);
  assert.equal(restored.threads[0].text, '第二条（改）');
  assert.equal(
    (
      await api('commentUpdate', {
        id,
        revision: 4,
        operation: 'add',
        text: 'unsafe',
        anchor: { path: '../outside.tex' },
      })
    ).ok,
    false,
  );
});
test('model catalog and explicit reasoning selection reach the generation call', async () => {
  assert.equal((await action('models')).providers[0].models[0].id, 'paper');
  const info = await action('modelInfo', { model: { provider: 'test', model: 'paper' } });
  assert.deepEqual(info.reasoning.efforts, [{ id: 'high', name: 'High' }]);
  const model = { provider: 'test', model: 'paper', reasoningEffort: info.reasoning.efforts[0].id };
  const result = await action('aiPropose', {
    id,
    path: 'main.tex',
    mode: 'explain',
    instruction: '解释',
    model,
  });
  assert.equal(result.message, '模型选择已生效');
  assert.equal(generatedModel.model, 'paper');
  assert.equal(generatedModel.reasoningEffort, 'high');
  assert.equal(
    (await api('modelInfo', { model: { ...model, reasoningEffort: 'invalid' } })).ok,
    false,
  );
});
test('manual versions preserve the saved project files', async () => {
  const result = await action('createVersion', { id, label: '投稿前' });
  const version = result.backups.find((item) => item.label === '投稿前');
  assert.ok(version);
  assert.equal(
    await readFile(join(root, '.inleaf/backups', version.id, 'files/main.tex'), 'utf8'),
    'next',
  );
});
test('publication freezes bytes before later local edits and confirms exact snapshot', async () => {
  const preview = await action('publishPreview', { id });
  await action('settings', { id, name: 'Changed after preview' });
  assert.equal(
    (await action('publishZip', { id, exportId: preview.exportId })).filename,
    'paper.zip',
  );
  await writeFile(join(root, 'main.tex'), 'changed after export');
  const handoff = await action('publishOverleaf', { id, exportId: preview.exportId });
  const page = await (await fetch(handoff.url)).text();
  assert.ok(page.includes('name="snip_name" value="paper"'));
  const encoded = page.match(
    /name="snip_uri" value="data:application\/zip;base64,([A-Za-z0-9+/=]+)"/,
  )[1];
  const file = readZip(Buffer.from(encoded, 'base64')).find((item) => item.path === 'main.tex');
  assert.equal(file.data.toString(), 'next');
  await action('markPublished', { id, exportId: preview.exportId, confirmed: true });
  const baseline = await loadPublishedBaseline(root);
  assert.equal(baseline.files.get('main.tex').text, 'next');
  await action('settings', { id, name: 'paper' });
});
test('project names persist independently of the folder and can be adopted from a source ZIP', async () => {
  const renamed = await action('settings', { id, name: '论文 A & B' });
  assert.equal(renamed.project.path, await realpath(root));
  assert.equal((await action('open', { path: root })).project.name, '论文 A & B');
  assert.equal((await action('recent')).recent.find((item) => item.id === id).name, '论文 A & B');
  const archive = createZip([
    { path: 'main.tex', data: await readFile(join(root, 'main.tex')) },
    { path: 'other.tex', data: await readFile(join(root, 'other.tex')) },
  ]);
  const scan = () =>
    action('importScan', { id, name: '协作稿 2026.zip', data: archive.toString('base64') });
  const legacy = await action('importScan', {
    id,
    name: '论文 A & B_zip.zip',
    data: archive.toString('base64'),
  });
  assert.equal(legacy.extraZipSuffix, '_zip');
  assert.equal(
    (await action('importApply', { id, importId: legacy.importId, choices: [] })).project.name,
    '论文 A & B',
  );
  const intentional = await action('importScan', {
    id,
    name: 'dataset_zip.zip',
    data: archive.toString('base64'),
  });
  assert.equal(intentional.extraZipSuffix, null);
  assert.equal(intentional.nameChange.incoming, 'dataset_zip');
  const preview = await scan();
  assert.deepEqual(preview.nameChange, {
    current: '论文 A & B',
    incoming: '协作稿 2026',
    source: 'zip-filename',
  });
  assert.equal(
    (await action('importApply', { id, importId: preview.importId, choices: [] })).project.name,
    '论文 A & B',
  );
  const second = await scan();
  const applied = await action('importApply', {
    id,
    importId: second.importId,
    choices: [],
    adoptName: true,
  });
  assert.equal(applied.project.name, '协作稿 2026');
  assert.ok(applied.backup);
  assert.equal(applied.project.path, await realpath(root));
  const stale = await action('importScan', {
    id,
    name: '另一个名称.zip',
    data: archive.toString('base64'),
  });
  await action('settings', { id, name: '较新的名称' });
  assert.equal(
    (await api('importApply', { id, importId: stale.importId, choices: [], adoptName: true })).ok,
    false,
  );
  assert.equal((await api('settings', { id, name: '../invalid' })).ok, false);
  await action('settings', { id, name: 'paper' });
});
test('import detects three-way conflict and refuses changes after preview', async () => {
  const zip = createZip([
    { path: 'main.tex', data: 'remote' },
    { path: 'other.tex', data: 'external' },
  ]);
  const report = await action('importScan', { id, data: zip.toString('base64') });
  assert.equal(report.changes.find((change) => change.path === 'main.tex').status, 'conflict');
  await writeFile(join(root, 'main.tex'), 'newer local');
  const failed = await api('importApply', {
    id,
    importId: report.importId,
    choices: [{ path: 'main.tex', action: 'take-remote' }],
  });
  assert.equal(failed.ok, false);
  assert.equal(await readFile(join(root, 'main.tex'), 'utf8'), 'newer local');
});
test('selecting a proposal hunk never applies omitted files and retains remaining hunks', async () => {
  await writeFile(join(root, 'main.tex'), 'a\n' + 'same\n'.repeat(10) + 'z\n');
  const proposed = await tool.execute({
    action: 'propose_edit',
    projectId: id,
    path: 'main.tex',
    content: 'A\n' + 'same\n'.repeat(10) + 'Z\n',
  });
  const result = await action('applyProposal', {
    id,
    proposalId: proposed.data.proposalId,
    selections: [{ path: 'main.tex', hunks: [0] }],
  });
  assert.equal(result.remaining.files[0].hunks.length, 1);
  assert.equal(await readFile(join(root, 'main.tex'), 'utf8'), 'A\n' + 'same\n'.repeat(10) + 'z\n');
  assert.equal(tool.parameters.properties.action.enum.includes('applyProposal'), false);
});
test('an Agent correction replaces its older pending file proposal without deleting other chats', () => {
  const store = new ProposalStore();
  const file = { path: 'main.tex', baseHash: 'original' };
  const draft = (id, agentId, baseHash = 'original') => ({
    id,
    agentId,
    projectId: 'paper',
    source: 'agent',
    createdAt: Date.now(),
    files: [{ ...file, baseHash }],
  });
  store.add(draft('old', 'writer'));
  store.add(draft('other-chat', 'another-writer'));
  store.add(draft('other-base', 'writer', 'older-disk-version'));
  store.add(draft('corrected', 'writer'));
  assert.equal(store.get('old'), undefined);
  assert.ok(store.get('corrected'));
  assert.ok(store.get('other-chat'));
  assert.ok(store.get('other-base'));
});
test('actual local compiler produces PDF and diagnostics', async (t) => {
  const tools = await detectToolchain(true);
  if (!tools.pdflatex || !tools.synctex) {
    t.skip('Local pdflatex/SyncTeX not installed');
    return;
  }
  await writeFile(
    join(root, 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\nHello inleaf.\n\\end{document}\n',
  );
  const result = await compileProject({
    root,
    mainFile: 'main.tex',
    requestedEngine: 'pdflatex',
    timeoutMs: 30000,
  });
  assert.equal(result.ok, true, result.log.slice(-2000));
  assert.ok(result.pdf.size > 1000);
  await action('compile', { id, engine: 'pdflatex' });
  assert.equal((await action('syncPdf', { id, path: 'main.tex', line: 3 })).page, 1);
  assert.equal((await action('syncSource', { id, page: 1, x: 100, y: 140 })).path, 'main.tex');
  await writeFile(
    join(root, 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\n\\undefinedInleafCommand\n\\end{document}\n',
  );
  const failed = await compileProject({
    root,
    mainFile: 'main.tex',
    requestedEngine: 'pdflatex',
    timeoutMs: 30000,
  });
  assert.equal(failed.ok, false);
  assert.ok(failed.errors.length > 0);
  const agentResult = await tool.execute({ action: 'compile', projectId: id, engine: 'pdflatex' });
  assert.deepEqual(
    agentResult,
    JSON.parse(JSON.stringify(agentResult)),
    'Agent tool output must be lossless JSON',
  );
  assert.equal(agentResult.data.ok, false);
});
test('DSH conversation sessions create, resume and inject project context', async () => {
  const created = [];
  const resumed = [];
  const injected = [];
  const prompts = [];
  const agents = {
    async create(options) {
      created.push(options);
      return {
        agent: {
          id: options.sessionId,
          inject: (event) => injected.push(event),
          followup: (event) => prompts.push(event),
        },
        dispose: async () => {},
      };
    },
    async resume(options) {
      resumed.push(options);
      return {
        agent: {
          id: options.resumeSessionId,
          inject: (event) => injected.push(event),
          followup: (event) => prompts.push(event),
        },
        dispose: async () => {},
      };
    },
  };
  let saved;
  const history = {
    deriveMessages: () => [
      { role: 'user', content: [{ type: 'text', text: '你好' }] },
      { role: 'assistant', content: [{ type: 'text', text: '你好，我来看看论文。' }] },
    ],
  };
  const callbacks = {
    getAgents: () => agents,
    getModel: () => ({ provider: 'test', model: 'paper' }),
    getSession: () => ({ get: () => history }),
    readSessionId: async () => saved,
    writeSessionId: async (_project, id) => {
      saved = id;
    },
  };
  const project = { id: 'chat-project', name: 'Paper', path: '/tmp/paper', mainFile: 'main.tex' };
  const chat = createAgentChat(callbacks);
  const first = await chat.ensure(project, {
    path: 'main.tex',
    instruction: '润色',
    selection: { text: 'hello' },
  });
  assert.equal(created.length, 1);
  assert.equal(first.sessionId, created[0].sessionId);
  assert.deepEqual(created[0].agentOptions, { provider: 'test', model: 'paper' });
  assert.equal(saved, first.sessionId);
  assert.equal(injected.length, 1);
  assert.match(injected[0].content[0].text, /Paper/);
  assert.equal(prompts.length, 1);
  const sent = await chat.send(project, {
    path: 'main.tex',
    instruction: '继续',
    selection: { text: 'hello' },
  });
  assert.equal(prompts.length, 2);
  assert.equal(sent.messages.length, 2);
  const again = await chat.ensure(project, {
    path: 'main.tex',
    selection: { text: 'hello' },
  });
  assert.equal(again.sessionId, first.sessionId);
  assert.equal(created.length, 1);
  assert.equal(injected.length, 1);
  await chat.dispose();
  const reopened = createAgentChat(callbacks);
  assert.equal((await reopened.ensure(project, { path: 'main.tex' })).sessionId, first.sessionId);
  assert.equal(resumed.length, 1);
  await reopened.dispose();
  const fresh = createAgentChat(callbacks);
  const next = await fresh.ensure(project, { path: 'main.tex', fresh: true });
  assert.notEqual(next.sessionId, first.sessionId);
  assert.equal(created.length, 2);
  await fresh.dispose();
});
test('editor reads can disable the text limit and binary previews do not load bytes', async () => {
  const textPath = join(root, 'large-editor.tex');
  const text = 'x'.repeat(2 * 1024 * 1024 + 1024);
  await writeFile(textPath, text);
  const unlimited = await readProjectFile(root, 'large-editor.tex', 0);
  assert.equal(unlimited.binary, false);
  assert.equal(unlimited.text.length, text.length);
  await assert.rejects(
    () => readProjectFile(root, 'large-editor.tex', 2 * 1024 * 1024),
    /editor limit/,
  );
  const pdfPath = join(root, 'large-preview.pdf');
  await writeFile(pdfPath, Buffer.alloc(3 * 1024 * 1024));
  const preview = await readProjectFile(root, 'large-preview.pdf', 2 * 1024 * 1024);
  assert.equal(preview.binary, true);
  assert.equal(preview.kind, 'pdf');
  await rm(textPath);
  await rm(pdfPath);
});
test('batch proposal apply, discard, one-click undo, deleteFile project update and multi-file propose_edit', async () => {
  const batchRoot = join(temporary, 'batch-proposals');
  await mkdir(batchRoot);
  const { id: pid } = (await action('open', { path: batchRoot })).project;
  await writeFile(join(batchRoot, 'main.tex'), '\\documentclass{article}\n\\begin{document}\nOld\n\\end{document}\n');
  await writeFile(join(batchRoot, 'sec.tex'), 'Original section\n');
  const refreshed = await action('refresh', { id: pid });
  assert.equal(refreshed.project.mainFile, 'main.tex');

  const p1 = await tool.execute({
    action: 'propose_edit',
    projectId: pid,
    path: 'main.tex',
    content: '\\documentclass{article}\n\\begin{document}\nNew\n\\end{document}\n',
    summary: 'Update main',
  });
  const p2 = await tool.execute({
    action: 'propose_edit',
    projectId: pid,
    edits: [
      { path: 'sec.tex', content: 'Updated section\n' },
      { path: 'extra.tex', content: 'Brand new file\n' },
    ],
    summary: 'Update sec and add extra',
  });
  assert.ok(p1.data.proposalId);
  assert.deepEqual(p2.data.paths, ['sec.tex', 'extra.tex']);
  assert.equal(tool.parameters.properties.action.enum.includes('applyProposals'), false);

  const applied = await action('applyProposals', { id: pid });
  assert.equal(applied.applied.length, 3);
  assert.ok(applied.backupId);
  assert.equal(applied.remaining.length, 0);
  assert.match(await readFile(join(batchRoot, 'main.tex'), 'utf8'), /New/);
  assert.equal(await readFile(join(batchRoot, 'sec.tex'), 'utf8'), 'Updated section\n');
  assert.equal(await readFile(join(batchRoot, 'extra.tex'), 'utf8'), 'Brand new file\n');

  const undone = await action('undoBackup', {
    id: pid,
    backupId: applied.backupId,
    paths: applied.applied,
  });
  assert.ok(undone.deleted.includes('extra.tex'));
  assert.match(await readFile(join(batchRoot, 'main.tex'), 'utf8'), /Old/);
  assert.equal(await readFile(join(batchRoot, 'sec.tex'), 'utf8'), 'Original section\n');
  await assert.rejects(readFile(join(batchRoot, 'extra.tex')));

  await tool.execute({
    action: 'propose_edit',
    projectId: pid,
    path: 'sec.tex',
    content: 'Discard me\n',
  });
  const discarded = await action('discardProposals', { id: pid });
  assert.equal(discarded.discarded, 1);
  assert.equal(discarded.remaining.length, 0);

  const delResult = await action('deleteFile', { id: pid, path: 'main.tex' });
  assert.equal(delResult.project.mainFile, 'sec.tex');
});
test('icon.svg asset is served and pickDirectory does not block recent/models', async () => {
  let releasePicker;
  const pickerRoutes = new Map();
  const pickerCleanups = [];
  const pickerCtx = {
    connection: { requestRejection: () => undefined },
    webServer: {
      register(route) {
        pickerRoutes.set(route.path, route);
        return () => {};
      },
    },
    tools: { register: () => () => {} },
    inject(names, callback) {
      if (names.every((name) => this[name])) callback(this);
    },
    effect(callback) {
      const cleanup = callback();
      if (typeof cleanup === 'function') pickerCleanups.push(cleanup);
    },
  };
  apply(pickerCtx, {}, {
    pickDirectory: () => new Promise((resolve) => { releasePicker = () => resolve(null); }),
  });
  try {
    const assetReq = { url: '/plugins/dsh-inleaf/assets/icon.svg', headers: { host: 'localhost' } };
    let assetStatus = 0;
    let assetHeaders = {};
    const assetChunks = [];
    const { PassThrough } = await import('node:stream');
    const res = new PassThrough();
    res.writeHead = (s, h) => { assetStatus = s; assetHeaders = h; };
    res.on('data', (c) => assetChunks.push(c));
    await new Promise((resolve) => {
      res.on('finish', resolve);
      pickerRoutes.get('/plugins/dsh-inleaf/assets').handler(assetReq, res);
    });
    assert.equal(assetStatus, 200);
    assert.match(assetHeaders['content-type'], /image\/svg\+xml/);
    assert.match(Buffer.concat(assetChunks).toString('utf8'), /<svg/);

    const callApi = async (act) => {
      const req = Readable.from([Buffer.from(JSON.stringify({ action: act, params: {} }))]);
      req.headers = { host: 'localhost' };
      req.method = 'POST';
      let body;
      await pickerRoutes.get('/plugins/dsh-inleaf/api').handler(req, {
        writeHead() {},
        end(v) { body = JSON.parse(v.toString()); },
      });
      return body;
    };
    const pendingPick = callApi('pickDirectory');
    const recentResp = await callApi('recent');
    assert.equal(recentResp.ok, true);
    releasePicker();
    await pendingPick;
  } finally {
    for (const cleanup of pickerCleanups.reverse()) cleanup();
  }
});

test('inleaf agent tool supports create_folder, rename (with mainFile update), and trash', async () => {
  const folder = join(temporary, 'tool-file-ops');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'paper.tex'), '\\documentclass{article}\\begin{document}Hi\\end{document}\n');
  const opened = await tool.execute({ action: 'open', path: folder });
  const projectId = opened.data.project.id;

  const mk = await tool.execute({ action: 'create_folder', projectId, path: 'sections' });
  assert.equal(mk.ok, true);
  assert.equal(mk.data.path, 'sections');

  const ren = await tool.execute({
    action: 'rename',
    projectId,
    from: 'paper.tex',
    to: 'sections/main.tex',
  });
  assert.equal(ren.ok, true);
  assert.equal(ren.data.from, 'paper.tex');
  assert.equal(ren.data.to, 'sections/main.tex');
  assert.equal(ren.data.mainFile, 'sections/main.tex');

  const treeAfterRename = await tool.execute({ action: 'tree', projectId });
  assert.ok(treeAfterRename.data.files.some((f) => f.path === 'sections/main.tex'));
  assert.ok(!treeAfterRename.data.files.some((f) => f.path === 'paper.tex'));

  const recycledBefore = recycled.length;
  const trashed = await tool.execute({ action: 'trash', projectId, path: 'sections/main.tex' });
  assert.equal(trashed.ok, true);
  assert.equal(trashed.data.systemTrash, true);
  assert.equal(recycled.length, recycledBefore + 1);

  // Extended text extensions & extensionless files in materializeEdits + PDF mtime discovery on refresh
  await writeFile(join(folder, 'main.tex'), '\\documentclass{article}\\begin{document}Hi\\end{document}\n');
  await writeFile(join(folder, 'main.pdf'), '%PDF-1.4\n%%EOF\n');
  const scriptProp = await tool.execute({
    action: 'propose_edit',
    projectId,
    edits: [
      { path: 'Makefile', content: 'all:\n\tpdflatex main.tex\n' },
      { path: 'scripts/plot.py', content: 'print("ok")\n' },
    ],
  });
  assert.equal(scriptProp.ok, true);
  assert.deepEqual(scriptProp.data.paths, ['Makefile', 'scripts/plot.py']);

  const refreshed = await action('refresh', { id: projectId });
  assert.equal(typeof refreshed.pdfMtimeMs, 'number');
});
test.after(async () => {
  for (const cleanup of cleanups.reverse()) cleanup();
  await rm(temporary, { recursive: true, force: true });
});
