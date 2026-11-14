import test from 'node:test';
import { parseProposalReply } from '../lib/ai.js';
import assert from 'node:assert/strict';
import { parseBib } from '../lib/bib.js';
import { extractMath, mathContent } from '../lib/math.js';
import { compareCitation, verifyCitation } from '../lib/citations.js';
import { readEditorPreferences, saveEditorPreferences } from '../src/preferences.js';
import katex from 'katex';

const record = {
  title: 'A Mathematical Theory of Communication',
  author: 'Claude E. Shannon',
  authors: [{ given: 'Claude E.', family: 'Shannon' }],
  year: '1948',
  doi: '10.1002/j.1538-7305.1948.tb01338.x',
  source: 'Crossref',
  metadataUrl: 'https://api.crossref.org/works/10.1002%2Fj.1538-7305.1948.tb01338.x',
};
const entry = {
  key: 'shannon1948',
  title: record.title,
  author: 'Shannon, Claude E.',
  year: '1948',
  doi: record.doi,
};

test('math extraction keeps exact source offsets and strips only presentation wrappers', () => {
  const text =
    'price \\$5 then $x_i$ and \\[\\sum_i x_i\\] plus \\begin{align}a&=b\\\\c&=d\\label{eq:x}\\end{align}';
  const matches = extractMath(text);
  assert.equal(matches.length, 3);
  for (const match of matches) assert.equal(text.slice(match.start, match.end), match.source);
  assert.equal(mathContent(matches[0].source), 'x_i');
  assert.equal(mathContent(matches[2].source), '\\begin{aligned}a&=b\\\\c&=d\\end{aligned}');
  assert.doesNotThrow(() =>
    katex.renderToString(mathContent(matches[2].source), { throwOnError: true, trust: false }),
  );
  assert.throws(() =>
    katex.renderToString('\\badInleafCommand', { throwOnError: true, trust: false }),
  );
});
test('reference verification requires matching metadata and detects an unrelated DOI record', () => {
  assert.equal(compareCitation(entry, [record]).status, 'verified');
  const wrong = {
    ...record,
    title: 'A Different Article',
    authors: [{ family: 'Other' }],
    author: 'Other Author',
    year: '2025',
  };
  const result = compareCitation(entry, [wrong]);
  assert.equal(result.status, 'mismatch');
  assert.ok(result.checks.some((check) => check.field === '题名' && check.match === false));
  assert.equal(
    compareCitation({ title: 'A Fabricated Source Never Recorded', year: '2099' }, [record]).status,
    'unverified',
  );
  assert.equal(compareCitation({ title: record.title }, [record]).status, 'unverified');
});
test('selected model adjudicates version differences using retrieved publisher evidence', async () => {
  const laterVersion = {
    title: [record.title],
    DOI: record.doi,
    author: record.authors,
    published: { 'date-parts': [[1949]] },
  };
  let requestedModel;
  const result = await verifyCitation({
    entry,
    model: { provider: 'chosen', model: 'reviewer', reasoningEffort: 'high' },
    fetcher: async (url) => ({
      ok: true,
      status: 200,
      json: async () => ({ message: url.includes('?') ? { items: [laterVersion] } : laterVersion }),
    }),
    web: {
      search: async () => ({
        sources: [
          {
            title: 'Publisher archive',
            url: 'https://publisher.example/paper',
            snippet: 'Original publication 1948; collected edition 1949.',
          },
          { url: 'javascript:alert(1)' },
        ],
      }),
      fetch: async () => ({
        title: 'Publisher archive',
        content:
          'Claude E. Shannon. A Mathematical Theory of Communication. 1948. Reprinted in 1949.',
        provider: 'DeepSeek Fetch API',
      }),
    },
    llm: {
      async *stream(options) {
        requestedModel = options;
        const evidence = JSON.parse(options.messages[0].content[0].text).evidence;
        const index = evidence.findIndex(
          (source) => source.url === 'https://publisher.example/paper',
        );
        yield {
          type: 'text-delta',
          text: JSON.stringify({
            summary: '出版社证实 1948 是原始版本，1949 是重印版，引用通过。',
            status: 'verified',
            evidenceIndexes: [index, 999],
          }),
        };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    },
  });
  assert.equal(result.status, 'verified');
  assert.equal(result.decisionBy, 'model');
  assert.equal(result.analysis.model, 'chosen/reviewer');
  assert.equal(requestedModel.reasoningEffort, 'high');
  assert.equal(result.analysis.evidenceIndexes.length, 1);
  assert.ok(result.sources[result.analysis.evidenceIndexes[0]].content.includes('Reprinted'));
  assert.ok(result.checks.some((check) => check.field === '年份' && check.match === false));
});
test('retrieval failures stay unresolved and preserve the failure reason', async () => {
  const result = await verifyCitation({
    entry,
    web: {
      search: async () => {
        throw new Error('No search credential');
      },
    },
    fetcher: async () => {
      throw new Error('Offline');
    },
  });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.match, null);
  assert.ok(result.errors.some((error) => error.message === 'Offline'));
});
test('malformed explanation JSON recovers readable math without accepting any file edits', () => {
  const reply = parseProposalReply(
    String.raw`{"message":"熵公式 \\(X\\) 的解释","edits":[]}`.replaceAll('\\\\', '\\'),
  );
  assert.equal(reply.message, String.raw`熵公式 \(X\) 的解释`);
  assert.deepEqual(reply.edits, []);
  const unsafe =
    String.raw`{"message":"\\(X\\)","edits":[{"path":"main.tex","content":"broken"}]}`.replaceAll(
      '\\\\',
      '\\',
    );
  assert.deepEqual(parseProposalReply(unsafe).edits, []);
});
test('editor appearance persists within bounds and tolerates invalid saved data', () => {
  let value = '';
  const storage = {
    getItem: () => value,
    setItem: (key, text) => {
      value = text;
    },
  };
  saveEditorPreferences({ fontSize: 18, wrap: false, lineHeight: 'wide' }, storage);
  assert.deepEqual(readEditorPreferences(storage), {
    fontSize: 18,
    wrap: false,
    lineHeight: 'wide',
  });
  value = JSON.stringify({ fontSize: 100, wrap: 'false', lineHeight: 'invalid' });
  assert.deepEqual(readEditorPreferences(storage), {
    fontSize: 24,
    wrap: true,
    lineHeight: 'normal',
  });
  value = '{bad';
  assert.equal(readEditorPreferences(storage).fontSize, 16);
});

test('bibliography import handles comments and concatenated field values', () => {
  const entries = parseBib(
    '@article{x,\n% comment\n title={A } # "real paper",\n author={Shannon, C. E.}, year=1948}',
  );
  assert.equal(entries[0].title, 'A real paper');
  assert.equal(entries[0].year, '1948');
});
test('same-title reprints cannot create a false hallucination verdict', () => {
  const reprint = { ...record, authors: [], author: '', year: '2009', doi: '10.1000/reprint' };
  assert.equal(
    compareCitation({ title: entry.title, author: entry.author, year: '1948' }, [reprint]).status,
    'unverified',
  );
  const matched = compareCitation(
    { title: entry.title, author: 'Claude E. Shannon', year: '1948' },
    [reprint, record],
  );
  assert.equal(matched.status, 'verified');
  assert.equal(matched.match.doi, record.doi);
  assert.equal(
    compareCitation({ ...entry, author: 'Shannon, James' }, [record]).status,
    'mismatch',
  );
});

test('BibTeX author variants match initials, surname-first names, accents and omitted middle names', () => {
  for (const author of [
    'C. E. Shannon',
    'Shannon C. E.',
    'Shannon, C E',
    'Claude Shannon',
    'Shannon, CE',
    'Shannon, Claude Elwood',
  ]) {
    assert.equal(compareCitation({ ...entry, author }, [record]).status, 'verified', author);
  }
  const multiple = {
    ...record,
    authors: [
      { given: 'René', family: 'Descartes' },
      { given: 'John', family: 'von Neumann' },
    ],
  };
  assert.equal(
    compareCitation({ ...entry, author: 'von Neumann, J. and Descartes Rene and others' }, [
      multiple,
    ]).status,
    'verified',
  );
  assert.equal(
    compareCitation({ ...entry, author: 'Shannon, James' }, [record]).status,
    'mismatch',
  );
  assert.equal(
    compareCitation({ ...entry, author: 'Shannon, C. and Shannon, C.' }, [record]).status,
    'mismatch',
  );
});

test('a model without valid evidence cannot manufacture a verified result', async () => {
  let called = false;
  const result = await verifyCitation({
    entry: { title: 'Unrecorded paper' },
    model: { provider: 'test', model: 'test' },
    fetcher: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ message: { items: [] } }),
    }),
    web: { search: async () => ({ sources: [] }) },
    llm: {
      async *stream() {
        called = true;
        yield { type: 'text-delta', text: '{"status":"verified"}' };
      },
    },
  });
  assert.equal(called, false);
  assert.equal(result.status, 'unverified');
  const invalid = await verifyCitation({
    entry,
    model: { provider: 'test', model: 'test' },
    fetcher: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ message: { items: [] } }),
    }),
    web: {
      search: async () => ({
        sources: [{ url: 'https://example.org/record', snippet: 'No match' }],
      }),
    },
    llm: {
      async *stream() {
        yield {
          type: 'text-delta',
          text: '{"status":"verified","summary":"Claim without a source","evidenceIndexes":[999]}',
        };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    },
  });
  assert.notEqual(invalid.status, 'verified');
  assert.equal(invalid.analysis, null);
  assert.ok(invalid.errors.some((error) => error.source === 'AI 判读'));
});

test('DOIs registered outside Crossref can be verified through DOI content negotiation', async () => {
  const result = await verifyCitation({
    entry,
    fetcher: async (url, options) => {
      if (url.startsWith('https://doi.org/')) {
        assert.equal(options.headers.accept, 'application/vnd.citationstyles.csl+json');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            title: record.title,
            DOI: record.doi,
            author: record.authors,
            issued: { 'date-parts': [[1948]] },
          }),
        };
      }
      return {
        ok: true,
        status: url.includes('?') ? 200 : 404,
        json: async () => ({ message: { items: [] } }),
      };
    },
  });
  assert.equal(result.status, 'verified');
  assert.equal(result.match.source, 'DOI 注册记录');
});

test('verification cancellation aborts before model adjudication', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () =>
      verifyCitation({
        entry,
        signal: controller.signal,
        fetcher: async () => {
          throw new Error('Aborted');
        },
        web: {
          search: async () => {
            throw new Error('Aborted');
          },
        },
      }),
    /取消或超时/,
  );
});
