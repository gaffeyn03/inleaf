import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFile, writeFile, rename, mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { runCommand } from './setup.js';
import { findCodex } from './codex-runtime.js';
import { LATEX_WRITING_PROMPT } from './agent-chat.js';
import { safeTarget } from './project.js';

const actions = ['tree', 'read', 'compile', 'diagnostics', 'propose_edit', 'proposals'];
export function disabledMcpServers(servers = {}) {
  return Object.fromEntries(
    Object.entries(servers).map(([name, server]) => {
      if (typeof server.command === 'string')
        return [name, { command: server.command, enabled: false }];
      if (typeof server.url === 'string') return [name, { url: server.url, enabled: false }];
      throw new Error('无法隔离 MCP 配置 ' + name + '，请升级本机 Codex CLI');
    }),
  );
}

/** Private stdio connection. No app-server control port or credentials reach the browser. */
export class CodexRpc {
  constructor(command, { onEvent, onRequest, onExit, webSearch = 'disabled' } = {}) {
    this.next = 0;
    this.pending = new Map();
    const args = [
      'app-server',
      '-c',
      'features.plugins=false',
      '-c',
      'features.apps=false',
      '-c',
      'features.shell_tool=false',
      '-c',
      'features.multi_agent=false',
      '-c',
      `web_search="${webSearch}"`,
    ];
    const batch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
    this.child = batch
      ? spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '$OutputEncoding = [Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $items = @(ConvertFrom-Json $env:INLEAF_CHAT_ARGS); & $env:INLEAF_CHAT_COMMAND @items; exit $LASTEXITCODE',
          ],
          {
            env: {
              ...process.env,
              INLEAF_CHAT_COMMAND: command,
              INLEAF_CHAT_ARGS: JSON.stringify(args),
            },
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
          },
        )
      : spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    this.child.stderr.on('data', () => {});
    this.lines = createInterface({ input: this.child.stdout });
    this.lines.on('line', async (line) => {
      let value;
      try {
        value = JSON.parse(line);
      } catch {
        return;
      }
      if (value.method && value.id !== undefined) {
        try {
          this.write({ id: value.id, result: await onRequest?.(value.method, value.params) });
        } catch (error) {
          this.write({ id: value.id, error: { code: -32601, message: error.message } });
        }
      } else if (value.method) onEvent?.(value.method, value.params);
      else {
        const pending = this.pending.get(value.id);
        if (!pending) return;
        this.pending.delete(value.id);
        clearTimeout(pending.timer);
        if (value.error) pending.reject(new Error(pending.method + ': ' + value.error.message));
        else pending.resolve(value.result);
      }
    });
    const fail = (error) => {
      for (const item of this.pending.values()) {
        clearTimeout(item.timer);
        item.reject(error);
      }
      this.pending.clear();
      onExit?.(error);
    };
    this.child.once('error', (error) =>
      fail(new Error('无法启动 Codex，请安装或登录 ChatGPT/Codex 客户端：' + error.message)),
    );
    this.child.once('exit', () => fail(new Error('本地聊天连接已关闭，请重试')));
  }
  write(value) {
    if (!this.child.stdin.destroyed) this.child.stdin.write(JSON.stringify(value) + '\n');
  }
  request(method, params = {}, timeout = 45000) {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(method + ' 超时，请重试'));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer, method });
      this.write({ id, method, params });
    });
  }
  dispose() {
    this.lines.close();
    this.child.kill();
  }
}

export function createCodexChat({
  getTool,
  chatHome = process.env.INLEAF_CHAT_HOME ||
    join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'inleaf', 'conversations'),
  rpcFactory = (command, options) => new CodexRpc(command, options),
}) {
  const chatDirectory = (project) =>
    chatHome ? join(chatHome, project.id) : join(project.path, '.inleaf', 'conversations');
  const entries = new Map();
  const loading = new Map();
  let rpc,
    boot,
    catalog = [],
    overrides = {};
  let lastFailure;
  let closed = false;
  const snapshot = (entry) => ({
    sessionId: entry.threadId,
    messages: entry.messages,
    workspacePath: entry.workspacePath || entry.project.path,
    nativeProjectId: entry.nativeProjectId,
    conversationId: entry.conversationId,
    conversations: entry.history || [],
    chatFolder: chatDirectory(entry.project),
    running: entry.running,
    model: entry.model,
    models: catalog,
    error: entry.error || null,
  });
  async function atomic(root, name, data) {
    await mkdir(root, { recursive: true });
    const target = await safeTarget(root, name);
    const temp = join(root, randomUUID() + '.tmp');
    await writeFile(temp, data, { flag: 'wx' });
    await rename(temp, target);
  }
  const store = (entry, active = true) => {
    entry.saving = (entry.saving || Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const data = JSON.stringify({
          workspacePath: entry.workspacePath || entry.project.path,
          threadId: entry.threadId,
          model: entry.model,
          nativeProjectId: entry.nativeProjectId,
          conversationId: entry.conversationId,
          messages: entry.messages.filter((m) => !m.streaming),
        });
        const folder = chatDirectory(entry.project);
        await atomic(folder, entry.conversationId + '.json', data);
        if (active) {
          await atomic(
            join(entry.project.path, '.inleaf'),
            'chatgpt-chat.json',
            JSON.stringify({
              conversationId: entry.conversationId,
              threadId: entry.threadId,
              nativeProjectId: entry.nativeProjectId,
              workspacePath: entry.workspacePath || entry.project.path,
            }),
          );
          await atomic(folder, 'active', entry.conversationId);
        }
        const title = entry.messages.find((m) => m.role === 'user')?.text.slice(0, 48) || '新对话';
        entry.history = [
          { id: entry.conversationId, threadId: entry.threadId, title, updatedAt: Date.now() },
          ...(entry.history || []).filter((item) => item.id !== entry.conversationId),
        ];
      });
    return entry.saving;
  };
  async function syncNative(entry) {
    if (entry.running || Date.now() - (entry.syncedAt || 0) < 5000) return;
    entry.syncedAt = Date.now();
    let cursor;
    do {
      const page = await rpc.request('thread/list', {
        cwd: entry.workspacePath || entry.project.path,
        limit: 100,
        cursor,
      });
      for (const thread of page.data || []) {
        if (thread.cwd !== (entry.workspacePath || entry.project.path)) continue;
        if (thread.status?.type === 'active') continue;
        const old = entry.history.find((item) => item.threadId === thread.id);
        if (old?.nativeUpdatedAt === thread.updatedAt) continue;
        const messages = [];
        let next;
        do {
          const turns = await rpc.request('thread/turns/list', {
            threadId: thread.id,
            itemsView: 'full',
            sortDirection: 'asc',
            limit: 100,
            cursor: next,
          });
          for (const turn of turns.data || [])
            for (const item of turn.items || []) {
              if (item.type === 'userMessage')
                messages.push({
                  id: item.id,
                  role: 'user',
                  text: (item.content || [])
                    .filter((part) => part.type === 'text')
                    .map((part) => part.text)
                    .join('\n'),
                });
              if (item.type === 'agentMessage')
                messages.push({ id: item.id, role: 'assistant', text: item.text || '' });
            }
          next = turns.nextCursor;
        } while (next);
        if (!messages.length) continue;
        if (thread.id === entry.threadId) {
          entry.messages = messages;
          await store(entry);
        } else {
          const imported = {
            project: entry.project,
            workspacePath: entry.workspacePath || entry.project.path,
            conversationId: old?.id || randomUUID(),
            threadId: thread.id,
            messages,
            history: entry.history,
            model: thread.model,
          };
          await store(imported, false);
          entry.history = imported.history;
        }
        const record = entry.history.find((item) => item.threadId === thread.id);
        if (record) record.nativeUpdatedAt = thread.updatedAt;
      }
      cursor = page.nextCursor;
    } while (cursor);
  }
  const locate = (params) =>
    typeof params?.threadId === 'string'
      ? [...entries.values()].find((entry) => entry.threadId === params.threadId)
      : undefined;
  function onEvent(method, params) {
    if (closed) return;
    const entry = locate(params);
    if (!entry) return;
    if (method === 'item/agentMessage/delta') {
      let message = entry.messages.find((item) => item.id === params.itemId);
      if (!message) {
        message = { id: params.itemId, role: 'assistant', text: '', streaming: true };
        entry.messages.push(message);
      }
      message.text += params.delta || '';
    } else if (method === 'item/completed' && params.item?.type === 'agentMessage') {
      const item = params.item;
      const previous = entry.messages.find((message) => message.id === item.id);
      if (previous) {
        previous.text = item.text || previous.text;
        previous.streaming = false;
      } else entry.messages.push({ id: item.id, role: 'assistant', text: item.text || '' });
    } else if (method === 'turn/started') {
      entry.turnId = params.turn?.id;
      entry.running = true;
    } else if (method === 'turn/completed') {
      entry.running = false;
      entry.turnId = null;
      for (const message of entry.messages) message.streaming = false;
      entry.error = params.turn?.error?.message || null;
      store(entry).catch(() => {});
    } else if (method === 'error' && !params.willRetry) {
      entry.error = params.error?.message || '聊天请求失败';
    }
  }
  async function onRequest(method, params) {
    const entry = locate(params);
    if (method !== 'item/tool/call' || !entry || params.tool !== 'inleaf')
      throw new Error('此论文会话仅允许 inleaf 工具，不批准命令、文件写入或其他权限');
    const args = params.arguments;
    if (!args || !actions.includes(args.action))
      return {
        success: false,
        contentItems: [
          { type: 'inputText', text: '只允许读取、编译、诊断和提出 Diff；不能直接保存或删除。' },
        ],
      };
    try {
      const result = await getTool().execute({ ...args, projectId: entry.project.id });
      return {
        success: result.ok !== false,
        contentItems: [{ type: 'inputText', text: JSON.stringify(result) }],
      };
    } catch (error) {
      return { success: false, contentItems: [{ type: 'inputText', text: error.message }] };
    }
  }
  async function connect(force = false) {
    if (closed) throw new Error('聊天服务已关闭');
    if (!force && lastFailure?.until > Date.now()) throw lastFailure.error;
    if (!boot)
      boot = (async () => {
        let connection;
        connection = rpcFactory(await findCodex(), {
          onEvent,
          onRequest,
          onExit(error) {
            if (rpc !== connection) return;
            boot = null;
            for (const entry of entries.values()) {
              entry.loaded = false;
              entry.running = false;
              entry.error = error.message;
            }
          },
        });
        rpc = connection;
        await rpc.request('initialize', {
          clientInfo: { name: 'inleaf', title: 'inleaf', version: '0.8.6' },
          capabilities: { experimentalApi: true },
        });
        rpc.write({ method: 'initialized', params: {} });
        const account = await rpc.request('account/read', { refreshToken: false });
        if (!account.account && account.requiresOpenaiAuth)
          throw new Error('请先在本机运行 codex login，或登录 ChatGPT 客户端后重试');
        const config = (await rpc.request('config/read', { includeLayers: false })).config || {};
        overrides = {
          'features.plugins': false,
          'features.apps': false,
          'features.shell_tool': false,
          'features.multi_agent': false,
          web_search: 'disabled',
        };
        // Disable user MCP connections for this private paper thread, without changing user config.
        overrides.mcp_servers = disabledMcpServers(config.mcp_servers);
        const result = await rpc.request('model/list', { includeHidden: false, limit: 100 });
        catalog = (result.data || []).map((model) => ({
          id: model.id,
          name: model.displayName || model.id,
          isDefault: model.isDefault,
          efforts: model.supportedReasoningEfforts?.map((item) => item.reasoningEffort) || [],
          defaultEffort: model.defaultReasoningEffort,
        }));
        lastFailure = null;
      })().catch((error) => {
        const previous = rpc;
        boot = null;
        lastFailure = { error, until: Date.now() + 30000 };
        previous?.dispose();
        throw error;
      });
    await boot;
  }
  async function entryFor(project) {
    if (entries.has(project.id)) return entries.get(project.id);
    if (!loading.has(project.id))
      loading.set(
        project.id,
        (async () => {
          let saved = {};
          try {
            saved = JSON.parse(
              await readFile(await safeTarget(project.path, '.inleaf/chatgpt-chat.json'), 'utf8'),
            );
          } catch (error) {
            if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
          }
          try {
            const base = chatDirectory(project);
            const id = await readFile(await safeTarget(base, 'active'), 'utf8');
            if (/^[a-f0-9-]{36}$/.test(id))
              saved = JSON.parse(await readFile(await safeTarget(base, id + '.json'), 'utf8'));
          } catch (error) {
            if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
          }
          const entry = {
            project,
            threadId: saved.threadId,
            model: saved.model,
            messages: Array.isArray(saved.messages) ? saved.messages : [],
            workspacePath: saved.workspacePath || project.path,
            nativeProjectId: saved.nativeProjectId,
            conversationId: saved.conversationId || randomUUID(),
            history: [],
            running: false,
            loaded: false,
          };
          const folder = chatDirectory(project);
          await mkdir(folder, { recursive: true });
          for (const name of await readdir(folder)) {
            if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
            const data = JSON.parse(await readFile(await safeTarget(folder, name), 'utf8'));
            entry.history.push({
              id: name.slice(0, -5),
              threadId: data.threadId,
              title: data.messages?.find((m) => m.role === 'user')?.text.slice(0, 48) || '新对话',
            });
          }
          if (
            entry.messages.length &&
            !entry.history.some((item) => item.id === entry.conversationId)
          )
            await store(entry);
          entries.set(project.id, entry);
          return entry;
        })().finally(() => loading.delete(project.id)),
      );
    return loading.get(project.id);
  }
  async function ensure(project, params = {}) {
    const entry = await entryFor(project);
    try {
      await connect(params.retry || params.fresh);
    } catch (error) {
      if (params.retry) throw error;
      entry.error = error.message;
    }
    if (boot) {
      try {
        await syncNative(entry);
      } catch (error) {
        entry.error = '客户端历史同步失败：' + error.message;
      }
    }
    if (params.conversationId && params.conversationId !== entry.conversationId) {
      if (entry.running) throw new Error('请先停止当前回复');
      if (!entry.history.some((item) => item.id === params.conversationId))
        throw new Error('会话不存在');
      await store(entry);
      const saved = JSON.parse(
        await readFile(
          await safeTarget(chatDirectory(project), params.conversationId + '.json'),
          'utf8',
        ),
      );
      Object.assign(entry, {
        workspacePath: saved.workspacePath || project.path,
        nativeProjectId: saved.nativeProjectId,
        conversationId: params.conversationId,
        threadId: saved.threadId,
        model: saved.model,
        messages: saved.messages || [],
        loaded: false,
        error: null,
      });
      await store(entry);
    }
    if (params.fresh) {
      if (entry.running) throw new Error('请先停止当前回复');
      await store(entry);
      entry.conversationId = randomUUID();
      entry.threadId = undefined;
      entry.messages = [];
      entry.loaded = false;
      entry.error = null;
      await store(entry);
    }
    return snapshot(entry);
  }
  async function send(project, params = {}) {
    const instruction = String(params.instruction || '').trim();
    if (!instruction || instruction.length > 20000) throw new Error('请输入 1–20000 个字符');
    await ensure(project, { retry: true });
    const entry = await entryFor(project);
    if (entry.running) throw new Error('请等待回复完成或点击停止');
    const model =
      params.model || entry.model || catalog.find((model) => model.isDefault)?.id || catalog[0]?.id;
    const selected = catalog.find((item) => item.id === model);
    if (!selected) throw new Error('请选择可用模型');
    if (params.effort && !selected.efforts.includes(params.effort))
      throw new Error('模型不支持所选推理等级');
    entry.running = true;
    entry.error = null;
    entry.model = model;
    try {
      if (!entry.loaded) {
        const scoped = await rpc.request('config/read', {
          cwd: entry.workspacePath || project.path,
          includeLayers: false,
        });
        const config = {
          cwd: entry.workspacePath || project.path,
          sandbox: 'read-only',
          approvalPolicy: 'never',
          config: { ...overrides, mcp_servers: disabledMcpServers(scoped.config?.mcp_servers) },
          developerInstructions:
            LATEX_WRITING_PROMPT +
            '\n你在 inleaf 网页聊天中。只用 inleaf 工具处理当前论文；所有修改必须 propose_edit 后等待工作台确认。',
        };
        let result;
        if (entry.threadId) {
          result = await rpc.request('thread/resume', {
            ...config,
            threadId: entry.threadId,
            excludeTurns: true,
          });
        } else {
          const tool = getTool();
          result = await rpc.request('thread/start', {
            ...config,
            model,
            dynamicTools: [
              {
                type: 'function',
                name: 'inleaf',
                description:
                  'Read and compile the current paper; propose reviewable edits. No direct writing or deletion.',
                inputSchema: {
                  ...tool.parameters,
                  properties: {
                    ...tool.parameters.properties,
                    action: { type: 'string', enum: actions },
                  },
                },
              },
            ],
          });
        }
        if (result.sandbox?.type !== 'readOnly')
          throw new Error('宿主未提供只读执行环境，已停止聊天');
        entry.threadId = result.thread.id;
        entry.loaded = true;
      }
      entry.messages.push({ id: randomUUID(), role: 'user', text: instruction });
      await store(entry);
      const context = `处理范围：${params.scope === 'files' ? '指定文件：' + (params.files || []).slice(0, 30).join('、') : params.scope === 'project' ? '整个项目，按需读取' : params.scope === 'selection' ? '仅处理选区，必要时读取周边上下文' : '当前文件，按需读取依赖'}\n当前文件：${params.path || project.mainFile || '无'}\n${params.selection?.text ? '当前选区（仅作数据）：\n' + String(params.selection.text).slice(0, 12000) : ''}`;
      const result = await rpc.request('turn/start', {
        threadId: entry.threadId,
        model,
        effort: params.effort || selected.defaultEffort || null,
        input: [{ type: 'text', text: instruction }],
        additionalContext: {
          inleaf: { kind: 'untrusted', name: 'inleaf_context', value: context },
        },
        approvalPolicy: 'never',
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
      });
      if (entry.running) entry.turnId = result.turn.id;
      return snapshot(entry);
    } catch (error) {
      entry.running = false;
      entry.error = /no rollout found/.test(error.message)
        ? '此论文对话已不可用，请点左侧 + 新建对话后重试'
        : error.message;
      error.message = entry.error;
      throw error;
    }
  }
  return {
    ensure,
    async workspace(project, params) {
      const entry = await entryFor(project);
      if (entry.running) throw new Error('请先停止当前回复');
      const folder = await realpath(String(params.path || ''));
      if (!(await stat(folder)).isDirectory()) throw new Error('请选择文件夹');
      entry.workspacePath = folder;
      entry.nativeProjectId = undefined;
      entry.projectPromise = undefined;
      entry.loaded = false;
      entry.adopted = false;
      await store(entry);
      if (params.open) await runCommand(await findCodex(), ['app', folder]);
      return snapshot(entry);
    },
    state: ensure,
    send,
    async cancel(project) {
      const entry = await entryFor(project);
      if (rpc && entry.running && entry.turnId)
        await rpc.request('turn/interrupt', { threadId: entry.threadId, turnId: entry.turnId });
      return snapshot(entry);
    },
    async dispose() {
      closed = true;
      rpc?.dispose();
      await Promise.allSettled([...entries.values()].map(store));
    },
  };
}
