import test from 'node:test';
import assert from 'node:assert/strict';
import { get } from 'node:http';
import { createOverleafBridge, overleafFields } from '../lib/overleaf.js';
import { createZip, readZip } from '../lib/zip.js';

test('Overleaf fields preserve ZIP bytes and only send supported engine names', () => {
  const zip = createZip([{ path: '论文.tex', data: '中文 + & \\documentclass{article}' }]);
  const fields = overleafFields(zip, {
    mainFile: '论文.tex',
    engine: 'xelatex',
    name: '论文 A & B',
  });
  assert.equal(fields.snip_name, '论文 A & B');
  assert.equal(overleafFields(zip, { name: 'dataset_zip' }).snip_name, 'dataset_zip');
  assert.equal(fields.engine, 'xelatex');
  assert.equal(fields.main_document, '论文.tex');
  assert.deepEqual(Buffer.from(fields.snip_uri.split(',')[1], 'base64'), zip);
  assert.equal(overleafFields(zip, { engine: 'tectonic' }).engine, undefined);
  assert.equal(overleafFields(zip).main_document, undefined);
});

test('system browser GET receives a complete POST form and a matching ZIP fallback', async (t) => {
  const zip = createZip([{ path: 'main.tex', data: 'frozen source' }]);
  const bridge = await createOverleafBridge({
    archive: zip,
    mainFile: 'x"<&.tex',
    engine: 'pdflatex',
    filename: 'paper.zip',
  });
  t.after(() => bridge.close());
  const response = await fetch(bridge.url);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.ok(response.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
  assert.ok(html.includes('action="https://www.overleaf.com/docs" method="post"'));
  assert.ok(html.includes('value="x&quot;&lt;&amp;.tex"'));
  assert.ok(html.includes("document.getElementById('import-form').submit()"));
  const value = html.match(
    /name="snip_uri" value="data:application\/zip;base64,([A-Za-z0-9+/=]+)"/,
  )[1];
  assert.equal(readZip(Buffer.from(value, 'base64'))[0].data.toString(), 'frozen source');
  const download = await fetch(bridge.url + '/source.zip');
  assert.equal(download.headers.get('content-type'), 'application/zip');
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), zip);
  assert.equal((await fetch(new URL('/wrong-token', bridge.url))).status, 404);
  const foreignHostStatus = await new Promise((resolve, reject) => {
    get(bridge.url, { headers: { host: 'foreign.test' } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(foreignHostStatus, 403);
  assert.equal((await fetch(bridge.url, { method: 'POST' })).status, 403);
  const reopened = await (await fetch(bridge.url)).text();
  assert.ok(!reopened.includes("document.getElementById('import-form').submit()"));
  assert.ok(reopened.includes('type="submit"'));
  bridge.close();
  bridge.close();
  await assert.rejects(fetch(bridge.url, { signal: AbortSignal.timeout(1000) }));
});
