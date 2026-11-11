import React, { useEffect, useRef, useState } from 'react';
import { parseBib } from '../lib/bib.js';
const labels = {
  verified: '已核实',
  mismatch: '信息不一致',
  unverified: '暂未核实',
  unavailable: '核验失败',
};
function identity(entry) {
  return `${entry.path || '导入'}:${entry.key}`;
}
function fingerprint(entry) {
  return JSON.stringify([entry.title, entry.author, entry.year, entry.doi]);
}

export default function Citations({
  citations,
  selection,
  active,
  text,
  projectId,
  request,
  editorRef,
  notify,
}) {
  const [imported, setImported] = useState([]);
  const [selected, setSelected] = useState([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState({});
  const [running, setRunning] = useState('');
  const [expanded, setExpanded] = useState(null);
  const input = useRef(null);
  const cancelled = useRef(false);
  const currentRequest = useRef(null);
  const records = new Map(citations.map((entry) => [identity(entry), entry]));
  for (const entry of imported) records.set(identity(entry), entry);
  const entries = [...records.values()];
  useEffect(
    () => () => {
      cancelled.current = true;
      if (currentRequest.current)
        request('cancelCitationVerify', { verificationId: currentRequest.current }).catch(() => {});
    },
    [],
  );
  function importText(value, path) {
    const parsed = parseBib(value)
      .filter((entry) => entry.title || entry.doi)
      .map((entry) => ({ ...entry, path }));
    if (!parsed.length) {
      notify('未找到包含题名或 DOI 的 BibTeX 条目');
      return;
    }
    setImported((prior) => [
      ...prior.filter((entry) => !parsed.some((item) => identity(item) === identity(entry))),
      ...parsed,
    ]);
    setSelected(parsed.map(identity));
    notify(`已导入 ${parsed.length} 条文献`);
  }
  async function verify() {
    cancelled.current = false;
    const chosen = entries.filter((entry) => selected.includes(identity(entry)));
    try {
      for (const [index, entry] of chosen.entries()) {
        if (cancelled.current) break;
        const key = identity(entry);
        setRunning(`${index + 1} / ${chosen.length}`);
        const verificationId = crypto.randomUUID();
        currentRequest.current = verificationId;
        try {
          const result = await request('verifyCitation', { id: projectId, verificationId, entry });
          if (cancelled.current) break;
          setResults((prior) => ({
            ...prior,
            [key]: { ...result, fingerprint: fingerprint(entry) },
          }));
          setExpanded(key);
        } catch (error) {
          if (!cancelled.current)
            setResults((prior) => ({
              ...prior,
              [key]: { error: error.message, fingerprint: fingerprint(entry) },
            }));
        }
      }
    } finally {
      setRunning('');
      currentRequest.current = null;
    }
  }
  return (
    <div className="il-citation-panel">
      <div className="il-panel-toolbar">
        <div className="il-actions">
          <button
            className="il-btn"
            disabled={!!running || !selection?.text}
            onClick={() => importText(selection.text, active)}
          >
            导入选区
          </button>
          <button
            className="il-btn"
            disabled={!!running || !/\.bib$/i.test(active)}
            onClick={() => importText(text, active)}
          >
            导入当前 Bib
          </button>
          <button className="il-btn" disabled={!!running} onClick={() => input.current.click()}>
            导入 .bib
          </button>
        </div>
      </div>
      <div className="il-citation-controls">
        <input
          className="il-field"
          aria-label="搜索文献"
          placeholder="搜索文献"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="il-actions">
          <label className="il-check">
            <input
              type="checkbox"
              aria-label="选择全部文献"
              checked={
                entries.length > 0 && entries.every((entry) => selected.includes(identity(entry)))
              }
              onChange={(event) => setSelected(event.target.checked ? entries.map(identity) : [])}
            />
            全选
          </label>
          <span style={{ flex: 1 }} />
          {running ? (
            <>
              <span className="il-muted">{running}</span>
              <button
                className="il-btn"
                onClick={() => {
                  cancelled.current = true;
                  if (currentRequest.current)
                    request('cancelCitationVerify', {
                      verificationId: currentRequest.current,
                    }).catch((error) => notify(error.message));
                }}
              >
                停止
              </button>
            </>
          ) : (
            <button className="il-btn primary" disabled={!selected.length} onClick={verify}>
              核验所选 {selected.length || ''}
            </button>
          )}
        </div>
      </div>
      <div className="il-citation-list">
        {entries
          .filter((entry) => JSON.stringify(entry).toLowerCase().includes(query.toLowerCase()))
          .map((entry) => {
            const key = identity(entry);
            const saved = results[key];
            const result = saved?.fingerprint === fingerprint(entry) ? saved : null;
            return (
              <article className="il-citation-entry" key={key}>
                <header>
                  <input
                    type="checkbox"
                    aria-label={`选择文献 ${entry.key}`}
                    checked={selected.includes(key)}
                    onChange={(event) =>
                      setSelected((prior) =>
                        event.target.checked
                          ? [...prior, key]
                          : prior.filter((value) => value !== key),
                      )
                    }
                  />
                  <button
                    className="il-citation-title"
                    onClick={() => setExpanded(expanded === key ? null : key)}
                  >
                    <strong>{entry.title || entry.key}</strong>
                    <small>
                      {entry.author} {entry.year} · {entry.key}
                    </small>
                  </button>
                  <span className={`il-verdict ${result?.status || ''}`}>
                    {result?.error ? '核验失败' : labels[result?.status] || '待核验'}
                  </span>
                </header>
                <div className="il-citation-entry-actions">
                  <button
                    className="il-btn text"
                    onClick={() => {
                      editorRef.current?.insert(`\\cite{${entry.key}}`);
                    }}
                  >
                    插入引用
                  </button>
                  <a
                    href={`https://scholar.google.com/scholar?q=${encodeURIComponent(entry.title || entry.doi || entry.key)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Google Scholar 复核
                  </a>
                </div>
                {expanded === key && result && (
                  <div className="il-citation-evidence">
                    {result.error ? (
                      <div className="il-notice error">{result.error}</div>
                    ) : (
                      <>
                        <p>{result.reason}</p>
                        {result.match?.doi && (
                          <a
                            className="il-doi-link"
                            href={result.match.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            DOI · {result.match.doi}
                          </a>
                        )}
                        {result.checks?.length > 0 && (
                          <div className="il-evidence-table">
                            <table>
                              <thead>
                                <tr>
                                  <th>字段</th>
                                  <th>BibTeX</th>
                                  <th>来源记录</th>
                                </tr>
                              </thead>
                              <tbody>
                                {result.checks.map((check) => (
                                  <tr
                                    key={check.field}
                                    className={check.match === false ? 'mismatch' : ''}
                                  >
                                    <td>{check.field}</td>
                                    <td>{check.submitted || '—'}</td>
                                    <td>{check.found || '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        {result.analysis && (
                          <div className="il-ai-evidence">
                            <small>AI 分析 · {result.analysis.model}</small>
                            <p>{result.analysis.summary}</p>
                          </div>
                        )}
                        {result.sources?.length > 0 && (
                          <div className="il-evidence-sources">
                            {result.sources.map((source, index) => (
                              <a
                                href={source.url}
                                key={`${source.url}:${index}`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                [{index + 1}] {source.title}
                                <small>{source.source}</small>
                              </a>
                            ))}
                          </div>
                        )}
                        {result.errors?.length > 0 && (
                          <details>
                            <summary>部分检索未完成</summary>
                            {result.errors.map((error, index) => (
                              <p key={index}>
                                {error.source} · {error.message}
                              </p>
                            ))}
                          </details>
                        )}
                        <time className="il-muted">
                          {new Date(result.checkedAt).toLocaleString('zh-CN')}
                        </time>
                      </>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        {!entries.length && <div className="il-empty-state">暂无文献</div>}
      </div>
      <input
        type="file"
        accept=".bib,text/plain"
        hidden
        ref={input}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          try {
            if (file.size > 2 * 1024 * 1024) throw new Error('Bib 文件超过 2 MB');
            importText(await file.text(), file.name);
          } catch (error) {
            notify(error.message);
          }
        }}
      />
    </div>
  );
}
