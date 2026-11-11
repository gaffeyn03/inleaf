import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { projectName } from './names.js';

const endpoint = 'https://www.overleaf.com/docs';
const engines = new Set(['latex_dvipdf', 'pdflatex', 'xelatex', 'lualatex']);
function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character],
  );
}

export function overleafFields(archive, { mainFile, engine, name } = {}) {
  const fields = { snip_uri: `data:application/zip;base64,${archive.toString('base64')}` };
  if (mainFile) fields.main_document = mainFile;
  if (engines.has(engine)) fields.engine = engine;
  if (name) fields.snip_name = projectName(name);
  return fields;
}

// DSH's external-window handler forwards URLs, discarding POST bodies. This
// short-lived loopback page lets the system browser submit the official form.
export async function createOverleafBridge({
  archive,
  mainFile,
  engine,
  filename,
  name,
  ttlMs = 300_000,
}) {
  const token = randomBytes(24).toString('hex');
  const pagePath = `/${token}`;
  const downloadPath = `${pagePath}/source.zip`;
  const nonce = randomBytes(18).toString('base64');
  const fields = Object.entries(overleafFields(archive, { mainFile, engine, name }))
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`)
    .join('');
  let address;
  let submitted = false;
  let closed = false;
  const server = createServer((request, response) => {
    if (request.headers.host !== address || request.method !== 'GET') {
      response.writeHead(403);
      response.end();
      return;
    }
    const path = new URL(request.url, `http://${address}`).pathname;
    const headers = {
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    };
    if (path === downloadPath) {
      response.writeHead(200, {
        ...headers,
        'content-type': 'application/zip',
        'content-length': archive.length,
        'content-disposition': `attachment; filename="project.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      });
      response.end(archive);
      return;
    }
    if (path !== pagePath) {
      response.writeHead(404);
      response.end();
      return;
    }
    const automatic = !submitted;
    submitted = true;
    const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>inleaf · 导入 Overleaf</title>
<style nonce="${nonce}">body{font:16px/1.7 system-ui;color:#26362f;background:#f8faf6;margin:0;padding:12vh 24px}main{max-width:560px;margin:auto}h1{font-size:26px;font-weight:550}button,a{font:inherit}button{background:#32614b;color:white;border:0;border-radius:8px;padding:10px 18px;cursor:pointer}a{color:#32614b}p{color:#667368}</style>
<main><h1>正在导入 Overleaf</h1><p>如未自动跳转，点击下方按钮继续。</p>
<form action="${endpoint}" method="post" id="import-form">${fields}<button type="submit">导入 Overleaf</button></form>
<p>也可以<a href="${downloadPath}" download="${escapeHtml(filename)}">下载项目 ZIP</a>，在 <a href="https://www.overleaf.com/project" target="_blank" rel="noreferrer">Overleaf 项目页</a>选择 New Project → Upload Project。</p></main>
${automatic ? `<script nonce="${nonce}">document.getElementById('import-form').submit()</script>` : ''}</html>`;
    response.writeHead(200, {
      ...headers,
      'content-type': 'text/html; charset=utf-8',
      'x-frame-options': 'DENY',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; form-action https://www.overleaf.com; frame-ancestors 'none'; base-uri 'none'`,
    });
    response.end(html);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  address = `127.0.0.1:${server.address().port}`;
  const expiresAt = Date.now() + ttlMs;
  const timer = setTimeout(close, ttlMs);
  timer.unref();
  server.unref();
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
    server.removeAllListeners('request');
  }
  return { url: `http://${address}${pagePath}`, expiresAt, close };
}
