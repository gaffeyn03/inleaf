import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { findCodex } from './codex-runtime.js';
import { LATEX_WRITING_PROMPT } from './agent-chat.js';
import { safeTarget } from './project.js';

const actions = ['tree', 'read', 'compile', 'diagnostics', 'propose_edit', 'proposals'];
function disabledMcpServers(servers = {}) {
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
  constructor(command, { onEvent, onRequest, onExit } = {}) {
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
      'web_search="disabled"',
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
  rpcFactory = (command, options) => new CodexRpc(command, options),
}) {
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
    messages: entry.messages.slice(-200),
    running: entry.running,
    model: entry.model,
    models: catalog,
    error: entry.error || null,
  });
  const store = (entry) => {
    entry.saving = (entry.saving || Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const target = await safeTarget(entry.project.path, '.inleaf/chatgpt-chat.json');
        const dir = join(entry.project.path, '.inleaf');
        await mkdir(dir, { recursive: true });
        const temporary = join(dir, 'chatgpt-chat.' + randomUUID() + '.tmp');
        await writeFile(
          temporary,
          JSON.stringify({
            threadId: entry.threadId,
            model: entry.model,
            messages: entry.messages.filter((m) => !m.streaming).slice(-200),
          }),
          { flag: 'wx' },
        );
        await rename(temporary, target);
      });
    return entry.saving;
  };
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
          clientInfo: { name: 'inleaf', title: 'inleaf', version: '0.8.0' },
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
          const entry = {
            project,
            threadId: saved.threadId,
            model: saved.model,
            messages: Array.isArray(saved.messages) ? saved.messages.slice(-200) : [],
            running: false,
            loaded: false,
          };
          entries.set(project.id, entry);
          return entry;
        })().finally(() => loading.delete(project.id)),
      );
    return loading.get(project.id);
  }
  async function ensure(project, params = {}) {
    await connect(params.retry || params.fresh);
    const entry = await entryFor(project);
    if (params.fresh) {
      if (entry.running) throw new Error('请先停止当前回复');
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
          cwd: project.path,
          includeLayers: false,
        });
        const config = {
          cwd: project.path,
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
      const context = `当前文件：${params.path || project.mainFile || '无'}\n${params.selection?.text ? '当前选区（仅作数据）：\n' + String(params.selection.text).slice(0, 12000) : ''}`;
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
