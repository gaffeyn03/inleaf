#!/usr/bin/env node
import { access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { runCommand, inspectEnvironment, setupTex } from '../lib/setup.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = new Set(process.argv.slice(2));
const allowed = new Set(['--check', '--yes', '--standalone', '--skip-tex', '--tex-only', '--help']);
if ([...args].some((arg) => !allowed.has(arg)))
  throw new Error('未知参数；运行 node scripts/setup.mjs --help');
if (args.has('--help')) {
  console.log(
    'inleaf setup [--yes] [--standalone] [--skip-tex] [--tex-only] [--check]\n默认：检查/配置 LaTeX，构建源码包，注册 DSH desktop 插件。--yes 接受显示的安装计划。',
  );
  process.exit(0);
}
if (Number(process.versions.node.split('.')[0]) < 22)
  throw new Error('需要 Node.js 22+（可使用 DSH 自带运行时）。');
const report = await inspectEnvironment();
if (args.has('--check')) {
  console.log(
    JSON.stringify(
      { ready: report.ready, engines: report.engines, missing: report.missing },
      null,
      2,
    ),
  );
  process.exitCode = report.ready ? 0 : 1;
} else {
  console.log(
    'inleaf 安装\n• 复用完整 LaTeX；缺失时下载并校验 TinyTeX，安装到用户目录\n• 安装英文/中文/数学与文献基础包\n• 不修改系统 PATH，不需要管理员权限',
  );
  if (!args.has('--yes')) {
    if (!process.stdin.isTTY) throw new Error('非交互安装请加 --yes（或使用 --check 仅检查）。');
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await terminal.question('开始安装？[Y/n] ');
    terminal.close();
    if (!['', 'y', 'yes'].includes(answer.trim().toLowerCase())) process.exit(0);
  }
  if (!args.has('--skip-tex')) await setupTex();
  if (!args.has('--tex-only')) {
    let built = true;
    for (const path of [
      'client.js',
      'web/app.js',
      'web/pdf.worker.mjs',
      'web/fonts/KaTeX_Main-Regular.woff2',
    ]) {
      try {
        await access(join(root, path));
      } catch {
        built = false;
      }
    }
    if (!built) {
      console.log('源码包：正在安装锁定依赖并构建界面。');
      const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      await runCommand(npm, ['ci', '--ignore-scripts'], { cwd: root, stdio: 'inherit' });
      await runCommand(process.execPath, ['build.mjs'], { cwd: root, stdio: 'inherit' });
    }
    if (!args.has('--standalone')) {
      const candidates = process.platform === 'win32' ? ['dsh.cmd', 'dsh.exe'] : ['dsh'];
      if (process.platform === 'darwin')
        candidates.push(
          '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
        );
      let dsh;
      for (const candidate of candidates) {
        try {
          await runCommand(candidate, ['--version']);
          dsh = candidate;
          break;
        } catch {}
      }
      if (!dsh)
        throw new Error('未找到 DSH。请先安装 DeepSeek Harness；或加 --standalone 配置独立模式。');
      await runCommand(dsh, ['plugin', '--profile', 'desktop', 'add', `link:${root}`], {
        cwd: root,
        stdio: 'inherit',
      });
      console.log('已安装到 DSH desktop。请在插件页启用 inleaf；更新后重新打开工作台。');
    } else console.log('独立模式已就绪。运行 npm start 后打开 http://127.0.0.1:4399。');
  }
}
