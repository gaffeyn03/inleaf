/** Explicit installer only. Importing/starting the plugin never installs software. */
import { createHash } from 'node:crypto';
import { createWriteStream, createReadStream, constants } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  writeFile,
  access,
  readFile,
  stat,
} from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { environmentFile, inleafStateDir } from './environment.js';
import { detectToolchain, availableEngines } from './compile.js';

export const TEX_PACKAGES = [
  'latexmk',
  'xetex',
  'luatex',
  'bibtex',
  'biber',
  'biblatex',
  'amsmath',
  'amsfonts',
  'amscls',
  'geometry',
  'hyperref',
  'booktabs',
  'graphics',
  'tools',
  'ctex',
  'fandol',
  'fontspec',
  'xecjk',
  'lm',
  'natbib',
  'csquotes',
  'unicode-math',
  'mathtools',
  'siunitx',
];
const REQUIRED_FILES = [
  'article.cls',
  'amsmath.sty',
  'geometry.sty',
  'hyperref.sty',
  'booktabs.sty',
  'ctexart.cls',
  'biblatex.sty',
  'fontspec.sty',
  'FandolSong-Regular.otf',
];

export function runCommand(command, args = [], options = {}) {
  return new Promise((resolve, reject) => {
    // PowerShell passes batch arguments as values, rather than interpolating a shell command.
    const batch = process.platform === 'win32' && /\.(bat|cmd)$/i.test(command);
    const child = batch
      ? spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '$items = @(ConvertFrom-Json $env:INLEAF_SETUP_ARGS); & $env:INLEAF_SETUP_COMMAND @items; exit $LASTEXITCODE',
          ],
          {
            ...options,
            env: {
              ...(options.env || process.env),
              INLEAF_SETUP_COMMAND: command,
              INLEAF_SETUP_ARGS: JSON.stringify(args),
            },
            stdio: options.stdio || 'pipe',
          },
        )
      : spawn(command, args, { ...options, shell: false, stdio: options.stdio || 'pipe' });
    let stdout = '',
      stderr = '';
    child.stdout?.on('data', (data) => {
      stdout = (stdout + data).slice(-4_000_000);
    });
    child.stderr?.on('data', (data) => {
      stderr = (stderr + data).slice(-1_000_000);
    });
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0
        ? resolve({ stdout, stderr })
        : reject(new Error(`${command} exited ${code}\n${stderr || stdout}`)),
    );
  });
}

export function tinytexPlatform(platform = process.platform, arch = process.arch, musl = false) {
  if (platform === 'darwin' && ['arm64', 'x64'].includes(arch)) return 'darwin';
  if (platform === 'win32' && arch === 'x64') return 'windows';
  if (platform === 'linux' && arch === 'x64') return musl ? 'linuxmusl-x86_64' : 'linux-x86_64';
  if (platform === 'linux' && arch === 'arm64' && !musl) return 'linux-arm64';
  throw new Error(`暂不支持自动配置 ${platform}/${arch}；请手动安装 TeX Live。`);
}

export function selectTinytexAsset(release, target) {
  if (!/^v\d{4}\.\d{2}(?:\.\d+)?$/.test(release.tag_name || ''))
    throw new Error('Unexpected TinyTeX release');
  const extension = target === 'windows' ? 'exe' : 'tar.xz';
  const name = `TinyTeX-1-${target}-${release.tag_name}.${extension}`;
  const asset = release.assets?.find((asset) => asset.name === name);
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest || ''))
    throw new Error(`官方发布缺少可校验的 ${name}`);
  if (
    asset.browser_download_url !==
    `https://github.com/rstudio/tinytex-releases/releases/download/${release.tag_name}/${name}`
  )
    throw new Error('Unexpected TinyTeX download URL');
  return asset;
}
export function assertDigest(actual, expected) {
  if (expected !== `sha256:${actual}`) throw new Error('TinyTeX SHA-256 校验失败，已停止安装。');
}

export async function downloadTinytex(asset, archive, log = console.log, fetcher = fetch) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    let offset = 0;
    try {
      offset = (await stat(archive)).size;
    } catch {}
    try {
      const download = await fetcher(asset.browser_download_url, {
        headers: offset ? { Range: `bytes=${offset}-` } : {},
        signal: AbortSignal.timeout(15 * 60_000),
      });
      if (!download.ok || !download.body) throw new Error(`HTTP ${download.status}`);
      const resumed = offset > 0 && download.status === 206;
      if (resumed && !download.headers.get('content-range')?.startsWith(`bytes ${offset}-`))
        throw new Error('Invalid resume response');
      let bytes = resumed ? offset : 0;
      let reported = Math.floor(bytes / 10_000_000);
      const progress = new Transform({
        transform(chunk, encoding, callback) {
          bytes += chunk.length;
          if (bytes > 1024 * 1024 * 1024) return callback(new Error('TinyTeX archive too large'));
          if (Math.floor(bytes / 10_000_000) > reported) {
            reported = Math.floor(bytes / 10_000_000);
            log(`已下载约 ${Math.floor(bytes / 1_000_000)} MB`);
          }
          callback(null, chunk);
        },
      });
      await pipeline(
        Readable.fromWeb(download.body),
        progress,
        createWriteStream(archive, { flags: resumed ? 'a' : 'w', mode: 0o600 }),
      );
      break;
    } catch (error) {
      if (attempt === 5) throw new Error(`TinyTeX 下载中断：${error.message}。请重新运行安装器。`);
      log(`下载连接中断，正在尝试续传（${attempt}/5）。`);
    }
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  assertDigest(hash.digest('hex'), asset.digest);
}

async function saveEnvironment(texBin, data, env = process.env) {
  const file = environmentFile(env);
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify({ version: 1, texBin, ...data }, null, 2) + '\n', {
    mode: 0o600,
  });
  await rename(temporary, file);
}

export async function inspectEnvironment(toolchain = undefined) {
  const tools = { ...(toolchain || (await detectToolchain(true))) };
  const missing = [];
  for (const key of ['xelatex', 'pdflatex', 'latexmk', 'bibtex', 'biber', 'kpsewhich']) {
    try {
      if (!tools[key]) throw new Error('missing');
      await access(tools[key], process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    } catch {
      missing.push(key);
      delete tools[key];
    }
  }
  if (tools.kpsewhich) {
    for (const file of REQUIRED_FILES) {
      try {
        const result = await runCommand(tools.kpsewhich, [file]);
        if (!result.stdout.trim()) missing.push(file);
      } catch {
        missing.push(file);
      }
    }
  }
  return { tools, engines: availableEngines(tools), missing, ready: missing.length === 0 };
}

async function binDirectory(root) {
  for (const item of await readdir(join(root, 'bin'), { withFileTypes: true })) {
    if (item.isDirectory()) return join(root, 'bin', item.name);
  }
  throw new Error('TinyTeX bin directory missing');
}
function toolsAt(bin) {
  const windows = process.platform === 'win32';
  return Object.fromEntries(
    ['xelatex', 'pdflatex', 'latexmk', 'bibtex', 'biber', 'kpsewhich', 'tlmgr'].map((name) => [
      name,
      join(bin, name + (windows ? (name === 'tlmgr' ? '.bat' : '.exe') : '')),
    ]),
  );
}

export async function verifyTexCompilation(texBin, env = process.env) {
  const tools = toolsAt(texBin);
  const temp = await mkdtemp(join(tmpdir(), 'inleaf-compile-check-'));
  const texEnv = {
    ...env,
    PATH: `${texBin}${process.platform === 'win32' ? ';' : ':'}${env.PATH || ''}`,
  };
  try {
    await writeFile(
      join(temp, 'english.tex'),
      '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}inleaf $a^2+b^2=c^2$.\\end{document}\n',
    );
    await writeFile(
      join(temp, 'chinese.tex'),
      '\\documentclass[UTF8,fontset=fandol]{ctexart}\n\\usepackage{amsmath}\n\\usepackage[backend=biber]{biblatex}\n\\addbibresource{references.bib}\n\\begin{document}中文编译测试：$E=mc^2$\\cite{shannon1948}.\\printbibliography\\end{document}\n',
    );
    await writeFile(
      join(temp, 'references.bib'),
      '@article{shannon1948,author={Claude E. Shannon},title={A Mathematical Theory of Communication},journal={Bell System Technical Journal},year={1948},volume={27},pages={379--423}}\n',
    );
    const options = { cwd: temp, env: texEnv };
    const flags = ['-no-shell-escape', '-interaction=nonstopmode', '-halt-on-error'];
    await runCommand(tools.pdflatex, [...flags, 'english.tex'], options);
    await runCommand(tools.xelatex, [...flags, 'chinese.tex'], options);
    await runCommand(tools.biber, ['chinese'], options);
    await runCommand(tools.xelatex, [...flags, 'chinese.tex'], options);
    await runCommand(tools.xelatex, [...flags, 'chinese.tex'], options);
    for (const file of ['english.pdf', 'chinese.pdf']) {
      const pdf = await readFile(join(temp, file));
      if (pdf.length < 1000 || pdf.subarray(0, 5).toString() !== '%PDF-')
        throw new Error(`${file} compile verification failed`);
    }
    return true;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function configureManaged(installRoot, metadata, env, log) {
  const texBin = await binDirectory(installRoot);
  const tools = toolsAt(texBin);
  const texEnv = {
    ...env,
    PATH: `${texBin}${process.platform === 'win32' ? ';' : ':'}${env.PATH || ''}`,
  };
  log('配置 XeLaTeX、文献工具及中文/数学基础包。首次下载可能需要几分钟。');
  await runCommand(tools.tlmgr, ['update', '--self'], { env: texEnv, stdio: 'inherit' });
  await runCommand(tools.tlmgr, ['postaction', 'install', 'script', 'xetex'], {
    env: texEnv,
    stdio: 'inherit',
  });
  await runCommand(tools.tlmgr, ['install', ...TEX_PACKAGES], { env: texEnv, stdio: 'inherit' });
  const report = await inspectEnvironment(tools);
  if (!report.ready) throw new Error(`LaTeX 验证未通过：${report.missing.join(', ')}`);
  log('验证英文、中文与 Biber 文献编译。');
  await verifyTexCompilation(texBin, env);
  await saveEnvironment(texBin, { managed: true, ...metadata, compilationVerified: true }, env);
  log(`LaTeX 已就绪：${texBin}`);
  return { reused: false, texBin };
}

export async function setupTex({
  forceManaged = false,
  root,
  env = process.env,
  log = console.log,
} = {}) {
  const existing = await inspectEnvironment();
  if (!forceManaged && existing.ready) {
    const texBin = dirname(existing.tools.xelatex);
    log('验证现有 LaTeX 的英文、中文与文献编译。');
    await verifyTexCompilation(texBin, env);
    await saveEnvironment(texBin, { managed: false, compilationVerified: true }, env);
    log(`复用已有 LaTeX：${texBin}`);
    return { reused: true, texBin };
  }
  const installRoot = resolve(root || join(inleafStateDir(env), 'runtime', 'TinyTeX'));
  try {
    await access(installRoot);
    const texBin = await binDirectory(installRoot);
    const report = await inspectEnvironment(toolsAt(texBin));
    if (!report.ready) {
      let metadata;
      try {
        metadata = JSON.parse(await readFile(join(installRoot, '.inleaf-managed.json'), 'utf8'));
      } catch {}
      if (metadata?.source !== 'rstudio/tinytex-releases')
        throw new Error(`安装目录已存在但未就绪：${installRoot}。不会覆盖它。`);
      log('继续完成先前的 inleaf LaTeX 配置。');
      return await configureManaged(installRoot, metadata, env, log);
    }
    await verifyTexCompilation(texBin, env);
    await saveEnvironment(texBin, { managed: true, compilationVerified: true }, env);
    log(`复用 inleaf LaTeX：${texBin}`);
    return { reused: true, texBin };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const musl =
    process.platform === 'linux' && !process.report.getReport().header.glibcVersionRuntime;
  const target = tinytexPlatform(process.platform, process.arch, musl);
  if (process.platform !== 'win32') await runCommand('perl', ['-v']);
  let release;
  try {
    const response = await fetch(
      'https://api.github.com/repos/rstudio/tinytex-releases/releases/latest',
      {
        headers: { 'User-Agent': 'inleaf-installer', Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    release = await response.json();
    selectTinytexAsset(release, target);
  } catch (error) {
    release = JSON.parse(
      await readFile(new URL('../assets/setup/tinytex.json', import.meta.url), 'utf8'),
    );
    log(`版本查询暂不可用（${error.message}），使用安装包内已校验的 ${release.tag_name} 清单。`);
  }
  const asset = selectTinytexAsset(release, target);
  log(`下载 TinyTeX ${release.tag_name}（${target}），SHA-256 校验后安装。`);
  await mkdir(dirname(installRoot), { recursive: true });
  const temporary = await mkdtemp(join(dirname(installRoot), '.inleaf-tex-'));
  let installed = false;
  try {
    const archive = join(temporary, asset.name);
    await downloadTinytex(asset, archive, log);
    log('校验通过，正在解压。');
    if (target === 'windows') await runCommand(archive, ['-y'], { cwd: temporary });
    else await runCommand('tar', ['-xJf', archive, '-C', temporary]);
    const extracted = (await readdir(temporary)).find(
      (name) => name === 'TinyTeX' || name === '.TinyTeX',
    );
    if (!extracted) throw new Error('TinyTeX 解压目录不完整');
    // Re-check before rename so an existing installation is never replaced.
    try {
      await access(installRoot);
      throw new Error(`安装目录已存在：${installRoot}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await rename(join(temporary, extracted), installRoot);
    installed = true;
    const metadata = {
      source: 'rstudio/tinytex-releases',
      release: release.tag_name,
      digest: asset.digest,
    };
    await writeFile(join(installRoot, '.inleaf-managed.json'), JSON.stringify(metadata) + '\n');
    return await configureManaged(installRoot, metadata, env, log);
  } catch (error) {
    if (installed)
      error.message += `\n安装保留在 ${installRoot}，未改动原有 LaTeX。重新运行安装入口可继续配置。`;
    throw error;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
