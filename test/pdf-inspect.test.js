import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startStandalone } from '../standalone.js';

const execFileAsync = promisify(execFile);

// Minimal valid single-page PDF containing "Hello PDF"
const MINIMAL_PDF = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length 44 >> stream
BT /F1 18 Tf 20 50 Td (Hello PDF) Tj ET
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000334 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
402
%%EOF
`;

// 1x1 PNG pixel
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function canRenderPdf() {
  if (process.platform === 'darwin') return true;
  try {
    await execFileAsync('pdftoppm', ['-v']);
    return true;
  } catch {
    return false;
  }
}

test('inleaf agent tool renders PDF pages and reads project images visually', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inleaf-pdf-inspect-'));
  await writeFile(join(root, 'main.tex'), '\\documentclass{article}\\begin{document}Hi\\end{document}\n');
  await writeFile(join(root, 'main.pdf'), MINIMAL_PDF, 'utf8');
  await writeFile(join(root, 'figure.png'), TINY_PNG);

  let nativeTool;
  const app = await startStandalone({
    port: 0,
    quiet: true,
    onTool: (tool) => {
      nativeTool = tool;
    },
  });

  try {
    const opened = await nativeTool.execute({ action: 'open', path: root });
    const projectId = opened.data.project.id;

    const readPng = await nativeTool.execute({ action: 'read', projectId, path: 'figure.png' });
    assert.equal(readPng.ok, true);
    assert.equal(readPng.data.images[0].mimeType, 'image/png');
    assert.ok(readPng.data.images[0].dataUrl.startsWith('data:image/png;base64,'));

    if (await canRenderPdf()) {
      const inspected = await nativeTool.execute({ action: 'inspect_pdf', projectId });
      assert.equal(inspected.ok, true);
      assert.equal(inspected.data.path, 'main.pdf');
      assert.equal(inspected.data.images.length, 1);
      assert.equal(inspected.data.images[0].mimeType, 'image/png');
      assert.ok(inspected.data.images[0].dataUrl.startsWith('data:image/png;base64,'));
      if (process.platform === 'darwin') {
        assert.equal(inspected.data.pageCount, 1);
        assert.match(inspected.detail, /Hello PDF/);
      }

      const readPdf = await nativeTool.execute({ action: 'read', projectId, path: 'main.pdf', page: 1 });
      assert.equal(readPdf.ok, true);
      assert.equal(readPdf.data.images.length, 1);
      assert.ok(readPdf.data.images[0].dataUrl.startsWith('data:image/png;base64,'));
    } else {
      await assert.rejects(
        () => nativeTool.execute({ action: 'inspect_pdf', projectId }),
        /pdftoppm/,
      );
      t.diagnostic('No pdftoppm on runner: PDF page rendering skipped; image read verified.');
    }
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
