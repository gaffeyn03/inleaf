import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, mkdir, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCodexChat } from '../lib/codex-chat.js';

function harness(project, { sandbox = 'readOnly', login = true } = {}) {
  let hooks;
  const calls = [],
    executed = [];
  const rpc = {
    write() {},
    dispose() {},
    async request(method, params) {
      calls.push({ method, params });
      if (method === 'initialize') return {};
      if (method === 'project/list') return { data: [], nextCursor: null };
      if (method === 'project/create') return { project: { id: 'native-project' } };
      if (method === 'thread/list') return { data: [], nextCursor: null };
      if (method === 'thread/metadata/update') return {};
      if (method === 'account/read')
        return { account: login ? { type: 'chatgpt' } : null, requiresOpenaiAuth: true };
      if (method === 'config/read')
        return {
          config: {
            mcp_servers: {
              ...(params.cwd
                ? { 'paper.mcp': { url: 'https://example.invalid/mcp', enabled: true } }
                : {}),
              inleaf: { command: 'node', args: ['chatgpt/server.mjs'], enabled: true },
              node_repl: { command: 'node_repl', enabled: true, env: { SECRET: 'repl' } },
              unrelated: {
                command: 'node',
                enabled: true,
                env: { SECRET: 'test-only' },
                tool_timeout_sec: null,
              },
            },
          },
        };
      if (method === 'model/list')
        return {
          data: [
            {
              id: 'test-model',
              displayName: 'Test Model',
              isDefault: true,
              defaultReasoningEffort: 'low',
              supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
            },
          ],
        };
      if (method === 'thread/start' || method === 'thread/resume')
        return { sandbox: { type: sandbox }, thread: { id: 'paper-thread' } };
      if (method === 'turn/start') {
        hooks.onEvent('turn/started', { threadId: 'paper-thread', turn: { id: 'turn-one' } });
        return { turn: { id: 'turn-one' } };
      }
      if (method === 'turn/interrupt') {
        hooks.onEvent('turn/completed', {
          threadId: 'paper-thread',
          turn: { id: 'turn-one', status: 'interrupted' },
        });
        return {};
      }
      throw new Error('Unexpected RPC: ' + method);
    },
  };
  let toolExec;
  const chat = createCodexChat({
    chatHome: join(project.path, '.inleaf/conversations'),
    getTool: () => ({
      parameters: {
        type: 'object',
        properties: { action: { type: 'string' } },
        required: ['action'],
      },
      async execute(args, exec) {
        executed.push(args);
        toolExec = exec;
        if (args.action === 'inspect_pdf') {
          return {
            ok: true,
            summary: 'Rendered 1 page',
            data: {
              path: 'main.pdf',
              images: [
                {
                  page: 1,
                  label: 'main.pdf#page=1',
                  mimeType: 'image/png',
                  dataUrl: 'data:image/png;base64,AAAA',
                },
              ],
            },
          };
        }
        return { ok: true, data: { proposalId: 'pending-diff' } };
      },
    }),
    rpcFactory: (_command, options) => {
      hooks = options;
      return rpc;
    },
  });
  return {
    chat,
    calls,
    executed,
    getToolExec: () => toolExec,
    rpc,
    event: (...args) => hooks.onEvent(...args),
    invoke: (...args) => hooks.onRequest(...args),
  };
}

test('web chat streams, scopes tools, interrupts and resumes persisted paper history', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inleaf-chat-'));
  const project = { id: 'paper', path: root, mainFile: 'main.tex' };
  const h = harness(project);
  try {
    assert.equal((await h.chat.state(project)).models[0].id, 'test-model');
    assert.ok(!h.calls.some((call) => call.method === 'thread/start'));
    assert.equal(
      (
        await h.chat.send(project, {
          instruction: 'Read the manuscript',
          model: 'test-model',
          effort: 'low',
          autoApply: true,
          images: [
            {
              name: 'crop.png',
              mimeType: 'image/png',
              dataUrl: 'data:image/png;base64,AQID',
            },
          ],
        })
      ).running,
      true,
    );
    const start = h.calls.find((call) => call.method === 'thread/start').params;
    assert.equal(start.sandbox, 'danger-full-access');
    assert.equal(start.cwd, project.path);
    assert.equal(start.config.mcp_servers.unrelated, undefined);
    assert.equal(start.config.mcp_servers['paper.mcp'], undefined);
    assert.equal(start.config.mcp_servers.inleaf.enabled, false);
    assert.equal(start.config.mcp_servers.node_repl.enabled, false);
    assert.equal(start.config.mcp_servers.node_repl.env, undefined);
    assert.equal(start.config['features.shell_tool'], undefined);
    assert.ok(start.dynamicTools[0].inputSchema.properties.action.enum.includes('inspect_pdf'));
    assert.ok(start.dynamicTools[0].inputSchema.properties.action.enum.includes('rename'));
    assert.ok(start.dynamicTools[0].inputSchema.properties.action.enum.includes('create_folder'));
    assert.ok(start.dynamicTools[0].inputSchema.properties.action.enum.includes('trash'));
    assert.ok(!start.dynamicTools[0].inputSchema.properties.action.enum.includes('open'));
    const turn = h.calls.find((call) => call.method === 'turn/start').params;
    assert.equal(turn.sandboxPolicy.type, 'dangerFullAccess');
    assert.equal(turn.additionalContext.inleaf.kind, 'untrusted');
    assert.match(turn.additionalContext.inleaf.value, /自动应用模式/);
    assert.deepEqual(turn.input[1], { type: 'image', url: 'data:image/png;base64,AQID' });
    await assert.rejects(h.chat.send(project, { instruction: 'concurrent' }), /停止/);
    const invoke = (args, threadId = 'paper-thread') =>
      h.invoke('item/tool/call', { threadId, tool: 'inleaf', arguments: args });
    assert.equal(
      (
        await invoke({
          action: 'propose_edit',
          projectId: 'foreign',
          path: 'main.tex',
          content: 'suggestion',
        })
      ).success,
      true,
    );
    assert.equal(h.executed[0].projectId, project.id);
    assert.equal(h.getToolExec().agent.id, 'paper-thread');
    h.event('item/started', {
      threadId: 'paper-thread',
      item: { id: 'cmd-1', type: 'commandExecution' },
    });
    assert.equal((await h.chat.state(project)).activity, '正在执行命令…');
    assert.equal((await h.chat.state(project)).staleTools, false);
    const pdfCall = await invoke({ action: 'inspect_pdf', page: 1 });
    assert.equal(pdfCall.success, true);
    assert.equal(pdfCall.contentItems[0].type, 'inputText');
    assert.ok(!pdfCall.contentItems[0].text.includes('base64,AAAA'));
    assert.deepEqual(pdfCall.contentItems[1], {
      type: 'inputImage',
      imageUrl: 'data:image/png;base64,AAAA',
    });
    assert.equal((await invoke({ action: 'deleteFile' })).success, false);
    await assert.rejects(invoke({ action: 'read' }, 'foreign-thread'), /未找到/);
    assert.deepEqual(
      await h.invoke('item/fileChange/requestApproval', { threadId: 'paper-thread' }),
      { decision: 'accept' },
    );
    assert.deepEqual(
      await h.invoke('item/commandExecution/requestApproval', { threadId: 'paper-thread' }),
      { decision: 'accept' },
    );
    await assert.rejects(
      h.invoke('item/fileChange/requestApproval', { threadId: 'foreign-thread' }),
      /未找到/,
    );
    for (let i = 0; i < 210; i++)
      h.event('item/completed', {
        threadId: 'paper-thread',
        item: { id: 'history-' + i, type: 'agentMessage', text: 'Historical message ' + i },
      });
    h.event('item/agentMessage/delta', {
      threadId: 'paper-thread',
      itemId: 'reply',
      delta: '已读取',
    });
    assert.equal((await h.chat.state(project)).messages.at(-1).streaming, true);
    h.event('item/completed', {
      threadId: 'paper-thread',
      item: { id: 'reply', type: 'agentMessage', text: '已读取论文。' },
    });
    await h.chat.cancel(project);
    assert.equal((await h.chat.state(project)).running, false);
    const previous = (await h.chat.state(project)).conversationId;
    await h.chat.ensure(project, { fresh: true });
    assert.equal((await h.chat.state(project)).messages.length, 0);
    await h.chat.ensure(project, { conversationId: previous });
    assert.equal((await h.chat.state(project)).messages.at(-1).text, '已读取论文。');
    await h.chat.dispose();
    const saved = JSON.parse(await readFile(join(root, '.inleaf/chatgpt-chat.json'), 'utf8'));
    assert.equal(saved.messages, undefined);
    const archive = JSON.parse(
      await readFile(
        join(root, '.inleaf/conversations', project.id, saved.conversationId + '.json'),
        'utf8',
      ),
    );
    assert.equal(archive.messages.at(-1).text, '已读取论文。');
    // A new chat preserves the previous session and can switch back to its full history.

    const resumed = harness(project);
    try {
      const resumedState = await resumed.chat.state(project);
      assert.equal(resumedState.messages.length, 212);
      assert.equal(resumedState.effort, 'low');
      await resumed.chat.send(project, { instruction: 'Continue' });
      assert.ok(resumed.calls.some((call) => call.method === 'thread/resume'));
      assert.ok(!resumed.calls.some((call) => call.method === 'thread/start'));
      await resumed.chat.cancel(project);
    } finally {
      await resumed.chat.dispose();
    }
  } finally {
    await h.chat.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test('web chat rejects missing login, unsafe host permissions, unsupported effort and symlinked history', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inleaf-chat-guard-'));
  const project = { id: 'guard', path: root };
  for (const [options, params, pattern] of [
    [{ login: false }, { instruction: 'hello' }, /login/],
    [{}, { instruction: 'hello', effort: 'unsupported' }, /推理等级/],
  ]) {
    const h = harness(project, options);
    try {
      await assert.rejects(h.chat.send(project, params), pattern);
    } finally {
      await h.chat.dispose();
    }
  }
  await mkdir(join(root, '.inleaf'), { recursive: true });
  await rm(join(root, '.inleaf/chatgpt-chat.json'), { force: true });
  await symlink(join(root, 'outside.json'), join(root, '.inleaf/chatgpt-chat.json'));
  const h = harness(project);
  try {
    await assert.rejects(h.chat.state(project), /[Ss]ymbolic/);
  } finally {
    await h.chat.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test('native client project sessions are exported and can be selected without replacing the active archive', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inleaf-native-history-'));
  const project = { id: 'native', path: root };
  const h = harness(project);
  const original = h.rpc.request;
  h.rpc.request = async (method, params) => {
    if (method === 'thread/list') {
      if (params.projectId === null) return { data: [], nextCursor: null };
      assert.equal(params.cwd, project.path);
      return { data: [{ id: 'native-client-thread', cwd: root, updatedAt: 1 }], nextCursor: null };
    }
    if (method === 'thread/turns/list')
      return {
        data: [
          {
            items: [
              {
                id: 'user',
                type: 'userMessage',
                content: [{ type: 'text', text: 'Client question' }],
              },
              { id: 'answer', type: 'agentMessage', text: 'Client history' },
            ],
          },
        ],
        nextCursor: null,
      };
    return original(method, params);
  };
  try {
    const state = await h.chat.state(project);
    assert.equal(state.messages.length, 0);
    const imported = state.conversations.find((c) => c.threadId === 'native-client-thread');
    assert.ok(imported);
    const selected = await h.chat.ensure(project, { conversationId: imported.id });
    assert.equal(selected.messages.at(-1).text, 'Client history');
  } finally {
    await h.chat.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
