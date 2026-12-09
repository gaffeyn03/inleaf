import { publishExclusions } from './zip.js';
/**
 * Project-aware AI proposals.
 *
 * The Studio asks the currently configured model for complete replacement
 * files, turns them into reviewable hunks, and keeps the base text beside the
 * proposal so a later apply can detect a concurrent edit instead of overwriting
 * it. Nothing here writes to disk.
 */

import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { diffLines } from './diff.js';
import {
  cleanRelativePath,
  readProjectFile,
  scanProject,
  sha256,
  assertEditablePath,
} from './project.js';

const EDITABLE_EXTENSIONS = new Set([
  '',
  '.tex',
  '.ltx',
  '.bib',
  '.bst',
  '.sty',
  '.cls',
  '.md',
  '.txt',
  '.tikz',
  '.def',
  '.cfg',
  '.py',
  '.sh',
  '.json',
  '.yaml',
  '.yml',
  '.csv',
  '.tsv',
  '.toml',
  '.ini',
  '.css',
  '.js',
  '.mjs',
  '.ts',
  '.html',
  '.xml',
  '.r',
  '.m',
]);
const PER_FILE_CHARS = 48_000;

const SYSTEM_PROMPT = `You are the LaTeX writing assistant inside inleaf, a local-first paper workbench.

You help with academic writing, LaTeX structure, mathematical formulas, references, and compilation errors. You can see the files the user selected as context.

Return ONLY one JSON object with this exact shape:
{
  "message": "A concise explanation of what you found or changed, in the user's language.",
  "edits": [
    { "path": "relative/path.tex", "content": "the COMPLETE new file content", "summary": "one sentence" }
  ],
  "notes": ["optional short caveats or follow-up suggestions"]
}

Rules:
- "content" must be the complete new text of the file, never a patch or a fragment.
- Only edit files that appear in the provided context, or create a new .tex/.bib/.sty/.cls file when the task requires it.
- Preserve the preamble, document class, packages, labels, citations, and formatting unless the task asks to change them.
- Keep LaTeX valid. Escape special characters correctly.
- In JSON strings, double every LaTeX backslash, including in message and notes.
- If no file edit is needed (for example, the user asked for an explanation), return "edits": [].
- Do not wrap the JSON in Markdown fences. Do not write anything before or after the JSON object.
- Use the user's language for "message" and "notes".`;

function clip(text, limit) {
  if (text.length <= limit) return { text, truncated: false };
  return {
    text: `${text.slice(0, limit)}\n% ... [truncated ${text.length - limit} characters]`,
    truncated: true,
  };
}

function priority(path, activePath, mainFile) {
  if (path === activePath) return 0;
  if (path === mainFile) return 1;
  if (/\.bib$/i.test(path)) return 2;
  if (/\.tex$/i.test(path)) return 3;
  if (/\.(sty|cls)$/i.test(path)) return 4;
  return 5;
}

/**
 * Collect the files that fit the requested scope and the character budget.
 */
export async function collectContext(root, options) {
  const { mainFile, activePath, scope, maxChars, paths = [] } = options;
  const { files } = await scanProject(root, mainFile);
  const ordered = files
    .filter((file) => file.kind === 'text' && publishExclusions(file.path, mainFile) === undefined)
    .sort(
      (a, b) => priority(a.path, activePath, mainFile) - priority(b.path, activePath, mainFile),
    );
  let remaining = maxChars;
  const selected = [];
  for (const file of ordered) {
    if (scope === 'files' && !paths.includes(file.path)) continue;
    if (['file', 'selection'].includes(scope) && file.path !== activePath) continue;
    if (remaining <= 0) break;
    let read;
    try {
      read = await readProjectFile(
        root,
        file.path,
        Math.min(2 * 1024 * 1024, Math.max(64 * 1024, remaining * 2)),
      );
    } catch {
      continue;
    }
    if (read.binary) continue;
    const clipped = clip(read.text, Math.min(PER_FILE_CHARS, remaining));
    selected.push({ path: file.path, text: clipped.text, truncated: clipped.truncated });
    remaining -= clipped.text.length;
  }
  return selected;
}

function renderDiagnostics(compile) {
  if (compile === undefined || compile === null) return '';
  const errors = Array.isArray(compile.errors) ? compile.errors.slice(0, 12) : [];
  const warnings = Array.isArray(compile.warnings) ? compile.warnings.slice(0, 8) : [];
  if (errors.length === 0 && warnings.length === 0) return '';
  const lines = [];
  for (const error of errors) {
    lines.push(
      `ERROR ${error.path ?? error.file ?? ''}${error.line === undefined ? '' : `:${error.line}`} — ${error.message}`,
    );
  }
  for (const warning of warnings) {
    lines.push(
      `WARNING ${warning.path ?? warning.file ?? ''}${warning.line === undefined ? '' : `:${warning.line}`} — ${warning.message}`,
    );
  }
  return `CURRENT COMPILE DIAGNOSTICS:\n${lines.join('\n')}`;
}

function renderUserPrompt({
  project,
  scope,
  activePath,
  selection,
  instruction,
  context,
  compile,
  mode,
  history,
}) {
  const parts = [];
  parts.push(`PROJECT: ${project.name}`);
  parts.push(`ROOT: ${project.path}`);
  parts.push(`MAIN FILE: ${project.mainFile}`);
  parts.push(`SCOPE: ${scope}`);
  if (activePath !== undefined) parts.push(`ACTIVE FILE: ${activePath}`);
  if (mode === 'explain')
    parts.push(
      'MODE: explain only. Do not propose edits unless the user explicitly asks for a change.',
    );
  if (mode === 'debug')
    parts.push('MODE: diagnose and fix the compilation problem. Prefer the smallest safe edit.');
  if (Array.isArray(history) && history.length)
    parts.push(
      'PREVIOUS CONVERSATION (context only):\n' +
        history
          .slice(-12)
          .filter(
            (item) => ['user', 'assistant'].includes(item.role) && typeof item.text === 'string',
          )
          .map((item) => `${item.role}: ${item.text.slice(0, 3000)}`)
          .join('\n'),
    );
  parts.push(`TASK:\n${instruction}`);
  if (selection !== undefined && selection.text.trim().length > 0) {
    parts.push(
      `SELECTED TEXT (${selection.path}${selection.startLine === undefined ? '' : ` lines ${selection.startLine}-${selection.endLine}`}):\n` +
        '<<<SELECTION\n' +
        selection.text +
        '\nSELECTION>>>',
    );
  }
  const diagnostics = renderDiagnostics(compile);
  if (diagnostics.length > 0) parts.push(diagnostics);
  if (compile?.logTail !== undefined) {
    parts.push(`LAST COMPILE LOG (tail):\n<<<LOG\n${String(compile.logTail).slice(-8000)}\nLOG>>>`);
  }
  parts.push('FILES IN CONTEXT:');
  for (const file of context) {
    parts.push(`===== FILE: ${file.path}${file.truncated ? ' (truncated)' : ''} =====`);
    parts.push(file.text);
    parts.push(`===== END FILE: ${file.path} =====`);
  }
  parts.push('Return the JSON object now.');
  return parts.join('\n\n');
}

/** Parse a model reply that should be one JSON object, tolerating fences and prose. */
export function parseProposalReply(raw) {
  let text = String(raw ?? '').trim();
  if (text.length === 0) return { message: '', edits: [], notes: [], raw: '' };
  text = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (typeof parsed === 'object' && parsed !== null) {
        return {
          message: typeof parsed.message === 'string' ? parsed.message : '',
          edits: Array.isArray(parsed.edits) ? parsed.edits : [],
          notes: Array.isArray(parsed.notes)
            ? parsed.notes.filter((note) => typeof note === 'string')
            : [],
          raw: String(raw),
        };
      }
    } catch {
      // A malformed explanation may contain unescaped LaTeX. Recover only its
      // display text when it explicitly contains no edits, never file content.
      if (/"edits"\s*:\s*\[\s*\]/.test(text)) {
        const message = text.match(/"message"\s*:\s*"((?:\\[\s\S]|[^"\\])*)"/);
        if (message) {
          try {
            const readable = JSON.parse(
              '"' + message[1].replace(/\\(?!["\\/bfnrtu])/g, '\\\\') + '"',
            );
            return { message: readable, edits: [], notes: [], raw: String(raw) };
          } catch {}
        }
      }
    }
  }
  return { message: text, edits: [], notes: [], raw: String(raw) };
}

/** Call the configured model and return its text plus the resolved target. */
export async function streamModel(llm, model, request) {
  const { system, messages, signal } = request;
  let text = '';
  let failure;
  let finishReason;
  const chunks = llm.stream({
    provider: model.provider,
    model: model.model,
    system,
    messages,
    signal,
    purpose: 'inleaf',
    reasoningEffort: model.reasoningEffort,
  });
  for await (const chunk of chunks) {
    if (chunk.type === 'text-delta') text += chunk.text;
    else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && text.length === 0)
      text += chunk.block.text;
    else if (chunk.type === 'finish') {
      finishReason = chunk.reason;
      if (chunk.reason?.kind !== 'stop')
        failure = chunk.reason?.failure ?? { message: '模型输出被截断，请缩小修改范围' };
    }
  }
  if (failure !== undefined) {
    throw new Error(
      `The model request did not complete: ${failure.message ?? failure.code ?? 'unknown error'}`,
    );
  }
  if (text.trim().length === 0) {
    throw new Error(
      `The model returned no text${finishReason === undefined ? '' : ` (${finishReason.kind})`}`,
    );
  }
  return { text, provider: model.provider, model: model.model };
}

/**
 * Build reviewable files from model edits. Current disk text becomes the base.
 */
export async function materializeEdits(root, edits, options = {}) {
  const accepted = [];
  const rejected = [];
  for (const edit of edits.slice(0, 24)) {
    try {
      if (typeof edit?.path !== 'string' || typeof edit?.content !== 'string') {
        rejected.push({ reason: 'edit must contain a path and complete content' });
        continue;
      }
      const path = assertEditablePath(edit.path);
      if (accepted.some((file) => file.path === path)) throw new Error(`Duplicate edit ${path}`);
      const extension = extname(path).toLowerCase();
      if (!EDITABLE_EXTENSIONS.has(extension)) {
        rejected.push({ path, reason: `unsupported file type ${extension}` });
        continue;
      }
      if (edit.content.length > 2 * 1024 * 1024) {
        rejected.push({ path, reason: 'content is larger than 2 MB' });
        continue;
      }
      let current;
      try {
        current = await readProjectFile(root, path, 2 * 1024 * 1024);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        current = { text: '', binary: false, mtimeMs: 0, missing: true };
      }
      if (current.binary) {
        rejected.push({ path, reason: 'binary file' });
        continue;
      }
      const target = edit.content;
      const base = current.text;
      if (target === base) continue;
      const diff = diffLines(base, target);
      if (!diff.changed) continue;
      accepted.push({
        path,
        summary: typeof edit.summary === 'string' ? edit.summary.slice(0, 240) : '',
        baseText: base,
        targetText: target,
        baseHash: current.missing ? null : sha256(Buffer.from(base, 'utf8')),
        additions: diff.additions,
        deletions: diff.deletions,
        hunks: diff.hunks,
      });
    } catch (error) {
      rejected.push({ reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { files: accepted, rejected };
}

export function publicProposal(proposal) {
  return {
    id: proposal.id,
    projectId: proposal.projectId,
    source: proposal.source,
    createdAt: proposal.createdAt,
    model: proposal.model,
    message: proposal.message,
    notes: proposal.notes,
    scope: proposal.scope,
    files: proposal.files.map((file) => ({
      path: file.path,
      summary: file.summary,
      additions: file.additions,
      deletions: file.deletions,
      hunks: file.hunks,
    })),
    rejected: proposal.rejected ?? [],
  };
}

/** In-memory review queue; proposals disappear on restart by design. */
export class ProposalStore {
  constructor() {
    this.proposals = new Map();
  }

  add(proposal) {
    // A correction from the same Agent replaces its previous full-file suggestion.
    // Keep independent chats and suggestions based on other disk versions separate.
    if (proposal.source === 'agent' && proposal.agentId && proposal.files?.length === 1) {
      const file = proposal.files[0];
      for (const [id, old] of this.proposals) {
        if (
          old.source === 'agent' &&
          old.agentId === proposal.agentId &&
          old.projectId === proposal.projectId &&
          old.files?.length === 1 &&
          old.files[0].path === file.path &&
          old.files[0].baseHash === file.baseHash
        ) {
          this.proposals.delete(id);
        }
      }
    }
    this.proposals.set(proposal.id, proposal);
    this.prune();
    return proposal;
  }

  get(id) {
    return this.proposals.get(id);
  }

  list(projectId) {
    return [...this.proposals.values()]
      .filter((proposal) => proposal.projectId === projectId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(publicProposal);
  }

  remove(id) {
    return this.proposals.delete(id);
  }

  prune() {
    const now = Date.now();
    const entries = [...this.proposals.values()].sort((a, b) => b.createdAt - a.createdAt);
    for (const entry of entries) {
      if (now - entry.createdAt > 2 * 60 * 60 * 1000) this.proposals.delete(entry.id);
    }
    for (const entry of entries.slice(40)) this.proposals.delete(entry.id);
  }
}

/**
 * One end-to-end proposal run. The caller supplies the project and the model
 * selection; this function reads context, calls the model, and stores the diff.
 */
export async function proposeWithModel(options) {
  const {
    llm,
    model,
    project,
    scope,
    activePath,
    selection,
    instruction,
    mode,
    compile,
    maxChars,
    store,
    source = 'studio',
    history,
    paths,
  } = options;
  if (llm === undefined)
    throw new Error('No language model service is available in this Harness profile');
  if (model?.provider === undefined || model?.model === undefined) {
    throw new Error('No default model is configured. Choose a model in DSH Settings first.');
  }
  const context = await collectContext(project.path, {
    mainFile: project.mainFile,
    activePath,
    scope,
    maxChars,
    paths,
  });
  const userPrompt = renderUserPrompt({
    project,
    scope,
    activePath,
    selection,
    instruction,
    context,
    compile,
    mode,
    history,
  });
  const result = await streamModel(llm, model, {
    system:
      mode === 'explain'
        ? 'You are the LaTeX writing assistant in inleaf. Answer in the user’s language using readable text or Markdown with LaTeX math. This is explanation mode. Return the answer directly and propose no file edits.'
        : SYSTEM_PROMPT,
    messages: [{ role: 'user', content: [{ type: 'text', text: userPrompt }] }],
    signal: options.signal,
  });
  const parsed = parseProposalReply(result.text);
  // Bind edits to the exact inputs used for generation, even when disk changes mid-request.
  const allowed = new Map(context.map((file) => [file.path, file]));
  const filtered = [];
  const scopeRejected = [];
  for (const edit of parsed.edits) {
    const file = allowed.get(edit.path);
    if (!file || file.truncated || mode === 'explain') {
      scopeRejected.push({
        path: edit.path,
        reason: '文件超出上下文范围、内容已截断或当前为解释模式',
      });
      continue;
    }
    let content = edit.content;
    if (scope === 'selection') {
      if (
        !selection ||
        selection.path !== edit.path ||
        !Number.isInteger(selection.start) ||
        !Number.isInteger(selection.end) ||
        file.text.slice(selection.start, selection.end) !== selection.text
      ) {
        scopeRejected.push({ path: edit.path, reason: '选区已变化，请重新选择' });
        continue;
      }
      const prefix = file.text.slice(0, selection.start);
      const suffix = file.text.slice(selection.end);
      if (
        typeof content !== 'string' ||
        !content.startsWith(prefix) ||
        !content.endsWith(suffix) ||
        content.length < prefix.length + suffix.length
      ) {
        scopeRejected.push({ path: edit.path, reason: '建议修改超出了选区' });
        continue;
      }
    }
    const disk = await readProjectFile(project.path, edit.path, 2 * 1024 * 1024);
    if (disk.text !== file.text) {
      scopeRejected.push({ path: edit.path, reason: '生成期间文件已变化，请重试' });
      continue;
    }
    filtered.push(edit);
  }
  const materialized = await materializeEdits(project.path, filtered);
  materialized.rejected.push(...scopeRejected);
  const proposal = {
    id: randomUUID(),
    projectId: project.id,
    source,
    createdAt: Date.now(),
    model: `${result.provider}/${result.model}`,
    message:
      parsed.message ||
      (materialized.files.length > 0
        ? 'Proposed edits are ready for review.'
        : 'No changes proposed.'),
    notes: parsed.notes,
    scope,
    files: materialized.files,
    rejected: materialized.rejected,
  };
  store.add(proposal);
  return publicProposal(proposal);
}
