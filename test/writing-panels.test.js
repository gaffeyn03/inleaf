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
test('evidence comes from retrieval and a model verdict cannot override mismatched metadata', async () => {
  const wrong = {
    title: ['A Different Article'],
    DOI: record.doi,
    author: [{ given: 'Another', family: 'Author' }],
    published: { 'date-parts': [[2025]] },
  };
  const fetcher = async (url) => ({
    ok: true,
    status: 200,
    json: async () => ({ message: url.includes('?') ? { items: [wrong] } : wrong }),
  });
  const web = {
    search: async () => ({
      sources: [
        { title: 'Publisher', url: 'https://example.org/record', snippet: 'Evidence' },
        { url: 'javascript:alert(1)' },
      ],
    }),
  };
  const llm = {
    async *stream() {
      yield {
        type: 'text-delta',
        text: JSON.stringify({
          summary: '模型声称已核实',
          status: 'verified',
          evidenceIndexes: [0, 999],
        }),
      };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  const result = await verifyCitation({
    entry,
    web,
    llm,
    model: { provider: 'test', model: 'test' },
    fetcher,
  });
  assert.equal(result.status, 'mismatch');
  assert.equal(result.sources.length, 2);
  assert.deepEqual(result.analysis.evidenceIndexes, [0]);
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
