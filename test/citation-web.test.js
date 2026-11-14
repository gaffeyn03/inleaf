import test from 'node:test';
import assert from 'node:assert/strict';
import { createCitationWeb } from '../lib/citation-web.js';

test('DeepSeek structured APIs send the documented bodies and preserve evidence content', async () => {
  const calls = [];
  const web = createCitationWeb({
    getKey: async () => 'test-secret',
    getWeb: () => null,
    fetcher: async (url, options) => {
      calls.push({ url, ...options });
      return {
        ok: true,
        json: async () =>
          url.endsWith('/search')
            ? {
                results: [
                  {
                    title: 'Publisher',
                    url: 'https://example.org/paper',
                    summary: 'Authors and publication',
                    content: 'Full record',
                  },
                ],
              }
            : { title: 'Publisher', content: 'Original page' },
      };
    },
  });
  const result = await web.search({ query: '长'.repeat(150), maxResults: 5 });
  assert.equal(result.provider, 'DeepSeek Search API');
  assert.equal(result.sources[0].content, 'Full record');
  assert.deepEqual(JSON.parse(calls[0].body), {
    query: '长'.repeat(128),
    count: 5,
    need_content: true,
  });
  assert.equal(calls[0].headers.authorization, 'Bearer test-secret');
  const page = await web.fetch({ url: 'https://example.org/paper' });
  assert.equal(page.content, 'Original page');
  assert.deepEqual(JSON.parse(calls[1].body), { url: 'https://example.org/paper' });
});

test('missing credentials and API failures fall back to the configured host provider', async () => {
  for (const key of [undefined, 'test-secret']) {
    let called = 0;
    const web = createCitationWeb({
      getKey: async () => key,
      getWeb: () => ({
        search: async () => {
          called++;
          return { sources: [{ url: 'https://example.org' }] };
        },
      }),
      fetcher: async () => ({ ok: false, status: 503 }),
    });
    const result = await web.search({ query: 'paper' });
    assert.equal(called, 1);
    assert.equal(result.provider, 'DSH 搜索');
    assert.equal(result.sources.length, 1);
    assert.equal(result.warning, key ? 'DeepSeek search HTTP 503' : undefined);
  }
});

test('cancellation never retries with the fallback provider or leaks credentials', async () => {
  const controller = new AbortController();
  const web = createCitationWeb({
    getKey: async () => 'test-secret',
    getWeb: () => ({
      search: async () => {
        assert.fail('Fallback should not run');
      },
    }),
    fetcher: async () => {
      controller.abort();
      throw new Error('Cancelled');
    },
  });
  await assert.rejects(() => web.search({ query: 'paper' }, controller.signal), /Cancelled/);
  const denied = createCitationWeb({
    getKey: async () => 'test-secret',
    getWeb: () => null,
    fetcher: async () => ({ ok: false, status: 401, text: async () => 'test-secret' }),
  });
  await assert.rejects(
    () => denied.search({ query: 'paper' }),
    /^Error: DeepSeek search HTTP 401$/,
  );
});

test('host HTML fetching keeps publisher citation metadata and excludes scripts', async () => {
  const web = createCitationWeb({
    getKey: async () => null,
    getWeb: () => ({
      fetch: async () => ({
        statusCode: 200,
        body: {
          kind: 'html',
          content:
            '<html><head><meta name="citation_author" content="C. E. Shannon"><meta content="1948" name="citation_publication_date"><script>secret script text</script></head><body>A Mathematical Theory of Communication</body></html>',
        },
      }),
    }),
  });
  const result = await web.fetch({ url: 'https://publisher.example/paper' });
  assert.ok(result.content.includes('citation_author: C. E. Shannon'));
  assert.ok(result.content.includes('citation_publication_date: 1948'));
  assert.ok(result.content.includes('A Mathematical Theory of Communication'));
  assert.ok(!result.content.includes('secret script text'));
});
