import { build } from 'esbuild';
import { cp, mkdir, writeFile } from 'node:fs/promises';
await mkdir('web', { recursive: true });
const common = {
  bundle: true,
  target: 'chrome120',
  loader: { '.css': 'text' },
  minify: false,
  legalComments: 'eof',
};
await build({
  ...common,
  entryPoints: ['src/dsh-entry.jsx'],
  outfile: 'client.js',
  format: 'cjs',
  external: ['react'],
  banner: {
    js: "window.__ModuleLoader__.load({id:'dsh-inleaf',factory(require){var module={exports:{}};var exports=module.exports;",
  },
  footer: { js: 'return module.exports;}});' },
});
await build({
  ...common,
  entryPoints: ['src/standalone-entry.jsx'],
  outfile: 'web/app.js',
  format: 'esm',
  define: { 'process.env.NODE_ENV': '"production"' },
});
await cp('node_modules/pdfjs-dist/build/pdf.worker.mjs', 'web/pdf.worker.mjs');
await cp('node_modules/katex/dist/fonts', 'web/fonts', { recursive: true });
await cp('assets/brand', 'web/brand', { recursive: true });
await cp('icon.svg', 'web/icon.svg');
await writeFile(
  'web/index.html',
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>inleaf · 本地论文工作台</title><link rel="icon" href="/plugins/dsh-inleaf/assets/icon.svg" type="image/svg+xml"><style>html,body,#root{height:100%;margin:0}body{overflow:hidden}</style></head><body><div id="root"></div><script type="module" src="/plugins/dsh-inleaf/assets/app.js"></script></body></html>',
);
console.log('Built DSH plugin and offline workbench.');
