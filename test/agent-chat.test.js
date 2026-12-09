import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentChat } from '../lib/agent-chat.js';

function harness() {
  let saved,
    failSend = false,
    activeResolve;
  const ids = [],
    handles = new Map(),
    contexts = [],
    executions = [],
    listeners = new Map();
  const make = (id, options = {}) => {
    let model = options.agentOptions;
    const messages = handles.get(id)?.messages || [];
    const handle = {
      messages,
      dispose: async () => {},
      agent: {
        id,
        model: {
          current: () => model,
          select: (selection) => {
            model = selection;
          },
        },
        inject: (event) => {
          assert.equal(event.role, 'user');
          assert.ok(event.id);
          assert.equal(event.source.kind, 'inleaf-context');
          contexts.push(event.content[0].text);
        },
        followup: (event) => {
          assert.equal(event.role, 'user');
          assert.ok(event.id);
          if (failSend) throw new Error('delivery failed');
          assert.ok(model?.provider && model?.model, 'DSH requires an explicit route');
          messages.push({ role: 'user', content: event.content });
        },
        whenIdle: () =>
          new Promise((resolve) => {
            activeResolve = resolve;
          }),
        cancel: () => activeResolve?.(),
      },
    };
    const tool = { parameters: { properties: {} }, execute: (args) => executions.push(args) };
    let restricted, registered;
    options.setup?.(
      {
        inject: (_deps, fn) =>
          fn({
            tools: {
              get: () => tool,
              restrict: (value) => {
                restricted = value.allow;
              },
              register: (value) => {
                registered = value;
              },
            },
          }),
        on: (event, fn) => listeners.set(event, fn),
      },
      handle.agent,
    );
    handle.restricted = restricted;
    handle.tool = registered;
    handles.set(id, handle);
    return handle;
  };
  const chat = createAgentChat({
    getAgents: () => ({
      create: async (opts) => make(opts.sessionId, opts),
      resume: async (opts) => make(opts.resumeSessionId, opts),
    }),
    getSession: () => ({
      get: (id) => ({
        deriveMessages: () => [
          ...(handles.get(id)?.messages || []),
          {
            role: 'user',
            source: { kind: 'runtime-context' },
            content: [{ type: 'text', text: 'internal context must stay hidden' }],
          },
        ],
      }),
    }),
    getModel: (params) => params.model || { provider: 'configured', model: 'writer' },
    readSessionId: async () => saved,
    readSessionIds: async () => ids,
    writeSessionId: async (_p, id) => {
      saved = id;
      if (!ids.includes(id)) ids.push(id);
    },
  });
  return {
    chat,
    handles,
    contexts,
    executions,
    listeners,
    finish: async () => {
      activeResolve?.();
      await new Promise((resolve) => setImmediate(resolve));
    },
    fail: () => {
      failSend = true;
    },
  };
}
const project = { id: 'paper', path: '/paper', name: 'Paper', mainFile: 'main.tex' };

test('DSH uses a configured model, pins tools to the paper and preserves review-only writes', async () => {
  const h = harness();
  try {
    const state = await h.chat.send(project, {
      instruction: '润色选区',
      path: 'intro.tex',
      scope: 'selection',
      selection: { text: 'draft' },
    });
    const handle = h.handles.get(state.sessionId);
    assert.deepEqual(handle.agent.model.current(), { provider: 'configured', model: 'writer' });
    assert.equal(handle.restricted, undefined);
    handle.tool.execute({ action: 'read', path: 'main.tex', projectId: 'other' });
    handle.tool.execute({ action: 'inspect_pdf', page: 1, projectId: 'other' });
    assert.equal(h.executions[0].projectId, 'paper');
    assert.equal(h.executions[1].projectId, 'paper');
    assert.equal((await h.chat.state(project)).activity, '正在渲染 PDF 页面…');
    assert.throws(() => handle.tool.execute({ action: 'applyProposal' }), /不属于/);
    assert.match(h.contexts[0], /仅处理选区/);
    assert.match(h.contexts[0], /draft/);
    assert.equal(state.running, true);
    assert.equal(state.messages.length, 1);
    await assert.rejects(h.chat.send(project, { instruction: 'duplicate' }), /正在回复/);
    await h.finish();
    await h.chat.send(project, {
      instruction: '切换模型',
      model: { provider: 'other', model: 'editor', reasoningEffort: 'high' },
    });
    assert.equal(handle.agent.model.current().model, 'editor');
    assert.equal(handle.agent.model.current().reasoningEffort, 'high');
    await h.chat.cancel(project);
    const canceled = await h.chat.state(project);
    assert.equal(canceled.running, false);
    assert.equal(canceled.activity, '');
  } finally {
    await h.chat.dispose();
  }
});

test('DSH history switches back to the same native session and repairs legacy model-less sessions', async () => {
  const h = harness();
  try {
    const first = await h.chat.send(project, { instruction: 'First paper question' });
    await h.finish();
    const second = await h.chat.ensure(project, { fresh: true });
    assert.notEqual(second.sessionId, first.sessionId);
    assert.equal(second.conversations.length, 2);
    const restored = await h.chat.ensure(project, { conversationId: first.sessionId });
    assert.equal(restored.sessionId, first.sessionId);
    assert.equal(restored.messages[0].text, 'First paper question');
    assert.equal(h.handles.get(first.sessionId).agent.model.current().model, 'writer');
    await assert.rejects(h.chat.ensure(project, { conversationId: 'unrelated' }), /不属于/);
  } finally {
    await h.chat.dispose();
  }
});

test('DSH synchronous delivery failures clear the running state', async () => {
  const h = harness();
  h.fail();
  try {
    await assert.rejects(h.chat.send(project, { instruction: 'test' }), /delivery failed/);
    const state = await h.chat.state(project);
    assert.equal(state.running, false);
    assert.match(state.error, /delivery failed/);
  } finally {
    await h.chat.dispose();
  }
});
