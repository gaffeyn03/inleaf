import test from 'node:test';
import assert from 'node:assert/strict';
import { createCodexModels } from '../lib/codex-models.js';
import { streamModel } from '../lib/ai.js';

function harness(onTurn) {
  const calls = [];
  let hooks;
  let nextThread = 0;
  const rpc = {
    write() {},
    dispose() {},
    async request(method, params) {
      calls.push({ method, params });
      if (method === 'initialize') return {};
      if (method === 'account/read') return { account: { type: 'chatgpt' } };
      if (method === 'config/read')
        return {
          config: { mcp_servers: { unrelated: { command: 'node', env: { SECRET: 'test' } } } },
        };
      if (method === 'model/list')
        return {
          data: [
            {
              id: 'reviewer',
              displayName: 'Reviewer',
              isDefault: true,
              defaultReasoningEffort: 'low',
              supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }],
            },
          ],
        };
      if (method === 'thread/start')
        return { thread: { id: `verification-${++nextThread}` }, sandbox: { type: 'readOnly' } };
      if (method === 'turn/start') {
        hooks.onEvent('turn/started', { threadId: params.threadId, turn: { id: 'turn' } });
        onTurn?.(params, (method, value) =>
          hooks.onEvent(method, { threadId: params.threadId, ...value }),
        );
        return { turn: { id: 'turn' } };
      }
      if (method === 'turn/interrupt') {
        hooks.onEvent('turn/completed', {
          threadId: params.threadId,
          turn: { id: 'turn', status: 'interrupted' },
        });
        return {};
      }
      if (method === 'thread/unsubscribe') return { status: 'unsubscribed' };
      throw new Error('Unexpected RPC ' + method);
    },
  };
  const models = createCodexModels({
    rpcFactory(_command, options) {
      hooks = options;
      return rpc;
    },
  });
  return { models, calls, invoke: (...args) => hooks.onRequest(...args) };
}

function complete(emit, text) {
  emit('item/completed', {
    item: { id: 'answer', type: 'agentMessage', phase: 'final_answer', text },
  });
  emit('turn/completed', { turn: { id: 'turn', status: 'completed' } });
}

test('citation model selection and effort use an isolated ephemeral Codex job', async () => {
  const h = harness((_params, emit) => {
    emit('item/completed', {
      item: { id: 'progress', type: 'agentMessage', text: 'Checking sources' },
    });
    complete(emit, '{"status":"verified","summary":"作者缩写与原文一致","evidenceIndexes":[0]}');
  });
  try {
    const [first, second] = await Promise.all([
      h.models.listModels('codex'),
      h.models.listModels('codex'),
    ]);
    assert.equal(first[0].id, second[0].id);
    assert.equal(h.calls.filter((call) => call.method === 'initialize').length, 1);
    assert.equal(
      (await h.models.resolveModelInfo('codex', 'reviewer')).reasoning.efforts[1].id,
      'high',
    );
    const result = await streamModel(
      h.models,
      { provider: 'codex', model: 'reviewer', reasoningEffort: 'high' },
      {
        system: 'Verify only the supplied evidence',
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'Reference and publisher evidence' }] },
        ],
      },
    );
    assert.equal(JSON.parse(result.text).status, 'verified');
    const start = h.calls.find((call) => call.method === 'thread/start').params;
    assert.equal(start.ephemeral, true);
    assert.equal(start.sandbox, 'read-only');
    assert.equal(start.config.web_search, 'disabled');
    assert.equal(start.config.mcp_servers.unrelated.enabled, false);
    assert.equal(start.config.mcp_servers.unrelated.env, undefined);
    assert.equal(start.config['features.shell_tool'], false);
    assert.equal(h.calls.find((call) => call.method === 'turn/start').params.effort, 'high');
    assert.ok(h.calls.some((call) => call.method === 'thread/unsubscribe'));
    await assert.rejects(h.models.resolveModelInfo('other', 'reviewer'), /可用/);
    await assert.rejects(h.invoke('item/fileChange/requestApproval', {}), /不批准/);
  } finally {
    await h.models.dispose();
  }
});

test('Codex citation searches share retrieval and retain only tool-observed source URLs', async () => {
  const h = harness((_params, emit) => {
    emit('item/completed', {
      item: {
        id: 'web',
        type: 'webSearch',
        query: 'paper',
        action: { type: 'openPage', url: 'https://publisher.example/paper' },
      },
    });
    complete(
      emit,
      JSON.stringify({
        sources: [
          {
            url: 'https://publisher.example/paper#citation',
            title: 'Publisher',
            content: 'C. E. Shannon, 1948',
          },
          {
            url: 'https://invented.example/paper',
            title: 'Invented',
            content: 'No visited evidence',
          },
          { url: 'javascript:alert(1)', title: 'Bad', content: 'Bad' },
        ],
      }),
    );
  });
  try {
    const web = h.models.citationWeb({
      entry: { title: 'Paper' },
      model: { provider: 'codex', model: 'reviewer' },
    });
    const [first, second] = await Promise.all([
      web.search({ query: 'title' }),
      web.search({ query: 'doi' }),
    ]);
    assert.equal(first.sources.length, 1);
    assert.deepEqual(first, second);
    assert.equal(first.sources[0].url, 'https://publisher.example/paper');
    assert.equal(h.calls.filter((call) => call.method === 'turn/start').length, 1);
    assert.equal(
      (await web.fetch({ url: 'https://publisher.example/paper' })).content,
      'C. E. Shannon, 1948',
    );
    assert.equal(h.calls.filter((call) => call.method === 'turn/start').length, 1);
    assert.equal(
      h.calls.find((call) => call.method === 'thread/start').params.config.web_search,
      'live',
    );
  } finally {
    await h.models.dispose();
  }
});

test('cancelling one model job interrupts and unsubscribes it without poisoning the next job', async () => {
  let ready;
  const started = new Promise((resolve) => {
    ready = resolve;
  });
  let count = 0;
  const h = harness((_params, emit) => {
    if (++count === 1) ready();
    else complete(emit, 'Next result');
  });
  const controller = new AbortController();
  const request = {
    system: 'Verify supplied data',
    messages: [{ content: [{ type: 'text', text: 'Paper' }] }],
  };
  try {
    const first = streamModel(
      h.models,
      { provider: 'codex', model: 'reviewer' },
      { ...request, signal: controller.signal },
    );
    await started;
    controller.abort();
    await assert.rejects(first, /取消|中止/);
    assert.ok(h.calls.some((call) => call.method === 'turn/interrupt'));
    assert.ok(h.calls.some((call) => call.method === 'thread/unsubscribe'));
    assert.equal(
      (await streamModel(h.models, { provider: 'codex', model: 'reviewer' }, request)).text,
      'Next result',
    );
  } finally {
    await h.models.dispose();
  }
});
