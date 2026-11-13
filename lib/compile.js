/**
 * Local TeX toolchain discovery, compilation, and log analysis.
 *
 * The Studio never assumes a TeX installation: it resolves latexmk (preferred)
 * or a direct engine from PATH and common TeX Live locations, then reports a
 * structured diagnostic model alongside the full log.
 */

import { execFile, spawn } from 'node:child_process';
import { access, mkdir, readFile, stat, readdir } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import { constants } from 'node:fs';
import { configuredTexBin } from './environment.js';
import { resolveExistingInside, safeTarget } from './project.js';

const run = promisify(execFile);
const ENGINE_NAMES = [
  'latexmk',
  'xelatex',
  'lualatex',
  'pdflatex',
  'tectonic',
  'bibtex',
  'biber',
  'synctex',
  'tlmgr',
  'kpsewhich',
];

let toolchainCache;
let toolchainCachedAt = 0;

async function searchDirectories() {
  const directories = [];
  const configured = await configuredTexBin();
  if (configured) directories.push(configured);
  const envPath = process.env.PATH ?? '';
  for (const entry of envPath.split(process.platform === 'win32' ? ';' : ':')) {
    if (entry.length > 0) directories.push(entry);
  }
  if (process.platform === 'darwin') {
    directories.push('/Library/TeX/texbin', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin');
  } else if (process.platform === 'win32') {
    directories.push(
      'C:\\texlive\\2025\\bin\\windows',
      'C:\\Program Files\\MiKTeX\\miktex\\bin\\x64',
    );
  } else {
    directories.push(
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
      '/usr/local/texlive/2025/bin/x86_64-linux',
    );
  }
  // TinyTeX installed by other tools and TeX Live versions need no shell PATH changes.
  const roots = [join(homedir(), 'Library', 'TinyTeX'), join(homedir(), '.TinyTeX')];
  if (process.platform === 'win32') roots.push(join(process.env.APPDATA || homedir(), 'TinyTeX'));
  for (const root of roots) {
    try {
      for (const item of await readdir(join(root, 'bin'), { withFileTypes: true })) {
        if (item.isDirectory()) directories.push(join(root, 'bin', item.name));
      }
    } catch {}
  }
  if (process.platform !== 'win32') {
    try {
      for (const version of await readdir('/usr/local/texlive')) {
        const bin = join('/usr/local/texlive', version, 'bin');
        try {
          for (const item of await readdir(bin)) directories.push(join(bin, item));
        } catch {}
      }
    } catch {}
  }
  return [...new Set(directories)];
}

async function isExecutable(target) {
  try {
    await access(target, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    const info = await stat(target);
    return info.isFile();
  } catch {
    return false;
  }
}

/** Find the local TeX tools; results are cached briefly so a PATH change is picked up. */
export async function detectToolchain(force = false) {
  if (!force && toolchainCache !== undefined && Date.now() - toolchainCachedAt < 30_000) {
    return toolchainCache;
  }
  const directories = await searchDirectories();
  const toolchain = {};
  for (const name of ENGINE_NAMES) {
    for (const directory of directories) {
      const names =
        process.platform === 'win32' ? [`${name}.exe`, `${name}.bat`, `${name}.cmd`] : [name];
      for (const filename of names) {
        const candidate = join(directory, filename);
        if (await isExecutable(candidate)) {
          toolchain[name] = candidate;
          break;
        }
      }
      if (toolchain[name]) break;
    }
  }
  toolchain.directories = directories;
  toolchain.cachedAt = Date.now();
  toolchainCache = toolchain;
  toolchainCachedAt = Date.now();
  return toolchain;
}

export function availableEngines(toolchain) {
  return ['xelatex', 'lualatex', 'pdflatex', 'tectonic'].filter(
    (engine) => toolchain[engine] !== undefined,
  );
}

function cleanLog(raw) {
  return String(raw ?? '')
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

/** Read the engine selected by a `% !TEX program = ...` magic comment. */
export function magicEngine(text) {
  const match = /^\s*%\s*!TEX\s+(?:program|TS-program)\s*=\s*(\w+)/im.exec(String(text ?? ''));
  if (match === null) return undefined;
  const name = match[1].toLowerCase();
  return ['xelatex', 'lualatex', 'pdflatex', 'latex'].includes(name) ? name : undefined;
}

export function resolveEngine(requested, magic, toolchain) {
  const candidates = [requested, magic].filter(
    (engine) => typeof engine === 'string' && engine.length > 0,
  );
  for (const candidate of candidates) {
    if (candidate === 'auto' || candidate === 'latexmk') continue;
    if (!['xelatex', 'lualatex', 'pdflatex', 'tectonic'].includes(candidate))
      throw new Error('Unsupported TeX engine');
    if (candidate === requested && !toolchain[candidate])
      throw new Error(`未找到所选引擎 ${candidate}`);
    if (toolchain[candidate] !== undefined) return candidate;
  }
  if (toolchain.xelatex !== undefined) return 'xelatex';
  if (toolchain.lualatex !== undefined) return 'lualatex';
  if (toolchain.pdflatex !== undefined) return 'pdflatex';
  if (toolchain.tectonic !== undefined) return 'tectonic';
  return undefined;
}

function normalizeFile(value) {
  return String(value ?? '')
    .replace(/^\.\//, '')
    .replace(/^"(.*)"$/, '$1');
}

/**
 * Turn a TeX log into clickable diagnostics.
 * @returns {{errors: Array, warnings: Array}}
 */
export function parseLog(log, root) {
  const errors = [];
  const warnings = [];
  const seen = new Set();
  const lines = cleanLog(log).split('\n');
  let currentFile;
  let lastError;

  const push = (bucket, item) => {
    const key = `${item.severity}|${item.file ?? ''}|${item.line ?? ''}|${item.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    bucket.push(item);
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const fileLine = /^(.+?):(\d+):\s*(.*)$/.exec(line);
    if (fileLine !== null && /\.(tex|ltx|sty|cls|bib|bst|def|cfg|bbx|cbx)\b/i.test(fileLine[1])) {
      let file = normalizeFile(fileLine[1].trim());
      if (root && file.startsWith(root)) file = relative(root, file).replace(/\\/g, '/');
      const message = fileLine[3].trim();
      const isError = /error|undefined control|missing|not found|emergency/i.test(message);
      if (isError) {
        currentFile = file;
        lastError = { file, line: Number(fileLine[2]), message, severity: 'error' };
        push(errors, lastError);
      } else if (/warning|overfull|underfull|missing character/i.test(message)) {
        push(warnings, { file, line: Number(fileLine[2]), message, severity: 'warning' });
      }
      continue;
    }

    if (/^!\s+/.test(line)) {
      const message = line.replace(/^!\s+/, '').trim();
      let lineNumber;
      for (let lookahead = 1; lookahead <= 4; lookahead++) {
        const candidate = lines[index + lookahead];
        const match = candidate === undefined ? null : /^l\.(\d+)/.exec(candidate);
        if (match !== null) {
          lineNumber = Number(match[1]);
          break;
        }
      }
      lastError = {
        file: currentFile,
        line: lineNumber,
        message,
        severity: /warning/i.test(message) ? 'warning' : 'error',
      };
      push(lastError.severity === 'warning' ? warnings : errors, lastError);
      continue;
    }

    if (/^l\.(\d+)/.test(line) && lastError !== undefined && lastError.line === undefined) {
      lastError.line = Number(/^l\.(\d+)/.exec(line)[1]);
      continue;
    }

    const warning = /^(?:LaTeX|Package|Class)\s+(?:.+\s)?Warning:\s*(.*)$/.exec(line);
    if (warning !== null) {
      const message = warning[1].trim();
      const inputLine = /input line (\d+)/.exec(message);
      push(warnings, {
        file: currentFile,
        line: inputLine === null ? undefined : Number(inputLine[1]),
        message,
        severity: 'warning',
      });
      continue;
    }

    const overfull =
      /^(Overfull|Underfull)\s+\\[hv]box.*?(?:at lines?|detected at line)\s+(\d+)/.exec(line);
    if (overfull !== null) {
      push(warnings, {
        file: currentFile,
        line: Number(overfull[2]),
        message: line.trim().slice(0, 240),
        severity: 'warning',
      });
    }
  }

  for (const diagnostic of [...errors, ...warnings]) {
    if (diagnostic.file !== undefined && root !== undefined) {
      diagnostic.path = diagnostic.file.replace(/\\/g, '/').replace(/^\.\//, '');
    }
  }
  return {
    errors: errors.slice(0, 200),
    warnings: warnings.slice(0, 300),
  };
}

async function readLogFile(root, mainFile) {
  const base = basename(mainFile).replace(/\.(tex|ltx)$/i, '');
  for (const candidate of [join('.inleaf', 'build', `${base}.log`)]) {
    try {
      const info = await stat(join(root, candidate));
      if (info.size > 4 * 1024 * 1024) {
        const handle = await readFile(join(root, candidate), 'utf8');
        return { log: handle.slice(-2_000_000), truncated: true };
      }
      return { log: await readFile(join(root, candidate), 'utf8'), truncated: false };
    } catch {
      // Try the next location.
    }
  }
  return undefined;
}

function engineFlag(engine) {
  if (engine === 'xelatex') return ['-xelatex'];
  if (engine === 'lualatex') return ['-lualatex'];
  return ['-pdf'];
}

async function runCommand(command, args, options) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '',
      stderr = '',
      timedOut = false,
      escalation;
    const stop = (signal) => {
      try {
        if (process.platform === 'win32') child.kill(signal);
        else process.kill(-child.pid, signal);
      } catch {}
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      stop('SIGTERM');
      escalation = setTimeout(() => stop('SIGKILL'), 600);
    }, options.timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout = (stdout + chunk).slice(-4_000_000);
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-1_000_000);
    });
    child.on('error', (error) => {
      stderr += error.message;
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      clearTimeout(escalation);
      resolve({ exitCode: code ?? 1, stdout, stderr, timedOut });
    });
  });
}

/**
 * Compile one project with the local toolchain.
 * @returns {Promise<object>} compile result with structured diagnostics.
 */
export async function compileProject(options) {
  const { root, mainFile, requestedEngine, timeoutMs = 180_000 } = options;
  const toolchain = await detectToolchain();
  if (!/\.(tex|ltx)$/i.test(mainFile)) throw new Error('Main document must be a TeX file');
  const mainPath = await resolveExistingInside(root, mainFile);
  await safeTarget(root, '.inleaf/build');
  const mainBase = basename(mainFile).replace(/\.(tex|ltx)$/i, '');
  const buildDir = join(root, '.inleaf', 'build');
  await mkdir(buildDir, { recursive: true });
  const pdfPath = join(buildDir, `${mainBase}.pdf`);
  const started = Date.now();
  let magic;
  try {
    magic = magicEngine((await readFile(mainPath, 'utf8')).slice(0, 4096));
  } catch {
    throw new Error(`Cannot read the main file: ${mainFile}`);
  }
  const engine = resolveEngine(requestedEngine, magic, toolchain);
  if (engine === undefined) {
    throw new Error(
      '未找到 LaTeX 环境。请在 inleaf 安装目录运行 npm run setup:tex，自动配置 TinyTeX 后重试；也可以安装 TeX Live / MacTeX。',
    );
  }

  const env = {
    ...process.env,
    openout_any: 'p',
    PATH: [...new Set([...(toolchain.directories ?? []), process.env.PATH ?? ''])].join(
      process.platform === 'win32' ? ';' : ':',
    ),
  };
  const commands = [];
  let exitCode = 0;
  let timedOut = false;
  let stdout = '';
  let stderr = '';

  const capture = (result) => {
    stdout += result.stdout;
    stderr += result.stderr;
    if (result.exitCode !== 0) exitCode = result.exitCode;
    timedOut = timedOut || result.timedOut;
  };

  if (toolchain.latexmk !== undefined && engine !== 'tectonic') {
    const args = [
      '-norc',
      '-no-shell-escape',
      '-outdir=.inleaf/build',
      '-halt-on-error',
      ...engineFlag(engine),
      '-interaction=nonstopmode',
      '-file-line-error',
      '-synctex=1',
      '-recorder',
      mainFile,
    ];
    commands.push(`latexmk ${args.join(' ')}`);
    capture(await runCommand(toolchain.latexmk, args, { cwd: root, env, timeoutMs }));
  } else if (engine === 'tectonic' && toolchain.tectonic !== undefined) {
    const args = ['--keep-logs', '--synctex', '--outdir', buildDir, mainFile];
    commands.push(`tectonic ${args.join(' ')}`);
    capture(await runCommand(toolchain.tectonic, args, { cwd: root, env, timeoutMs }));
  } else {
    const executable = toolchain[engine];
    if (executable === undefined) throw new Error(`The ${engine} executable is not available`);
    const args = [
      '-no-shell-escape',
      '-halt-on-error',
      '-output-directory=.inleaf/build',
      '-interaction=nonstopmode',
      '-file-line-error',
      '-synctex=1',
      mainFile,
    ];
    commands.push(`${engine} ${args.join(' ')}`);
    capture(await runCommand(executable, args, { cwd: root, env, timeoutMs }));
    const auxPath = join(buildDir, `${mainBase}.aux`);
    let aux = '';
    try {
      aux = await readFile(auxPath, 'utf8');
    } catch {
      // An aux file is optional on a first failing run.
    }
    let hasBcf = false;
    try {
      hasBcf = (await stat(join(buildDir, `${mainBase}.bcf`))).isFile();
    } catch {}
    if (exitCode === 0 && !timedOut) {
      if (hasBcf) {
        if (!toolchain.biber) throw new Error('This project needs biber, but it is not installed');
        commands.push(`biber ${mainBase}`);
        capture(
          await runCommand(toolchain.biber, [mainBase], {
            cwd: buildDir,
            env: { ...env, BIBINPUTS: root + '//' },
            timeoutMs,
          }),
        );
      } else if (/\\bibdata\{/.test(aux)) {
        if (!toolchain.bibtex)
          throw new Error('This project needs bibtex, but it is not installed');
        commands.push(`bibtex ${mainBase}`);
        capture(
          await runCommand(toolchain.bibtex, [mainBase], {
            cwd: buildDir,
            env: { ...env, BIBINPUTS: root + '//' },
            timeoutMs,
          }),
        );
      }
      // ACL review line numbers need a fourth TeX pass after bibliography insertion.
      // See acl-org/acl-style-files#75; latexmk handles this above when available.
      for (let pass = 2; pass <= 4 && !timedOut && exitCode === 0; pass++) {
        commands.push(`${engine} ${args.join(' ')} (pass ${pass})`);
        capture(
          await runCommand(executable, args, {
            cwd: root,
            env,
            timeoutMs: Math.max(1, timeoutMs - (Date.now() - started)),
          }),
        );
      }
    }
  }

  await new Promise((resolveDelay) => setTimeout(resolveDelay, 60));
  const logFile = await readLogFile(root, mainFile);
  const log = cleanLog(logFile?.log ?? `${stdout}\n${stderr}`);
  const diagnostics = parseLog(log, root);
  let pdf;
  try {
    const info = await stat(pdfPath);
    if (info.isFile() && info.size > 0)
      pdf = { path: pdfPath, size: info.size, mtimeMs: info.mtimeMs };
  } catch {
    pdf = undefined;
  }
  const ok = exitCode === 0 && pdf !== undefined && !timedOut;
  if (!ok && diagnostics.errors.length === 0)
    diagnostics.errors.push({
      path: mainFile,
      message: timedOut
        ? '编译超时，已终止工具链进程'
        : stderr.slice(-1000) || '编译没有生成有效 PDF',
      severity: 'error',
    });
  return {
    ok,
    exitCode,
    timedOut,
    engine,
    commands,
    durationMs: Date.now() - started,
    log: log.length > 500_000 ? log.slice(-500_000) : log,
    logTruncated: log.length > 500_000 || logFile?.truncated === true,
    errors: diagnostics.errors,
    warnings: diagnostics.warnings,
    pdf,
    pdfFile: pdf === undefined ? undefined : `.inleaf/build/${mainBase}.pdf`,
    toolchain: {
      latexmk: toolchain.latexmk,
      engines: availableEngines(toolchain),
    },
  };
}
