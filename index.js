import { createAgentChat } from './lib/agent-chat.js';
import { renderPdfPages, isSupportedImagePath, readImageDataUrl } from './lib/pdf-inspect.js';
import { moveToSystemTrash } from './lib/system-trash.js';
import { verifyCitation } from './lib/citations.js';
import { createCitationWeb } from './lib/citation-web.js';
import { createOverleafBridge } from './lib/overleaf.js';
import { projectName, projectZipName, nameFromZip } from './lib/names.js';
/**
 * inleaf — Host half.
 *
 * Owns the local project registry, safe file operations, the TeX toolchain,
 * Overleaf ZIP exchange, reviewable AI proposals, and the `inleaf` agent
 * tool. The browser half is a thin view over the HTTP routes registered here.
 */

import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  projectSymbols,
  searchProject,
  listBackups,
  blankTemplate,
  chineseTemplate,
} from './lib/writing.js';
import { randomUUID } from 'node:crypto';
import { diffLines, applyHunks, unifiedDiff } from './lib/diff.js';
import { createZip, readZip } from './lib/zip.js';
import {
  ProjectRegistry,
  backupProject,
  cleanRelativePath,
  collectPublishFiles,
  detectMainFile,
  loadPublishedBaseline,
  pathExists,
  projectIdFor,
  readProjectBuffer,
  readProjectFile,
  readProjectSettings,
  resolveExistingInside,
  resolveInside,
  scanProject,
  sha256,
  snapshotPublished,
  copyProjectEntry,
  writeProjectFile,
  writeProjectSettings,
  assertEditablePath,
  safeTarget,
} from './lib/project.js';
import { availableEngines, compileProject, detectToolchain } from './lib/compile.js';
import { ProposalStore, materializeEdits, proposeWithModel, publicProposal } from './lib/ai.js';

import {
  applyTransaction,
  currentBytes,
  hash,
  projectMutex,
  recoverTransactions,
} from './lib/transaction.js';
import { mergeText } from './lib/merge.js';
import { publishExclusions } from './lib/zip.js';

const API_PATH = '/plugins/dsh-inleaf/api';
const PDF_PATH = '/plugins/dsh-inleaf/pdf';
const ZIP_PATH = '/plugins/dsh-inleaf/zip';
const RAW_PATH = '/plugins/dsh-inleaf/raw';
const runFile = promisify(execFile);
const ASSET_DIR = fileURLToPath(new URL('./web/', import.meta.url));
const VERSION = '0.8.6';

const DEFAULT_CONFIG = {
  compileTimeoutMs: 180_000,
  maxFileBytes: 2 * 1024 * 1024,
  editorMaxFileBytes: 0,
  aiContextChars: 110_000,
  aiTimeoutMs: 120_000,
};

function json(res, status, value) {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  });
  res.end(body);
}

function fail(res, error) {
  const message = error instanceof Error ? error.message : String(error);
  json(res, 400, { ok: false, error: { message } });
}

function sameOrigin(request) {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  const host = request.headers.host;
  return origin === `http://${host}` || origin === `https://${host}`;
}

async function readBody(request, limit) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > limit) throw new Error('Request body is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function decodeBase64(value) {
  if (typeof value !== 'string' || value.length === 0) throw new Error('ZIP data is required');
  const normalized = value.includes(',') ? value.slice(value.indexOf(',') + 1) : value;
  return Buffer.from(normalized, 'base64');
}

function projectView(record, settings = {}) {
  return {
    id: record.id,
    name: record.name,
    path: record.path,
    mainFile: record.mainFile ?? null,
    engine: record.engine ?? 'auto',
    createdAt: record.createdAt ?? null,
    lastOpenedAt: record.lastOpenedAt ?? null,
    publishedAt: settings.publishedAt ?? null,
    baselineId: settings.baselineId ?? null,
  };
}

function commentNote(thread) {
  const messages = Array.isArray(thread?.messages) ? thread.messages : [];
  const text =
    typeof thread?.text === 'string'
      ? thread.text
      : messages
          .map((message) => String(message?.text || ''))
          .filter(Boolean)
          .join('\n\n');
  return {
    id: String(thread.id),
    anchor: thread.anchor ?? null,
    text,
    createdAt: thread.createdAt || messages[0]?.createdAt || new Date(0).toISOString(),
  };
}

function formatDiagnostics(result) {
  const lines = [];
  for (const error of result.errors ?? []) {
    lines.push(
      `ERROR ${error.path ?? error.file ?? '?'}${error.line === undefined ? '' : `:${error.line}`} — ${error.message}`,
    );
  }
  for (const warning of (result.warnings ?? []).slice(0, 8)) {
    lines.push(
      `WARNING ${warning.path ?? warning.file ?? '?'}${warning.line === undefined ? '' : `:${warning.line}`} — ${warning.message}`,
    );
  }
  if (lines.length === 0)
    lines.push(
      result.ok
        ? 'Compilation succeeded with no diagnostics.'
        : 'Compilation failed without a parsed diagnostic.',
    );
  return lines.join('\n');
}

export function apply(ctx, rawConfig = {}, dependencies = {}) {
  const config = { ...DEFAULT_CONFIG, ...rawConfig };
  const registry = new ProjectRegistry();
  const proposals = new ProposalStore();
  const aiRuns = new Map();
  const citationRuns = new Map();
  const imports = new Map();
  const exports = new Map();
  ctx.effect(() => () => {
    for (const entry of exports.values()) entry.bridge?.close();
  });
  const locked = projectMutex();
  const lastCompile = new Map();
  const compileLocks = new Map();
  let connection;
  let llm = dependencies.llm;
  let web;
  let credentials;
  ctx.inject(['credentials'], (child) =>
    child.effect(() => {
      credentials = child.credentials;
      return () => {
        credentials = undefined;
      };
    }),
  );
  const citationKey = async () =>
    (await credentials?.resolve('DEEPSEEK_API_KEY'))?.value ||
    ctx.get?.('launchEnvironment')?.get('DEEPSEEK_API_KEY')?.value ||
    process.env.DEEPSEEK_API_KEY;
  const citationWeb = createCitationWeb({
    getWeb: () => web,
    getKey: citationKey,
  });
  ctx.inject(['web'], (child) =>
    child.effect(() => {
      web = child.web;
      return () => {
        web = undefined;
      };
    }),
  );
  let agents;
  let sessions;
  let workspaceRegistry;
  const chatSessions = new Map();
  const agentChat =
    dependencies.chat ||
    createAgentChat({
      getAgents: () => agents,
      getSession: () => sessions,
      getModel: (params) => selectedModel(params),
      readSessionTitles: async (project) =>
        (await readProjectSettings(project.path)).chatSessionTitles || {},
      writeSessionTitle: async (project, id, title) => {
        const settings = await readProjectSettings(project.path);
        if (!settings.chatSessionTitles?.[id])
          await writeProjectSettings(project.path, {
            ...settings,
            chatSessionTitles: { ...settings.chatSessionTitles, [id]: title },
          });
      },
      readSessionIds: async (project) =>
        (await readProjectSettings(project.path)).chatSessionIds || [],
      readSessionId: async (project) => (await readProjectSettings(project.path)).chatSessionId,
      writeSessionId: async (project, sessionId) => {
        const settings = await readProjectSettings(project.path);
        await writeProjectSettings(project.path, {
          ...settings,
          chatSessionId: sessionId,
          chatSessionIds: [
            ...new Set(
              [sessionId, settings.chatSessionId, ...(settings.chatSessionIds || [])].filter(
                Boolean,
              ),
            ),
          ],
        });
      },
      onSession: (sessionId, projectId) => chatSessions.set(sessionId, projectId),
    });
  ctx.effect(() => () => agentChat.dispose());
  ctx.effect(() => {
    let active = true;
    registry
      .list()
      .then(async (projects) => {
        for (const project of projects) {
          const settings = await readProjectSettings(project.path).catch(() => ({}));
          if (active)
            for (const id of [settings.chatSessionId, ...(settings.chatSessionIds || [])].filter(
              Boolean,
            ))
              chatSessions.set(id, project.id);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  });
  ctx.inject(['tools'], (child) =>
    child.effect(() => {
      if (typeof child.tools.guard !== 'function') return () => {};
      return child.tools.guard((execution) => {
        const sessionId = execution.agent?.id;
        if (!sessionId || !chatSessions.has(sessionId)) return undefined;
        if (['inleaf', 'web_search', 'web_fetch'].includes(execution.name)) return undefined;
        return '这是 inleaf 论文对话会话，只允许读取论文、编译、提交 Diff 和检索来源；修改需由人在工作台审阅。';
      });
    }),
  );
  ctx.inject(['sessions'], (child) =>
    child.effect(() => {
      sessions = child.sessions;
      return () => {
        sessions = undefined;
      };
    }),
  );
  ctx.inject(['workspaceRegistry'], (child) =>
    child.effect(() => {
      workspaceRegistry = child.workspaceRegistry;
      return () => {
        workspaceRegistry = undefined;
      };
    }),
  );
  let defaultModel;
  ctx.inject(['llm'], (child) =>
    child.effect(() => {
      llm = child.llm;
      return () => {
        llm = undefined;
      };
    }),
  );
  ctx.inject(['agents'], (child) =>
    child.effect(() => {
      agents = child.agents;
      return () => {
        agents = undefined;
      };
    }),
  );
  ctx.inject(['agentDefaultModel'], (child) =>
    child.effect(() => {
      defaultModel = child.agentDefaultModel;
      return () => {
        defaultModel = undefined;
      };
    }),
  );

  ctx.inject(['connection'], (connectionCtx) => {
    connection = connectionCtx.connection;
  });

  const admission = (request) => {
    if (!sameOrigin(request)) return 403;
    try {
      if (!connection?.requestRejection) return 401;
      return connection.requestRejection(request);
    } catch {
      return 401;
    }
  };

  async function loadProject(id) {
    const record = await registry.get(id);
    if (record === undefined) throw new Error('Project not found. Open the folder again.');
    await safeTarget(record.path, '.inleaf');
    await recoverTransactions(record.path);
    if (!(await pathExists(record.path)))
      throw new Error('The project folder is no longer available');
    return record;
  }

  async function loadProjectSettings(record) {
    return readProjectSettings(record.path);
  }

  async function openProject(inputPath) {
    if (typeof inputPath !== 'string' || inputPath.trim().length === 0)
      throw new Error('Choose a project folder first');
    const real = await realpath(inputPath.trim());
    const info = await stat(real);
    if (!info.isDirectory()) throw new Error('The selected path is not a folder');
    await safeTarget(real, '.inleaf');
    await recoverTransactions(real);
    const settings = await readProjectSettings(real);
    const scanned = await scanProject(real, settings.mainFile);
    const mainFile = detectMainFile(scanned.files, settings.mainFile);
    const id = projectIdFor(real);
    const record = await registry.upsert({
      id,
      path: real,
      name:
        typeof settings.name === 'string' && settings.name.length > 0
          ? settings.name
          : basename(real),
      mainFile,
      engine: settings.engine ?? 'auto',
      createdAt: settings.createdAt ?? Date.now(),
      lastOpenedAt: Date.now(),
    });
    if (mainFile === undefined) {
      await writeProjectSettings(real, {
        ...settings,
        mainFile: undefined,
        engine: record.engine ?? 'auto',
        createdAt: record.createdAt,
      });
    }
    return {
      project: projectView(record, settings),
      tree: scanned,
      settings,
    };
  }

  async function resolveProjectPdfFile(record, settings = {}) {
    const candidates = [
      lastCompile.get(record.id)?.pdfFile,
      settings.lastCompile?.pdfFile,
      record.mainFile ? record.mainFile.replace(/\.[^.]+$/, '.pdf') : undefined,
    ];
    for (const candidate of candidates) {
      if (!candidate) continue;
      try {
        const target = resolveInside(record.path, candidate);
        if ((await stat(target)).isFile()) return candidate;
      } catch {}
    }
    return undefined;
  }

  async function projectPayload(record) {
    const settings = await readProjectSettings(record.path);
    const pdfFile = await resolveProjectPdfFile(record, settings);
    let pdfMtimeMs = null;
    if (pdfFile) {
      try {
        pdfMtimeMs = (await stat(resolveInside(record.path, pdfFile))).mtimeMs;
      } catch {}
    }
    return {
      project: projectView(record, settings),
      tree: await scanProject(record.path, record.mainFile),
      settings,
      pdfMtimeMs,
    };
  }

  async function capabilities(sessionId) {
    const toolchain = await detectToolchain();
    const selection =
      agents?.get?.(sessionId)?.model?.current?.() ??
      defaultModel?.currentSelection?.() ??
      llm?.defaultSelection?.();
    return {
      engines: availableEngines(toolchain),
      folderPicker: !!dependencies.pickDirectory,
      latexmk: toolchain.latexmk ?? null,
      tectonic: toolchain.tectonic ?? null,
      llm: llm !== undefined,
      agent: agents !== undefined || !!dependencies.chat,
      assistant: config.assistant || 'dsh',
      citationSearch: typeof web?.search === 'function' || !!dependencies.citationWeb,
      model: selection === undefined ? null : `${selection.provider}/${selection.model}`,
    };
  }

  async function selectedModel(params) {
    if (!params.model)
      return (
        agents?.get?.(params.sessionId)?.model?.current?.() ??
        defaultModel?.currentSelection?.() ??
        llm?.defaultSelection?.()
      );
    const { provider, model, reasoningEffort } = params.model;
    if (typeof provider !== 'string' || typeof model !== 'string' || !provider || !model)
      throw new Error('请选择可用的模型');
    if (!llm?.resolveModelInfo) throw new Error('模型服务不可用');
    const info = await llm.resolveModelInfo(provider, model);
    if (reasoningEffort && !info.reasoning?.efforts.some((item) => item.id === reasoningEffort))
      throw new Error('此模型不支持所选推理等级');
    return { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) };
  }

  async function compileFor(record, requestedEngine) {
    if (typeof record.mainFile !== 'string' || record.mainFile.length === 0) {
      throw new Error('Choose a main .tex file before compiling');
    }
    if (compileLocks.has(record.id))
      throw new Error('A compile is already running for this project');
    const promise = (async () => {
      const result = await compileProject({
        root: record.path,
        mainFile: record.mainFile,
        requestedEngine: requestedEngine ?? record.engine,
        timeoutMs: config.compileTimeoutMs,
      });
      lastCompile.set(record.id, result);
      const settings = await readProjectSettings(record.path);
      const summary = {
        at: Date.now(),
        ok: result.ok,
        engine: result.engine,
        durationMs: result.durationMs,
        pdfFile: result.pdfFile,
        errors: result.errors,
        warnings: result.warnings.slice(0, 40),
      };
      await writeProjectSettings(record.path, { ...settings, lastCompile: summary });
      try {
        await mkdir(join(record.path, '.inleaf'), { recursive: true });
        await writeFile(join(record.path, '.inleaf', 'last-compile.log'), result.log);
      } catch {
        // A log that cannot be persisted is still returned to the UI.
      }
      return {
        ...result,
        at: summary.at,
        pdfPath: undefined,
        pdfUrl:
          result.pdf === undefined
            ? undefined
            : `${PDF_PATH}?id=${encodeURIComponent(record.id)}&v=${result.pdf.mtimeMs}`,
      };
    })();
    compileLocks.set(record.id, promise);
    try {
      return await promise;
    } finally {
      compileLocks.delete(record.id);
    }
  }

  async function zipEntriesFor(record) {
    const { included, excluded } = await collectPublishFiles(record.path, record.mainFile);
    const entries = [];
    let total = 0;
    for (const file of included) {
      if (file.size > 24 * 1024 * 1024) throw new Error(`文件超过 ZIP 限额 ${file.path}`);
      total += file.size;
      if (total > 80 * 1024 * 1024)
        throw new Error('The project is too large to package (over 80 MB)');
      entries.push({
        path: file.path,
        data: (await readProjectBuffer(record.path, file.path)).buffer,
      });
    }
    return { entries, included, excluded, total };
  }

  async function scanImport(record, buffer, name, recovery = false) {
    const suggestedName = recovery ? null : nameFromZip(name);
    let entries = readZip(buffer);
    for (const entry of entries) assertEditablePath(entry.path);
    const top = entries[0]?.path.split('/')[0];
    if (
      top &&
      entries.every((entry) => entry.path.startsWith(top + '/')) &&
      !entries.some((entry) => entry.path === record.mainFile)
    ) {
      entries = entries.map((entry) => ({ ...entry, path: entry.path.slice(top.length + 1) }));
    }
    if (entries.length === 0) throw new Error('The ZIP contains no files');
    const remote = new Map(entries.map((entry) => [entry.path, entry.data]));
    const baseline = recovery ? undefined : await loadPublishedBaseline(record.path);
    const scanned = await scanProject(record.path, record.mainFile);
    const local = new Map();
    for (const file of scanned.files) {
      if (file.size > 24 * 1024 * 1024) continue;
      try {
        const read = await readProjectBuffer(record.path, file.path);
        local.set(file.path, read.buffer);
      } catch {
        // A file that disappeared during the scan is simply absent from the comparison.
      }
    }
    const paths = new Set([...remote.keys(), ...local.keys(), ...(baseline?.files.keys() ?? [])]);
    const changes = [];
    const summary = { added: 0, modified: 0, deleted: 0, conflict: 0, merged: 0 };
    for (const path of [...paths].sort()) {
      if (publishExclusions(path, record.mainFile) !== undefined) continue;
      const localBuffer = local.get(path);
      const remoteBuffer = remote.get(path);
      const baseEntry = baseline?.files.get(path);
      const localHash = localBuffer === undefined ? null : sha256(localBuffer);
      const remoteHash = remoteBuffer === undefined ? null : sha256(remoteBuffer);
      if (localHash === remoteHash) continue;
      const baseHash = baseEntry?.sha256 ?? null;
      let status;
      let localChanged = false;
      let remoteChanged = false;
      if (baseHash === null) {
        if (remoteHash === null) continue;
        if (localHash === null) status = 'added';
        else status = 'conflict';
      } else {
        localChanged = localHash !== baseHash;
        remoteChanged = remoteHash !== baseHash;
        if (!localChanged && !remoteChanged) continue;
        if (!localChanged && remoteChanged) status = remoteHash === null ? 'deleted' : 'modified';
        else if (localChanged && !remoteChanged) continue;
        else status = 'conflict';
      }
      let merged;
      if (
        status === 'conflict' &&
        baseEntry &&
        localBuffer &&
        remoteBuffer &&
        ![baseEntry.buffer, localBuffer, remoteBuffer].some(
          (value) => value.includes(0) || value.toString('utf8').includes('\uFFFD'),
        )
      ) {
        merged = mergeText(
          baseEntry.text,
          localBuffer.toString('utf8'),
          remoteBuffer.toString('utf8'),
        );
        if (merged !== null) status = 'merged';
      }
      if (status === 'merged') summary.merged++;
      else if (status === 'added') summary.added++;
      else if (status === 'modified') summary.modified++;
      else if (status === 'deleted') summary.deleted++;
      else summary.conflict++;
      const text = (bufferValue) => {
        if (bufferValue === undefined) return '';
        const sample = bufferValue.subarray(0, 8192);
        if (sample.includes(0) || bufferValue.toString('utf8').includes('\uFFFD')) return undefined;
        return bufferValue.toString('utf8');
      };
      const localText = text(localBuffer);
      const remoteText = status === 'merged' ? merged : text(remoteBuffer);
      const binary = localText === undefined || remoteText === undefined;
      const diff = binary ? undefined : unifiedDiff(localText ?? '', remoteText ?? '');
      changes.push({
        path,
        status,
        expectedHash: localHash,
        baseText: baseEntry?.text,
        localText,
        remoteText: text(remoteBuffer),
        mergedText: merged,
        conflict: status === 'conflict',
        localChanged,
        remoteChanged,
        localSize: localBuffer?.length ?? 0,
        remoteSize: remoteBuffer?.length ?? 0,
        binary,
        diff,
        additions: binary ? 0 : diffLines(localText ?? '', remoteText ?? '').additions,
        deletions: binary ? 0 : diffLines(localText ?? '', remoteText ?? '').deletions,
      });
    }
    const importId = randomUUID();
    imports.set(importId, {
      projectId: record.id,
      createdAt: Date.now(),
      remote,
      changes,
      name,
      suggestedName,
      originalName: record.name,
    });
    for (const [id, entry] of imports) {
      if (Date.now() - entry.createdAt > 30 * 60 * 1000) imports.delete(id);
    }
    return {
      importId,
      name,
      extraZipSuffix:
        suggestedName === `${record.name}_zip`
          ? '_zip'
          : suggestedName === `${record.name}.zip`
            ? '.zip'
            : null,
      nameChange:
        suggestedName && suggestedName !== record.name
          ? { current: record.name, incoming: suggestedName, source: 'zip-filename' }
          : null,
      summary,
      hasBaseline: baseline !== undefined,
      baselineAt: baseline?.createdAt,
      changes,
    };
  }

  async function applyImport(record, params) {
    const entry = imports.get(params.importId);
    if (!entry || entry.projectId !== record.id || Date.now() - entry.createdAt > 30 * 60 * 1000)
      throw new Error('导入已过期，请重新扫描 ZIP');
    if (!Array.isArray(params.choices)) throw new Error('请选择需要应用的文件');
    const nextName = params.adoptName === true ? entry.suggestedName : null;
    if (params.adoptName === true && !nextName) throw new Error('此导入没有可同步的项目名称');
    if (nextName) {
      const settings = await readProjectSettings(record.path);
      if ((settings.name || record.name) !== entry.originalName)
        throw new Error('预览后项目名称已变化，请重新扫描 ZIP');
    }
    const decisions = new Map(params.choices.map((choice) => [choice.path, choice]));
    const changes = [];
    for (const change of entry.changes) {
      const choice = decisions.get(change.path);
      if (!choice || choice.action === 'keep-local') continue;
      if (!['take-remote', 'merge', 'manual'].includes(choice.action))
        throw new Error('Unknown merge action');
      let bytes = entry.remote.get(change.path) ?? null;
      if (choice.action === 'merge') {
        if (change.status !== 'merged')
          throw new Error('This file needs manual conflict resolution');
        bytes = Buffer.from(change.mergedText);
      }
      if (choice.action === 'manual') {
        if (change.binary || typeof choice.content !== 'string')
          throw new Error('Manual merge requires text');
        bytes = Buffer.from(choice.content);
      }
      changes.push({ path: change.path, expectedHash: change.expectedHash, bytes });
    }
    const nameOnlyBackup =
      nextName && !changes.length
        ? await backupProject(record.path, record.mainFile, 'import-name')
        : null;
    const result = await applyTransaction(record.path, record.mainFile, changes, 'import');
    if (nameOnlyBackup) result.backup = nameOnlyBackup;
    let nameWarning = null;
    if (nextName) {
      try {
        const settings = await readProjectSettings(record.path);
        await writeProjectSettings(record.path, { ...settings, name: nextName });
        record.name = nextName;
      } catch (error) {
        nameWarning = `文件导入已完成，项目名称更新失败：${bodyError(error)}`;
      }
    }
    imports.delete(params.importId);
    const tree = await scanProject(record.path, record.mainFile);
    record.mainFile = detectMainFile(tree.files, record.mainFile);
    await registry.upsert(record);
    return {
      ...result,
      nameWarning,
      deleted: changes.filter((change) => change.bytes === null).map((change) => change.path),
      tree,
      project: projectView(record),
    };
  }

  async function applyProposalToProject(proposal, selections) {
    const record = await loadProject(proposal.projectId);
    if (!Array.isArray(selections) || selections.length === 0)
      throw new Error('请选择需要应用的修改');
    const requested = new Map(selections.map((selection) => [selection.path, selection.hunks]));
    const changes = [];
    for (const file of proposal.files) {
      const hunks = requested.get(file.path);
      if (!Array.isArray(hunks) || hunks.length === 0) continue;
      const current = await currentBytes(record.path, file.path);
      if (hash(current) !== file.baseHash)
        throw new Error(`文件已变化，请重新生成建议 ${file.path}`);
      const next = applyHunks(current?.toString('utf8') ?? '', file.targetText, hunks);
      changes.push({ path: file.path, expectedHash: file.baseHash, bytes: Buffer.from(next) });
    }
    const result = await applyTransaction(record.path, record.mainFile, changes, 'ai-apply');
    // Keep unapplied hunks available against the newly accepted base.
    for (const change of changes) {
      const file = proposal.files.find((file) => file.path === change.path);
      file.baseText = change.bytes.toString('utf8');
      file.baseHash = hash(change.bytes);
      Object.assign(file, diffLines(file.baseText, file.targetText));
    }
    proposal.files = proposal.files.filter((file) => file.hunks.length > 0);
    if (proposal.files.length === 0) proposals.remove(proposal.id);
    return {
      ...result,
      backupId: result.backup ? basename(result.backup.path) : null,
      conflicts: [],
      remaining: proposal.files.length ? publicProposal(proposal) : null,
    };
  }

  async function dispatch(action, params) {
    switch (action) {
      case 'symbols': {
        const record = await loadProject(params.id);
        return projectSymbols(record.path, record.mainFile);
      }
      case 'search': {
        const record = await loadProject(params.id);
        return searchProject(record.path, record.mainFile, params.query);
      }
      case 'createProject': {
        const parent = await realpath(String(params.path));
        const name = String(params.name ?? '').trim();
        if (
          !name ||
          name.includes('/') ||
          name.includes('\\') ||
          name === '.' ||
          name === '..' ||
          name.startsWith('.')
        )
          throw new Error('请输入有效的项目名称');
        const root = join(parent, name);
        await mkdir(root); // Never adopt or overwrite an existing folder.
        const sample =
          params.template === 'chinese'
            ? chineseTemplate
            : params.template === 'blank'
              ? blankTemplate
              : await readFile(new URL('./examples/minimal/main.tex', import.meta.url), 'utf8');
        await writeFile(join(root, 'main.tex'), sample, { flag: 'wx' });
        if (params.template === 'article')
          await writeFile(
            join(root, 'references.bib'),
            await readFile(new URL('./examples/minimal/references.bib', import.meta.url)),
            { flag: 'wx' },
          );
        return { ...(await openProject(root)), capabilities: await capabilities(params.sessionId) };
      }
      case 'backups': {
        const record = await loadProject(params.id);
        return { backups: await listBackups(record.path) };
      }
      case 'createVersion': {
        const record = await loadProject(params.id);
        const label = String(params.label || '手动版本')
          .trim()
          .slice(0, 80);
        await backupProject(record.path, record.mainFile, label || '手动版本');
        return { backups: await listBackups(record.path) };
      }
      case 'comments': {
        const record = await loadProject(params.id);
        const settings = await readProjectSettings(record.path);
        return {
          threads: (settings.comments || []).map(commentNote),
          revision: settings.commentsRevision || 0,
        };
      }
      case 'commentUpdate': {
        const record = await loadProject(params.id);
        const settings = await readProjectSettings(record.path);
        const revision = settings.commentsRevision || 0;
        if (params.revision !== revision) throw new Error('笔记已更新，请刷新后重试');
        const threads = (settings.comments || []).map(commentNote);
        const now = new Date().toISOString();
        if (params.operation === 'add') {
          const text = String(params.text || '').trim();
          if (!text || text.length > 5000) throw new Error('笔记请输入 1–5000 个字符');
          if (threads.length >= 1000) throw new Error('项目笔记数量已达上限');
          let anchor = null;
          if (params.anchor?.path) {
            const path = cleanRelativePath(params.anchor.path);
            const anchorTarget = await resolveExistingInside(record.path, path);
            if (!(await stat(anchorTarget)).isFile()) throw new Error('Not a file');
            anchor = {
              path,
              line: Math.max(1, Math.floor(Number(params.anchor.line) || 1)),
              quote: String(params.anchor.quote || '').slice(0, 500),
            };
          }
          threads.push({ id: randomUUID(), anchor, text, createdAt: now });
        } else if (params.operation === 'edit') {
          const text = String(params.text || '').trim();
          if (!text || text.length > 5000) throw new Error('笔记请输入 1–5000 个字符');
          const thread = threads.find((item) => item.id === params.threadId);
          if (!thread) throw new Error('笔记不存在，请刷新');
          thread.text = text;
          thread.updatedAt = now;
        } else if (params.operation === 'delete') {
          const index = threads.findIndex((thread) => thread.id === params.threadId);
          if (index < 0) throw new Error('笔记不存在，请刷新');
          threads.splice(index, 1);
        } else {
          throw new Error('未知笔记操作');
        }
        await writeProjectSettings(record.path, {
          ...settings,
          comments: threads,
          commentsRevision: revision + 1,
        });
        return { threads, revision: revision + 1 };
      }
      case 'pickDirectory': {
        if (!dependencies.pickDirectory) throw new Error('请使用 DSH 的系统文件夹选择器');
        return { path: await dependencies.pickDirectory() };
      }
      case 'models': {
        const providers = llm?.listProviders?.() || [];
        const results = await Promise.allSettled(
          providers.map(async (provider) => ({
            ...provider,
            models: await llm.listModels(provider.id),
          })),
        );
        return {
          providers: results
            .filter((item) => item.status === 'fulfilled')
            .map((item) => item.value),
          errors: results.flatMap((item, index) =>
            item.status === 'rejected'
              ? [`${providers[index].name}: ${item.reason?.message || '无法读取模型'}`]
              : [],
          ),
        };
      }
      case 'modelInfo': {
        const model = await selectedModel(params);
        return model ? await llm.resolveModelInfo(model.provider, model.model) : null;
      }
      case 'recoveryPreview': {
        const record = await loadProject(params.id);
        if (typeof params.backupId !== 'string' || !/^[a-zA-Z0-9-]+$/.test(params.backupId))
          throw new Error('Invalid backup id');
        const root = await resolveExistingInside(record.path, '.inleaf/backups/' + params.backupId);
        const filesRoot = (await pathExists(join(root, 'files'))) ? join(root, 'files') : root;
        const { included } = await collectPublishFiles(filesRoot, record.mainFile);
        const entries = [];
        for (const file of included) {
          if (file.path === 'manifest.json') continue;
          entries.push({
            path: file.path,
            data: (await readProjectBuffer(filesRoot, file.path)).buffer,
          });
        }
        return scanImport(record, createZip(entries), '恢复点 ' + params.backupId, true);
      }
      case 'syncPdf':
      case 'syncSource': {
        const record = await loadProject(params.id);
        const tools = await detectToolchain();
        if (!tools.synctex) throw new Error('本机尚未安装 SyncTeX');
        const settings = await readProjectSettings(record.path);
        const pdfFile = lastCompile.get(record.id)?.pdfFile ?? settings.lastCompile?.pdfFile;
        if (!pdfFile) throw new Error('请先编译论文');
        const pdf = await resolveExistingInside(record.path, pdfFile);
        let args;
        if (action === 'syncPdf') {
          const source = await resolveExistingInside(record.path, params.path);
          const line = Number(params.line);
          if (!Number.isInteger(line) || line < 1) throw new Error('Invalid source line');
          args = ['view', '-i', `${line}:0:${source}`, '-o', pdf];
        } else {
          if (![params.page, params.x, params.y].every(Number.isFinite) || params.page < 1)
            throw new Error('Invalid PDF coordinates');
          args = ['edit', '-o', `${params.page}:${params.x}:${params.y}:${pdf}`];
        }
        const { stdout } = await runFile(tools.synctex, args, {
          cwd: record.path,
          timeout: 10000,
          maxBuffer: 1024 * 1024,
        });
        const value = (key) => new RegExp('^' + key + ':(.*)$', 'm').exec(stdout)?.[1]?.trim();
        if (action === 'syncPdf') {
          const page = Number(value('Page'));
          if (!page) throw new Error('未找到对应的 PDF 位置，请重新编译');
          return { page };
        }
        const input = value('Input');
        if (!input) throw new Error('此 PDF 位置没有对应的源码');
        const path = relative(record.path, resolve(record.path, input)).split(sep).join('/');
        await resolveExistingInside(record.path, path);
        return { path, line: Number(value('Line')) || 1 };
      }
      case 'bootstrap': {
        const recent = await registry.list();
        const last = await registry.last();
        return {
          version: VERSION,
          recent: recent.slice(0, 12).map((record) => projectView(record)),
          lastProjectId: last?.id,
          capabilities: await capabilities(params.sessionId),
        };
      }
      case 'open': {
        const opened = await openProject(params.path);
        return { ...opened, capabilities: await capabilities(params.sessionId) };
      }
      case 'recent': {
        return {
          recent: (await registry.list()).slice(0, 20).map((record) => projectView(record)),
        };
      }
      case 'refresh': {
        const record = await loadProject(params.id);
        const settings = await readProjectSettings(record.path);
        const scanned = await scanProject(record.path, record.mainFile);
        const detected = detectMainFile(scanned.files, settings.mainFile);
        if (detected !== record.mainFile) {
          record.mainFile = detected;
          await registry.upsert(record);
        }
        return {
          ...(await projectPayload(record)),
          capabilities: await capabilities(params.sessionId),
        };
      }
      case 'forget': {
        await registry.remove(params.id);
        return { removed: true };
      }
      case 'tree': {
        const record = await loadProject(params.id);
        return await scanProject(record.path, record.mainFile);
      }
      case 'file': {
        const record = await loadProject(params.id);
        const read = await readProjectFile(
          record.path,
          params.path,
          config.editorMaxFileBytes ?? 0,
        );
        const target = resolveInside(record.path, params.path);
        const info = await stat(target);
        return {
          ...read,
          path: params.path,
          ext: extname(params.path).toLowerCase(),
          url: `${RAW_PATH}?id=${encodeURIComponent(record.id)}&path=${encodeURIComponent(params.path)}&v=${info.mtimeMs}`,
        };
      }
      case 'save': {
        const record = await loadProject(params.id);
        const target = resolveInside(record.path, params.path);
        let currentMtime;
        try {
          currentMtime = (await stat(target)).mtimeMs;
        } catch {
          currentMtime = undefined;
        }
        if (params.baseMtime !== undefined && (currentMtime ?? null) !== params.baseMtime) {
          let text = '';
          try {
            text = (await readProjectFile(record.path, params.path, config.editorMaxFileBytes ?? 0))
              .text;
          } catch {
            text = '';
          }
          return {
            conflict: true,
            mtimeMs: currentMtime ?? null,
            text,
            diff: unifiedDiff(text, String(params.text ?? '')),
          };
        }
        const written = await writeProjectFile(
          record.path,
          params.path,
          String(params.text ?? ''),
          {
            backup: true,
            label: 'save',
          },
        );
        return { ...written, conflict: false };
      }
      case 'addFiles': {
        const record = await loadProject(params.id);
        const parent = params.parent ? assertEditablePath(params.parent) : '';
        if (parent && !(await stat(await safeTarget(record.path, parent))).isDirectory())
          throw new Error('目标不是文件夹');
        if (!Array.isArray(params.files) || !params.files.length || params.files.length > 1000)
          throw new Error('请选择 1–1000 个文件');
        const changes = [],
          excluded = [],
          seen = new Set();
        let total = 0;
        for (const file of params.files) {
          const relativePath = cleanRelativePath(file.path);
          if (publishExclusions(relativePath) !== undefined) {
            excluded.push(relativePath);
            continue;
          }
          const path = assertEditablePath([parent, relativePath].filter(Boolean).join('/'));
          const key = path.toLowerCase();
          if (seen.has(key)) throw new Error('文件重名：' + path);
          seen.add(key);
          if (typeof file.data !== 'string' || file.data.length > 34 * 1024 * 1024)
            throw new Error('文件过大：' + path);
          const bytes = Buffer.from(file.data, 'base64');
          if (bytes.toString('base64') !== file.data) throw new Error('文件编码无效：' + path);
          total += bytes.length;
          if (bytes.length > 24 * 1024 * 1024 || total > 64 * 1024 * 1024)
            throw new Error('单文件限制 24 MB，单次总量限制 64 MB');
          if (await pathExists(await safeTarget(record.path, path)))
            throw new Error('同名文件已存在，未导入任何文件：' + path);
          changes.push({ path, bytes, expectedHash: null });
        }
        const result = await applyTransaction(record.path, record.mainFile, changes, 'add-files');
        return { ...result, excluded };
      }
      case 'createFile': {
        const record = await loadProject(params.id);
        const written = await writeProjectFile(
          record.path,
          params.path,
          String(params.text ?? ''),
          { createOnly: true },
        );
        return { ...written, tree: await scanProject(record.path, record.mainFile) };
      }
      case 'createFolder': {
        const record = await loadProject(params.id);
        return await createProjectFolder(record, params.path);
      }
      case 'copyFile': {
        const record = await loadProject(params.id);
        const from = assertEditablePath(params.from);
        const parent = params.parent ? assertEditablePath(params.parent) : '';
        const name = basename(from);
        const extension = (await stat(await safeTarget(record.path, from))).isDirectory()
          ? ''
          : extname(name);
        const stem = extension ? name.slice(0, -extension.length) : name;
        let to = parent ? parent + '/' + name : name;
        for (let n = 1; await pathExists(await safeTarget(record.path, to)); n++) {
          if (n > 1000) throw new Error('同名副本过多');
          to = (parent ? parent + '/' : '') + stem + ' 副本' + (n === 1 ? '' : ' ' + n) + extension;
        }
        await copyProjectEntry(record.path, from, to);
        return { from, to };
      }
      case 'restoreDeleted': {
        const record = await loadProject(params.id);
        const stored = cleanRelativePath(params.trashed);
        if (!stored.includes('/') || !/^[a-zA-Z0-9-]+$/.test(stored.split('/')[0]))
          throw new Error('Invalid recovery path');
        const path = assertEditablePath(params.path);
        const from = await safeTarget(record.path, '.inleaf/backups/' + stored);
        const to = await safeTarget(record.path, path);
        if (await pathExists(to)) throw new Error('原位置已存在同名文件，请先重命名');
        await mkdir(dirname(to), { recursive: true });
        await rename(from, to);
        if (params.mainFile) {
          const mainFile = cleanRelativePath(params.mainFile);
          await resolveExistingInside(record.path, mainFile);
          record.mainFile = mainFile;
          const settings = await readProjectSettings(record.path);
          await writeProjectSettings(record.path, { ...settings, mainFile });
          await registry.upsert(record);
        }
        return { path };
      }
      case 'renameFile': {
        const record = await loadProject(params.id);
        return await renameProjectEntry(record, params.from, params.to);
      }
      case 'deleteFile': {
        const record = await loadProject(params.id);
        return await trashProjectEntry(record, params.path);
      }
      case 'settings': {
        const record = await loadProject(params.id);
        const settings = await readProjectSettings(record.path);
        const nextName = params.name === undefined ? record.name : projectName(params.name);
        if (params.mainFile !== undefined) {
          const nextMain = cleanRelativePath(params.mainFile);
          if (!/\.(tex|ltx)$/i.test(nextMain)) throw new Error('The main file must be a .tex file');
          await resolveExistingInside(record.path, nextMain);
          record.mainFile = nextMain;
        }
        if (params.engine !== undefined) {
          const engine = String(params.engine);
          if (
            !['auto', 'xelatex', 'lualatex', 'pdflatex', 'tectonic', 'latexmk'].includes(engine)
          ) {
            throw new Error('Unsupported engine');
          }
          record.engine = engine;
        }
        await writeProjectSettings(record.path, {
          ...settings,
          name: nextName,
          mainFile: record.mainFile,
          engine: record.engine,
        });
        record.name = nextName;
        await registry.upsert(record);
        return {
          ...(await projectPayload(record)),
          capabilities: await capabilities(params.sessionId),
        };
      }
      case 'compile': {
        const record = await loadProject(params.id);
        return await compileFor(record, params.engine);
      }
      case 'log': {
        const record = await loadProject(params.id);
        const settings = await readProjectSettings(record.path);
        const memory = lastCompile.get(record.id);
        if (memory !== undefined) {
          return {
            summary: settings.lastCompile,
            log: memory.log,
            errors: memory.errors,
            warnings: memory.warnings,
            ok: memory.ok,
          };
        }
        let log = '';
        try {
          log = await readFile(join(record.path, '.inleaf', 'last-compile.log'), 'utf8');
        } catch {
          log = '';
        }
        return {
          summary: settings.lastCompile,
          log,
          errors: settings.lastCompile?.errors ?? [],
          warnings: settings.lastCompile?.warnings ?? [],
          ok: settings.lastCompile?.ok,
        };
      }
      case 'publishPreview': {
        const record = await loadProject(params.id);
        const { entries, included, excluded } = await zipEntriesFor(record);
        const exportId = randomUUID();
        for (const [key, value] of exports)
          if (Date.now() - value.createdAt > 60 * 60 * 1000) {
            value.bridge?.close();
            exports.delete(key);
          }
        if (exports.size >= 5) {
          const key = exports.keys().next().value;
          exports.get(key).bridge?.close();
          exports.delete(key);
        }
        exports.set(exportId, {
          projectId: record.id,
          entries,
          mainFile: record.mainFile,
          engine: record.engine,
          name: record.name,
          createdAt: Date.now(),
        });
        const settings = await readProjectSettings(record.path);
        return {
          exportId,
          projectName: record.name,
          files: included.map((file) => ({ path: file.path, size: file.size })),
          excluded: excluded.slice(0, 200),
          excludedCount: excluded.length,
          totalBytes: included.reduce((sum, file) => sum + file.size, 0),
          publishedAt: settings.publishedAt,
          baselineId: settings.baselineId,
        };
      }
      case 'publishZip': {
        const record = await loadProject(params.id);
        const frozen = exports.get(params.exportId);
        if (!frozen || frozen.projectId !== record.id)
          throw new Error('发布预览已过期，请重新打开发布窗口');
        return {
          url: `${ZIP_PATH}?id=${encodeURIComponent(record.id)}&exportId=${params.exportId}`,
          filename: projectZipName(frozen.name || record.name),
          files: frozen.entries.length,
        };
      }
      case 'publishOverleaf': {
        const record = await loadProject(params.id);
        const frozen = exports.get(params.exportId);
        if (!frozen || frozen.projectId !== record.id)
          throw new Error('发布预览已过期，请重新打开发布窗口');
        if (!frozen.bridge || frozen.bridge.expiresAt <= Date.now()) {
          frozen.bridge?.close();
          frozen.bridge = await createOverleafBridge({
            archive: createZip(frozen.entries),
            mainFile: frozen.mainFile,
            engine: frozen.engine,
            name: frozen.name,
            filename: projectZipName(frozen.name || record.name),
          });
        }
        return { url: frozen.bridge.url, expiresAt: frozen.bridge.expiresAt };
      }
      case 'markPublished': {
        const record = await loadProject(params.id);
        if (params.confirmed !== true) throw new Error('请先确认 Overleaf 已创建项目');
        const frozen = exports.get(params.exportId);
        if (!frozen || frozen.projectId !== record.id) throw new Error('发布快照已过期');
        const manifest = await snapshotPublished(record.path, frozen.mainFile, frozen.entries);
        await registry.upsert(record);
        return {
          id: manifest.id,
          createdAt: manifest.createdAt,
          files: manifest.files.length,
        };
      }
      case 'importScan': {
        const record = await loadProject(params.id);
        const buffer = decodeBase64(params.data);
        return await scanImport(
          record,
          buffer,
          typeof params.name === 'string' ? params.name : 'Overleaf.zip',
        );
      }
      case 'importApply': {
        const record = await loadProject(params.id);
        return await applyImport(record, params);
      }
      case 'cancelCitationVerify': {
        citationRuns.get(params.verificationId)?.abort();
        return { cancelled: true };
      }
      case 'verifyCitation': {
        // Verification uses the submitted metadata snapshot and performs no project writes.
        if (!(await registry.get(params.id))) throw new Error('请先打开项目');
        if (citationRuns.size >= 4) throw new Error('正在核验其他文献，请稍后重试');
        const verificationId = String(params.verificationId || randomUUID());
        if (citationRuns.has(verificationId)) throw new Error('核验请求已在运行');
        const controller = new AbortController();
        citationRuns.set(verificationId, controller);
        const timeout = setTimeout(() => controller.abort(), dependencies.citationWeb ? 300000 : 180000);
        try {
          const model = await selectedModel(params);
          const fallbackWeb = dependencies.citationWeb?.({
            entry: params.entry,
            model,
            signal: controller.signal,
          });
          return await verifyCitation({
            entry: params.entry,
            web: fallbackWeb
              ? createCitationWeb({ getKey: citationKey, getWeb: () => fallbackWeb })
              : citationWeb,
            llm,
            model,
            retrievalTimeoutMs: fallbackWeb ? 90000 : 20000,
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeout);
          citationRuns.delete(verificationId);
        }
      }
      case 'chatSession': {
        const record = await loadProject(params.id);
        if (workspaceRegistry?.create) await workspaceRegistry.create(record.path).catch(() => {});
        return agentChat.ensure(record, params);
      }
      case 'chatWorkspace': {
        if (!dependencies.chat) throw new Error('请在 ChatGPT 网页版中设置');
        return dependencies.chat.workspace(await loadProject(params.id), params);
      }
      case 'chatState': {
        const record = await loadProject(params.id);
        return {
          ...(await agentChat.state(record, params)),
          proposals: proposals.list(record.id),
        };
      }
      case 'chatSend': {
        const record = await loadProject(params.id);
        if (workspaceRegistry?.create) await workspaceRegistry.create(record.path).catch(() => {});
        return agentChat.send(record, params);
      }
      case 'chatCancel': {
        const record = await loadProject(params.id);
        return agentChat.cancel(record);
      }
      case 'aiPropose': {
        const record = await loadProject(params.id);
        const selection =
          params.selection === undefined
            ? undefined
            : {
                text:
                  typeof params.selection.text === 'string'
                    ? params.selection.text.slice(0, 200_000)
                    : '',
                path:
                  typeof params.selection.path === 'string'
                    ? cleanRelativePath(params.selection.path)
                    : params.path,
                startLine: params.selection.startLine,
                endLine: params.selection.endLine,
                start: params.selection.start,
                end: params.selection.end,
              };
        const model = await selectedModel(params);
        const compile = lastCompile.get(record.id);
        const controller = new AbortController();
        aiRuns.set(record.id, controller);
        const timeout = setTimeout(() => controller.abort(), config.aiTimeoutMs);
        try {
          return await proposeWithModel({
            signal: controller.signal,
            llm,
            model,
            project: record,
            scope: ['selection', 'project', 'files'].includes(params.scope) ? params.scope : 'file',
            paths: params.paths,
            activePath:
              params.path === undefined ? record.mainFile : cleanRelativePath(params.path),
            selection,
            instruction: String(params.instruction ?? '').slice(0, 20_000),
            mode: params.mode === 'explain' || params.mode === 'debug' ? params.mode : 'edit',
            compile: compile ? { ...compile, logTail: compile.log?.slice(-12000) } : undefined,
            history: params.history,
            maxChars: config.aiContextChars,
            store: proposals,
          });
        } finally {
          clearTimeout(timeout);
          aiRuns.delete(record.id);
        }
      }
      case 'proposals': {
        const record = await loadProject(params.id);
        return {
          proposals: proposals.list(params.id),
          build: (await readProjectSettings(record.path)).lastCompile,
        };
      }
      case 'proposal': {
        const proposal = proposals.get(params.proposalId);
        if (proposal === undefined) throw new Error('This proposal is no longer available');
        return { proposal: publicProposal(proposal) };
      }
      case 'discardProposal': {
        return { discarded: proposals.remove(params.proposalId) };
      }
      case 'applyProposal': {
        const proposal = proposals.get(params.proposalId);
        if (proposal === undefined) throw new Error('This proposal is no longer available');
        return await applyProposalToProject(proposal, params.selections);
      }
      case 'applyProposals': {
        const record = await loadProject(params.id);
        const filterIds = Array.isArray(params.proposalIds) ? new Set(params.proposalIds) : null;
        const selected = proposals
          .list(record.id)
          .map((item) => proposals.get(item.id))
          .filter((item) => item && item.files.length > 0 && (!filterIds || filterIds.has(item.id)))
          .sort((a, b) => a.createdAt - b.createdAt);
        if (selected.length === 0) {
          return {
            applied: [],
            backup: null,
            backupId: null,
            remaining: proposals.list(record.id),
          };
        }
        const byPath = new Map();
        for (const proposal of selected) {
          for (const file of proposal.files) {
            byPath.set(file.path, file);
          }
        }
        const changes = [];
        for (const file of byPath.values()) {
          const current = await currentBytes(record.path, file.path);
          if (hash(current) !== file.baseHash)
            throw new Error(`文件已变化，请重新生成建议 ${file.path}`);
          changes.push({
            path: file.path,
            expectedHash: file.baseHash,
            bytes: Buffer.from(file.targetText, 'utf8'),
          });
        }
        const result = await applyTransaction(record.path, record.mainFile, changes, 'ai-apply');
        for (const proposal of selected) proposals.remove(proposal.id);
        return {
          ...result,
          backupId: result.backup ? basename(result.backup.path) : null,
          remaining: proposals.list(record.id),
        };
      }
      case 'discardProposals': {
        const record = await loadProject(params.id);
        const filterIds = Array.isArray(params.proposalIds) ? new Set(params.proposalIds) : null;
        let discarded = 0;
        for (const item of proposals.list(record.id)) {
          if (!filterIds || filterIds.has(item.id)) {
            if (proposals.remove(item.id)) discarded++;
          }
        }
        return { discarded, remaining: proposals.list(record.id) };
      }
      case 'undoBackup': {
        const record = await loadProject(params.id);
        if (typeof params.backupId !== 'string' || !/^[a-zA-Z0-9-]+$/.test(params.backupId))
          throw new Error('Invalid backup id');
        if (!Array.isArray(params.paths) || params.paths.length === 0)
          throw new Error('请选择需要撤销的文件');
        const backupRoot = await resolveExistingInside(
          record.path,
          '.inleaf/backups/' + params.backupId,
        );
        const filesRoot = (await pathExists(join(backupRoot, 'files')))
          ? join(backupRoot, 'files')
          : backupRoot;
        const uniquePaths = [...new Set(params.paths.map((item) => assertEditablePath(item)))];
        const changes = [];
        for (const path of uniquePaths) {
          const current = await currentBytes(record.path, path);
          const expectedHash = hash(current);
          const backupTarget = resolveInside(filesRoot, path);
          const bytes = (await pathExists(backupTarget)) ? await readFile(backupTarget) : null;
          if (current === null && bytes === null) continue;
          changes.push({ path, expectedHash, bytes });
        }
        const result = await applyTransaction(record.path, record.mainFile, changes, 'ai-undo');
        const tree = await scanProject(record.path, record.mainFile);
        const settings = await readProjectSettings(record.path);
        const detected = detectMainFile(tree.files, settings.mainFile);
        if (detected !== record.mainFile) {
          record.mainFile = detected;
          await writeProjectSettings(record.path, { ...settings, mainFile: detected });
          await registry.upsert(record);
        }
        return {
          ...result,
          deleted: changes.filter((change) => change.bytes === null).map((change) => change.path),
          tree,
          project: projectView(record, settings),
        };
      }
      default:
        throw new Error(`Unknown action: ${String(action)}`);
    }
  }

  async function createProjectFolder(record, pathArg) {
    const path = assertEditablePath(pathArg);
    const target = await safeTarget(record.path, path);
    if (await pathExists(target)) throw new Error('That folder or file already exists');
    await mkdir(dirname(target), { recursive: true });
    await mkdir(target);
    return { path, tree: await scanProject(record.path, record.mainFile) };
  }

  async function renameProjectEntry(record, fromArg, toArg) {
    const fromClean = assertEditablePath(fromArg);
    const toClean = assertEditablePath(toArg);
    const from = await safeTarget(record.path, fromClean);
    const to = await safeTarget(record.path, toClean);
    if (toClean.startsWith(fromClean + '/'))
      throw new Error('Cannot move a folder inside itself');
    if (await pathExists(to)) throw new Error('The destination already exists');
    await mkdir(dirname(to), { recursive: true });
    await rename(from, to);
    if (record.mainFile === fromClean || record.mainFile?.startsWith(fromClean + '/')) {
      record.mainFile = toClean + record.mainFile.slice(fromClean.length);
      const settings = await readProjectSettings(record.path);
      await writeProjectSettings(record.path, { ...settings, mainFile: record.mainFile });
      await registry.upsert(record);
    }
    return {
      from: fromClean,
      to: toClean,
      mainFile: record.mainFile,
      tree: await scanProject(record.path, record.mainFile),
    };
  }

  async function trashProjectEntry(record, pathArg) {
    const clean = assertEditablePath(pathArg);
    await moveToSystemTrash(record.path, clean, dependencies.trash);
    const scanned = await scanProject(record.path, record.mainFile);
    const settings = await readProjectSettings(record.path);
    if (record.mainFile === clean || record.mainFile?.startsWith(clean + '/')) {
      record.mainFile = detectMainFile(scanned.files);
      await writeProjectSettings(record.path, { ...settings, mainFile: record.mainFile });
      await registry.upsert(record);
    }
    return {
      path: clean,
      systemTrash: true,
      tree: scanned,
      project: projectView(record, settings),
    };
  }

  async function resolvePdfPath(project, requestedPath) {
    if (typeof requestedPath === 'string' && requestedPath.trim()) {
      const clean = cleanRelativePath(requestedPath.trim());
      await resolveExistingInside(project.path, clean);
      return clean;
    }
    const lastPdf = lastCompile.get(project.id)?.pdfFile;
    if (lastPdf && (await pathExists(resolveInside(project.path, lastPdf)))) return lastPdf;
    if (project.mainFile) {
      const stemPdf = project.mainFile.replace(/\.[^.]+$/, '.pdf');
      if (stemPdf !== project.mainFile && (await pathExists(resolveInside(project.path, stemPdf)))) {
        return stemPdf;
      }
    }
    const scanned = await scanProject(project.path, project.mainFile);
    const firstPdf = scanned.files.find((file) => /\.pdf$/i.test(file.path))?.path;
    if (firstPdf) return firstPdf;
    throw new Error('项目中还没有 PDF 文件，请先运行 compile 或指定 path。');
  }

  async function inspectPdfResult(project, args = {}) {
    const pdfRelPath = await resolvePdfPath(project, args.path);
    const absPdfPath = await resolveExistingInside(project.path, pdfRelPath);
    const rendered = await renderPdfPages(absPdfPath, {
      page: args.page,
      pages: args.pages,
      dpi: args.dpi,
    });
    const textSections = rendered.pages
      .map((p) => `[Page ${p.page}]\n${p.text || '(no extractable text)'}`)
      .join('\n\n');
    return {
      ok: true,
      summary: `Rendered ${rendered.pages.length} page(s) from ${pdfRelPath} (total ${rendered.pageCount ?? '?'} pages).`,
      detail: textSections,
      data: {
        path: pdfRelPath,
        pageCount: rendered.pageCount,
        renderedPages: rendered.pages.map((p) => p.page),
        images: rendered.pages.map((p) => ({
          page: p.page,
          label: `${pdfRelPath}#page=${p.page}`,
          width: p.width,
          height: p.height,
          mimeType: p.mimeType,
          dataUrl: p.dataUrl,
        })),
      },
    };
  }

  async function toolExecute(args, exec) {
    const paperId = chatSessions.get(exec?.agent?.id);
    if (paperId) {
      if (
        ![
          'tree',
          'read',
          'inspect_pdf',
          'compile',
          'diagnostics',
          'propose_edit',
          'proposals',
          'rename',
          'create_folder',
          'trash',
        ].includes(args.action)
      )
        throw new Error('此操作不属于当前论文写作会话');
      args = { ...args, projectId: paperId };
    }
    const action = String(args.action ?? '');
    const record = async () => {
      if (typeof args.projectId === 'string' && args.projectId.length > 0)
        return await loadProject(args.projectId);
      const cwd = exec?.agent?.session?.header?.cwd ?? process.cwd();
      const projects = await registry.list();
      const byCwd = projects.find(
        (project) => cwd === project.path || cwd.startsWith(project.path + sep),
      );
      if (byCwd !== undefined) return byCwd;
      const last = await registry.last();
      if (last !== undefined) return last;
      throw new Error('No LaTeX project is open. Call action "open" with a folder path first.');
    };

    if (action === 'projects') {
      const projects = await registry.list();
      return {
        ok: true,
        summary:
          projects.length === 0
            ? 'No LaTeX projects are registered yet.'
            : `${projects.length} registered project(s).`,
        detail: projects
          .map((project) => `${project.id}  ${project.path}  (main: ${project.mainFile ?? 'none'})`)
          .join('\n'),
        data: { projects: projects.map((project) => projectView(project)) },
      };
    }
    if (action === 'open') {
      const opened = await openProject(args.path);
      return {
        ok: true,
        summary: `Opened ${opened.project.name} (${opened.tree.files.length} files${opened.project.mainFile === undefined ? ', no main .tex yet' : `, main ${opened.project.mainFile}`}).`,
        data: {
          project: opened.project,
          files: opened.tree.files.slice(0, 200).map((file) => file.path),
        },
      };
    }
    if (action === 'tree') {
      const project = await record();
      const tree = await scanProject(project.path, project.mainFile);
      return {
        ok: true,
        summary: `${project.name}: ${tree.files.length} files.`,
        detail: tree.files.map((file) => file.path).join('\n'),
        data: { projectId: project.id, files: tree.files },
      };
    }
    if (action === 'read') {
      const project = await record();
      if (!args.path) throw new Error('请提供要读取的文件 path');
      if (/\.pdf$/i.test(args.path)) return await inspectPdfResult(project, args);
      if (isSupportedImagePath(args.path)) {
        const clean = cleanRelativePath(args.path);
        const absImg = await resolveExistingInside(project.path, clean);
        const img = await readImageDataUrl(absImg);
        return {
          ok: true,
          summary: `Read image ${clean} (${img.size} bytes).`,
          detail: 'Image attached for visual inspection.',
          data: {
            path: clean,
            size: img.size,
            mimeType: img.mimeType,
            images: [{ label: clean, mimeType: img.mimeType, dataUrl: img.dataUrl }],
          },
        };
      }
      const read = await readProjectFile(project.path, args.path, config.maxFileBytes);
      if (read.binary) throw new Error('That file is binary and cannot be read as text');
      return {
        ok: true,
        summary: `Read ${args.path} (${read.size} bytes).`,
        detail: read.text,
        data: { path: args.path, size: read.size, mtimeMs: read.mtimeMs },
      };
    }
    if (action === 'inspect_pdf') {
      return await inspectPdfResult(await record(), args);
    }
    if (action === 'compile') {
      const project = await record();
      const result = await compileFor(project, args.engine);
      const diagnostics = formatDiagnostics(result);
      return {
        ok: true,
        summary: result.ok
          ? `Compiled ${project.mainFile} with ${result.engine} in ${Math.round(result.durationMs / 1000)}s.`
          : `Compilation finished with errors (${result.errors.length} error(s)).`,
        detail: `${diagnostics}\n\nPDF: ${result.pdf === undefined ? 'not produced' : `${result.pdfFile} (${result.pdf.size} bytes)`}`,
        data: {
          ok: result.ok,
          engine: result.engine,
          durationMs: result.durationMs,
          errors: result.errors,
          warnings: result.warnings,
          pdf: result.pdf === undefined ? null : { file: result.pdfFile, size: result.pdf.size },
        },
      };
    }
    if (action === 'diagnostics') {
      const project = await record();
      const result = lastCompile.get(project.id);
      const settings = await readProjectSettings(project.path);
      const summary = settings.lastCompile;
      if (result === undefined && summary === undefined)
        throw new Error('No compile has run yet for this project');
      const errors = result?.errors ?? summary?.errors ?? [];
      const warnings = result?.warnings ?? summary?.warnings ?? [];
      return {
        ok: true,
        summary:
          summary === undefined
            ? 'Last compile diagnostics.'
            : `Last compile ${summary.ok ? 'succeeded' : 'failed'} with ${errors.length} error(s).`,
        detail:
          formatDiagnostics({ errors, warnings, ok: summary?.ok }) +
          (result === undefined ? '' : `\n\n${result.log.slice(-12_000)}`),
        data: { errors, warnings, ok: summary?.ok },
      };
    }
    if (action === 'propose_edit') {
      const project = await record();
      const requestedEdits =
        Array.isArray(args.edits) && args.edits.length > 0
          ? args.edits.map((edit) => ({
              path: edit.path,
              content: edit.content,
              summary: edit.summary ?? args.summary,
            }))
          : [
              {
                path: args.path,
                content: args.content,
                summary: args.summary,
              },
            ];
      const materialized = await materializeEdits(project.path, requestedEdits);
      if (materialized.files.length === 0) {
        throw new Error(
          materialized.rejected[0]?.reason ??
            'The proposed content is identical to the current file',
        );
      }
      const primaryFile = materialized.files[0];
      const fileSummary =
        materialized.files.length === 1
          ? primaryFile.path
          : `${materialized.files.length} files (${materialized.files.map((f) => f.path).join(', ')})`;
      const proposal = proposals.add({
        id: randomUUID(),
        projectId: project.id,
        source: 'agent',
        agentId: exec?.agent?.id || null,
        createdAt: Date.now(),
        model: 'agent',
        message: args.summary ?? `Proposed edits to ${fileSummary}.`,
        notes: [],
        scope: 'agent',
        files: materialized.files,
        rejected: materialized.rejected,
      });
      const totalAdditions = materialized.files.reduce((sum, f) => sum + f.additions, 0);
      const totalDeletions = materialized.files.reduce((sum, f) => sum + f.deletions, 0);
      return {
        ok: true,
        summary: `Proposed an edit to ${fileSummary} (+${totalAdditions} −${totalDeletions}). Review and apply it in the inleaf panel; nothing has been written yet.`,
        detail: materialized.files
          .map((file) => unifiedDiff(file.baseText, file.targetText))
          .join('\n')
          .slice(0, 24_000),
        data: {
          proposalId: proposal.id,
          path: primaryFile.path,
          paths: materialized.files.map((file) => file.path),
          additions: totalAdditions,
          deletions: totalDeletions,
        },
      };
    }
    if (action === 'proposals') {
      const project = await record();
      const list = proposals.list(project.id);
      return {
        ok: true,
        summary: `${list.length} pending proposal(s).`,
        detail: list
          .map(
            (proposal) => `${proposal.id}  ${proposal.files.map((file) => file.path).join(', ')}`,
          )
          .join('\n'),
        data: { proposals: list },
      };
    }
    if (action === 'rename') {
      const project = await record();
      if (!args.from || !args.to) throw new Error('请提供要重命名/移动的源路径 from 和目标路径 to');
      const result = await renameProjectEntry(project, args.from, args.to);
      return {
        ok: true,
        summary: `Renamed ${result.from} to ${result.to}.`,
        data: { from: result.from, to: result.to, mainFile: result.mainFile },
      };
    }
    if (action === 'create_folder') {
      const project = await record();
      if (!args.path) throw new Error('请提供要创建的文件夹路径 path');
      const result = await createProjectFolder(project, args.path);
      return {
        ok: true,
        summary: `Created folder ${result.path}.`,
        data: { path: result.path },
      };
    }
    if (action === 'trash') {
      const project = await record();
      if (!args.path) throw new Error('请提供要移入废纸篓的路径 path');
      const result = await trashProjectEntry(project, args.path);
      return {
        ok: true,
        summary: `Moved ${result.path} to system Trash.`,
        data: {
          path: result.path,
          systemTrash: true,
          mainFile: result.project.mainFile,
        },
      };
    }
    throw new Error(`Unknown inleaf action: ${action}`);
  }

  // HTTP routes: the browser half is a view over these operations.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'prefix',
          path: '/plugins/dsh-inleaf/assets',
          handler: async (request, response) => {
            const rejection = admission(request);
            if (rejection !== undefined) return json(response, rejection, { ok: false });
            const asset = new URL(request.url, 'http://localhost').pathname.slice(
              '/plugins/dsh-inleaf/assets/'.length,
            );
            const font = /^fonts\/KaTeX_[A-Za-z0-9_-]+\.(?:woff2|woff|ttf)$/.test(asset);
            const name = asset;
            if (!font && !['app.js', 'pdf.worker.mjs', 'index.html', 'icon.svg'].includes(name))
              return json(response, 404, { ok: false });
            try {
              const target = join(ASSET_DIR, name);
              const info = await stat(target);
              response.writeHead(200, {
                'content-type': font
                  ? name.endsWith('.woff2')
                    ? 'font/woff2'
                    : name.endsWith('.woff')
                      ? 'font/woff'
                      : 'font/ttf'
                  : name.endsWith('.svg')
                    ? 'image/svg+xml; charset=utf-8'
                    : name.endsWith('.html')
                      ? 'text/html; charset=utf-8'
                      : 'text/javascript; charset=utf-8',
                'content-length': info.size,
                'cache-control': 'no-store',
                'x-content-type-options': 'nosniff',
              });
              createReadStream(target).pipe(response);
            } catch (error) {
              return fail(response, error);
            }
          },
        }),
      'inleaf: local assets',
    );
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: API_PATH,
          handler: async (request, response) => {
            const rejection = admission(request);
            if (rejection !== undefined)
              return json(response, rejection, { ok: false, error: { message: 'Not authorized' } });
            if (request.method !== 'POST')
              return json(response, 405, { ok: false, error: { message: 'Use POST' } });
            try {
              const body = JSON.parse((await readBody(request, 96 * 1024 * 1024)).toString('utf8'));
              if (typeof body?.action !== 'string') throw new Error('An action is required');
              const params = body.params ?? {};
              const proposalProject = params.proposalId
                ? proposals.get(params.proposalId)?.projectId
                : undefined;
              if (proposalProject && params.id && proposalProject !== params.id)
                throw new Error('Proposal does not belong to this project');
              const data = [
                'chatSession',
                'chatState',
                'chatSend',
                'chatCancel',
                'verifyCitation',
                'cancelCitationVerify',
                'pickDirectory',
                'models',
                'modelInfo',
                'bootstrap',
                'recent',
              ].includes(body.action)
                ? await dispatch(body.action, params)
                : await locked(params.id ?? proposalProject ?? 'registry', () =>
                    dispatch(body.action, params),
                  );
              return json(response, 200, { ok: true, data });
            } catch (error) {
              ctx.logger?.warn?.(`inleaf: ${bodyError(error)}`);
              return fail(response, error);
            }
          },
        }),
      'inleaf: API route',
    );

    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: PDF_PATH,
          handler: async (request, response) => {
            const rejection = admission(request);
            if (rejection !== undefined)
              return json(response, rejection, { ok: false, error: { message: 'Not authorized' } });
            try {
              const url = new URL(request.url, 'http://localhost');
              const record = await loadProject(url.searchParams.get('id'));
              const settings = await readProjectSettings(record.path);
              const pdfFile = await resolveProjectPdfFile(record, settings);
              if (pdfFile === undefined)
                return json(response, 404, {
                  ok: false,
                  error: { message: 'No PDF has been compiled yet' },
                });
              const target = await resolveExistingInside(record.path, pdfFile);
              const info = await stat(target);
              if (!info.isFile()) throw new Error('PDF not found');
              const range = request.headers.range;
              if (typeof range === 'string') {
                const match = /bytes=(\d+)-(\d*)/.exec(range);
                if (match !== null) {
                  const start = Number(match[1]);
                  const end =
                    match[2].length === 0
                      ? info.size - 1
                      : Math.min(Number(match[2]), info.size - 1);
                  if (start >= 0 && start <= end) {
                    response.writeHead(206, {
                      'content-type': 'application/pdf',
                      'content-length': end - start + 1,
                      'content-range': `bytes ${start}-${end}/${info.size}`,
                      'accept-ranges': 'bytes',
                      'cache-control': 'no-store',
                    });
                    createReadStream(target, { start, end }).pipe(response);
                    return;
                  }
                }
              }
              response.writeHead(200, {
                'content-type': 'application/pdf',
                'content-length': info.size,
                'accept-ranges': 'bytes',
                'cache-control': 'no-store',
                'content-disposition': `inline; filename="${basename(pdfFile).replace(/[^\w.-]+/g, '-')}"`,
              });
              createReadStream(target).pipe(response);
            } catch (error) {
              return json(response, 404, { ok: false, error: { message: bodyError(error) } });
            }
          },
        }),
      'inleaf: PDF route',
    );

    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: ZIP_PATH,
          handler: async (request, response) => {
            const rejection = admission(request);
            if (rejection !== undefined)
              return json(response, rejection, { ok: false, error: { message: 'Not authorized' } });
            try {
              const url = new URL(request.url, 'http://localhost');
              const record = await loadProject(url.searchParams.get('id'));
              const frozen = exports.get(url.searchParams.get('exportId'));
              if (!frozen || frozen.projectId !== record.id) throw new Error('发布快照已过期');
              const archive = createZip(frozen.entries);
              const filename = projectZipName(frozen.name || record.name);
              response.writeHead(200, {
                'content-type': 'application/zip',
                'content-length': archive.length,
                'content-disposition': `attachment; filename="project.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`,
                'cache-control': 'no-store',
              });
              response.end(archive);
            } catch (error) {
              return json(response, 400, { ok: false, error: { message: bodyError(error) } });
            }
          },
        }),
      'inleaf: ZIP route',
    );

    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'exact',
          path: RAW_PATH,
          handler: async (request, response) => {
            const rejection = admission(request);
            if (rejection !== undefined)
              return json(response, rejection, { ok: false, error: { message: 'Not authorized' } });
            try {
              const url = new URL(request.url, 'http://localhost');
              const record = await loadProject(url.searchParams.get('id'));
              const relativePath = url.searchParams.get('path');
              const target = await resolveExistingInside(record.path, relativePath);
              const info = await stat(target);
              if (!info.isFile()) throw new Error('File is not previewable');
              const ext = extname(target).toLowerCase();
              const types = {
                '.png': 'image/png',
                '.jpg': 'image/jpeg',
                '.jpeg': 'image/jpeg',
                '.gif': 'image/gif',
                '.webp': 'image/webp',
                '.bmp': 'image/bmp',
                '.tif': 'image/tiff',
                '.tiff': 'image/tiff',
                '.svg': 'image/svg+xml',
                '.pdf': 'application/pdf',
              };
              response.writeHead(200, {
                'content-type': types[ext] ?? 'application/octet-stream',
                'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
                'x-content-type-options': 'nosniff',
                'content-length': info.size,
                'cache-control': 'no-store',
              });
              createReadStream(target).pipe(response);
            } catch (error) {
              return json(response, 404, { ok: false, error: { message: bodyError(error) } });
            }
          },
        }),
      'inleaf: raw preview route',
    );
  });

  // The agent-facing surface shares the same operations as the Studio UI.
  ctx.inject(['tools'], (toolsCtx) => {
    toolsCtx.effect(
      () =>
        toolsCtx.tools.register({
          name: 'inleaf',
          description:
            'Work with a local LaTeX project through inleaf: list/open projects, inspect the file tree, read source/images, visually inspect rendered PDF pages (inspect_pdf or read on .pdf), compile locally, inspect diagnostics, view pending proposals, submit edits via propose_edit for review, or manage files/folders (rename, create_folder, trash). Prefer propose_edit for manuscript edits so the user can review before applying.',
          parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
              action: {
                type: 'string',
                enum: [
                  'projects',
                  'open',
                  'tree',
                  'read',
                  'inspect_pdf',
                  'compile',
                  'diagnostics',
                  'propose_edit',
                  'proposals',
                  'rename',
                  'create_folder',
                  'trash',
                ],
                description: 'The operation to perform.',
              },
              projectId: {
                type: 'string',
                description:
                  'Registered project id; defaults to the project containing the Session working directory, then the most recently opened project.',
              },
              path: {
                type: 'string',
                description:
                  'Project-relative path for opening, creating a folder, moving to trash, reading a source/PDF/image file, or propose_edit.',
              },
              from: {
                type: 'string',
                description: 'Source project-relative path for rename.',
              },
              to: {
                type: 'string',
                description: 'Destination project-relative path for rename.',
              },
              page: {
                type: 'integer',
                minimum: 1,
                description: '1-based PDF page number to render when using inspect_pdf or reading a .pdf.',
              },
              pages: {
                type: 'array',
                items: { type: 'integer', minimum: 1 },
                description: 'Optional list of 1-based PDF page numbers to render (up to 5 pages per call).',
              },
              dpi: {
                type: 'integer',
                minimum: 72,
                maximum: 300,
                description: 'Optional render resolution in DPI for inspect_pdf (default 150).',
              },
              content: {
                type: 'string',
                description:
                  'Complete proposed file content; used only by propose_edit and never written directly.',
              },
              edits: {
                type: 'array',
                description:
                  'Optional batch of complete-file edits for propose_edit when updating multiple files together.',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    path: { type: 'string' },
                    content: { type: 'string' },
                    summary: { type: 'string' },
                  },
                  required: ['path', 'content'],
                },
              },
              summary: {
                type: 'string',
                description: 'One-sentence description of a proposed edit.',
              },
              engine: {
                type: 'string',
                enum: ['auto', 'xelatex', 'lualatex', 'pdflatex', 'tectonic', 'latexmk'],
                description: 'Optional engine override for compile.',
              },
            },
            required: ['action'],
          },
          output: {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                ok: { type: 'boolean' },
                summary: { type: 'string' },
                detail: { type: 'string' },
                data: { type: 'object', additionalProperties: true },
              },
              required: ['ok', 'summary'],
            },
            render: (_args, value) => [
              {
                type: 'text',
                text: `${value.summary}${value.detail === undefined ? '' : `\n\n${value.detail}`}`,
              },
            ],
          },
          async execute(args, exec) {
            const project = args.projectId ?? (await registry.last())?.id ?? 'registry';
            const result = await locked(project, () => toolExecute(args, exec));
            // DSH validates lossless JSON, including nested optional diagnostic fields.
            return JSON.parse(JSON.stringify(result));
          },
        }),
      'inleaf: agent tool',
    );
  });
}

function bodyError(error) {
  return error instanceof Error ? error.message : String(error);
}

export const name = 'inleaf';
