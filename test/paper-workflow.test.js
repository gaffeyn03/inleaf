import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createChatGPT } from '../chatgpt/server.mjs';
import { readZip, createZip } from '../lib/zip.js';
import { detectToolchain } from '../lib/compile.js';

// Simulate writing a small paper; no model/network or user files are needed.
test('paper writing rehearsal and ChatGPT MCP share one reviewable local project', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'inleaf-paper-'));
  process.env.DSH_HOME = join(home, 'state');
  const root = join(home, 'paper');
  await mkdir(join(root, 'sections'), { recursive: true });
  const main = String.raw`\documentclass{article}
\usepackage{amsmath}
\title{A Reproducible Coin Entropy Example}
\author{inleaf workflow rehearsal}
\begin{document}
\maketitle
\begin{abstract}We illustrate a local writing workflow using a binary entropy calculation.\end{abstract}
\input{sections/method}
\bibliographystyle{plain}
\bibliography{references}
\end{document}
`;
  const method = String.raw`\section{Method}
For a coin with probability $p$, binary entropy is
\begin{equation}H(p)=-p\log_2 p-(1-p)\log_2(1-p).\end{equation}
At $p=1/2$, $H(p)=1$ bit. This example follows the definition in \cite{shannon1948}.
`;
  await writeFile(join(root, 'main.tex'), main);
  await writeFile(join(root, 'sections/method.tex'), method);
  await writeFile(
    join(root, 'references.bib'),
    '@article{shannon1948,author={Claude E. Shannon},title={A Mathematical Theory of Communication},journal={Bell System Technical Journal},year={1948},volume={27},pages={379--423}}\n',
  );
  const app = await createChatGPT({ projectPath: root, port: 0 });
  const client = new Client({ name: 'paper-rehearsal', version: '1.0.0' });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  await app.server.connect(remote);
  await client.connect(local);
  try {
    const tools = await client.listTools();
    assert.equal(tools.tools.length, 7);
    assert.ok(tools.tools.some((tool) => tool.name === 'inspect_pdf'));
    assert.ok(!tools.tools.some((tool) => /apply|delete|save/.test(tool.name)));
    const call = async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      assert.ok(!result.isError, JSON.stringify(result));
      return result.structuredContent;
    };
    const tree = await call('project_tree');
    const id = tree.projectId;
    assert.ok(tree.files.some((file) => file.path === 'sections/method.tex'));
    await call('read_file', { path: 'sections/method.tex' });
    const unsafe = await client.callTool({
      name: 'read_file',
      arguments: { path: '../outside.tex' },
    });
    assert.equal(unsafe.isError, true);
    const page = await fetch(app.workbench.url);
    const cookie = page.headers.get('set-cookie').split(';')[0];
    const api = async (action, params = {}) => {
      const response = await fetch(app.workbench.url + '/plugins/dsh-inleaf/api', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ action, params: { ...params, id } }),
      });
      const body = await response.json();
      assert.equal(body.ok, true, body.error?.message);
      return body.data;
    };
    const revised =
      method +
      '\n\\section{Discussion}\nThis is an illustrative calculation, not an empirical study.\n';
    await call('propose_edit', {
      path: 'sections/method.tex',
      content: revised,
      summary: 'Clarify the example scope',
    });
    assert.equal(await readFile(join(root, 'sections/method.tex'), 'utf8'), method);
    const proposal = (await api('proposals')).proposals[0];
    await api('applyProposal', {
      proposalId: proposal.id,
      selections: proposal.files.map((file) => ({
        path: file.path,
        hunks: file.hunks.map((hunk) => hunk.index),
      })),
    });
    assert.equal(await readFile(join(root, 'sections/method.tex'), 'utf8'), revised);
    await api('createVersion', { label: 'First paper draft' });
    const chain = await detectToolchain();
    if (chain.pdflatex) {
      assert.equal((await call('compile')).ok, true);
      const pdfInspect = await client.callTool({ name: 'inspect_pdf', arguments: { page: 1 } });
      assert.ok(!pdfInspect.isError, JSON.stringify(pdfInspect));
      assert.ok(pdfInspect.content.some((item) => item.type === 'image' && item.mimeType === 'image/png'));
      assert.equal(pdfInspect.structuredContent.images[0].attachedAsImage, true);
      await writeFile(join(root, 'sections/method.tex'), revised + '\\undefinedInleafCommand\n');
      assert.equal((await call('compile')).ok, false);
      await writeFile(join(root, 'sections/method.tex'), revised);
      assert.equal((await call('compile')).ok, true);
    } else t.diagnostic('No pdflatex: compile steps skipped; other writing steps ran.');
    const publish = await api('publishPreview');
    const archive = await api('publishZip', { exportId: publish.exportId });
    const download = await fetch(app.workbench.url + archive.url, { headers: { cookie } });
    assert.equal(download.status, 200);
    const entries = readZip(Buffer.from(await download.arrayBuffer()));
    assert.ok(!entries.some((entry) => entry.path.startsWith('.inleaf/')));
    await api('markPublished', { exportId: publish.exportId, confirmed: true });
    const imported = createZip(
      entries.map((entry) => ({
        path: entry.path,
        data:
          entry.path === 'sections/method.tex'
            ? Buffer.from(revised + '\n% Collaborator comment\n')
            : entry.data,
      })),
    );
    const report = await api('importScan', {
      data: imported.toString('base64'),
      name: 'paper.zip',
    });
    assert.equal(report.summary.conflict, 0);
    await api('importApply', {
      importId: report.importId,
      choices: report.changes.map((change) => ({ path: change.path, action: 'take-remote' })),
    });
    assert.match(await readFile(join(root, 'sections/method.tex'), 'utf8'), /Collaborator comment/);
  } finally {
    await client.close();
    await app.close();
    await rm(home, { recursive: true, force: true });
  }
});

test('ChatGPT stdio transport initializes without stdout log pollution', async () => {
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const { fileURLToPath } = await import('node:url');
  const home = await mkdtemp(join(tmpdir(), 'inleaf-stdio-'));
  const root = join(home, 'paper');
  await mkdir(root);
  await writeFile(
    join(root, 'main.tex'),
    '\\documentclass{article}\\begin{document}Test\\end{document}',
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../chatgpt/server.mjs', import.meta.url))],
    env: { ...process.env, DSH_HOME: join(home, 'state'), INLEAF_PROJECT: root, INLEAF_PORT: '0' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'stdio-smoke', version: '1.0.0' });
  try {
    await client.connect(transport);
    const response = await client.callTool({ name: 'project_tree', arguments: {} });
    assert.ok(!response.isError);
    assert.ok(response.structuredContent.files.some((file) => file.path === 'main.tex'));
  } finally {
    await client.close();
    await rm(home, { recursive: true, force: true });
  }
});
