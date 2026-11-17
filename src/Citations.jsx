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
  return JSON.stringify(entry);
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
  defaultModel,
}) {
  const [imported, setImported] = useState([]);
  const [selected, setSelected] = useState([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState({});
  const [running, setRunning] = useState('');
  const [disclosures, setDisclosures] = useState({});
  const [models, setModels] = useState([]);
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  const [reasoning, setReasoning] = useState(null);
  const [loadingModel, setLoadingModel] = useState(true);
  const [modelError, setModelError] = useState('');
  const input = useRef(null);
  const cancelled = useRef(false);
  const currentRequest = useRef(null);
  const records = new Map(citations.map((entry) => [identity(entry), entry]));
  for (const entry of imported) records.set(identity(entry), entry);
  const entries = [...records.values()];
  const visible = entries.filter((entry) =>
    JSON.stringify(entry).toLowerCase().includes(query.toLowerCase()),
  );
  useEffect(() => {
    let alive = true;
    request('models')
      .then(({ providers, errors }) => {
        if (!alive) return;
        const choices = providers.flatMap((provider) =>
          provider.models.map((item) => ({
            id: JSON.stringify({ provider: provider.id, model: item.id }),
            name: `${item.name || item.id} · ${provider.name || provider.id}`,
          })),
        );
        setModels(choices);
        let saved;
        try {
          saved = JSON.parse(localStorage.getItem('inleaf.citationModel') || 'null');
        } catch {}
        const chosen =
          choices.find((item) => item.id === saved?.model)?.id ||
          choices.find((item) => {
            const route = JSON.parse(item.id);
            return item.id === defaultModel || `${route.provider}/${route.model}` === defaultModel;
          })?.id ||
          choices[0]?.id ||
          '';
        setModel(chosen);
        setEffort(chosen === saved?.model ? saved.effort || '' : '');
        if (!choices.length && errors?.length) setModelError(errors.join('；'));
      })
      .catch((error) => alive && setModelError(error.message))
      .finally(() => alive && setLoadingModel(false));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    let alive = true;
    setReasoning(null);
    setModelError('');
    if (!model) {
      setLoadingModel(false);
      return;
    }
    setLoadingModel(true);
    request('modelInfo', { model: JSON.parse(model) })
      .then((info) => {
        if (!alive) return;
        setReasoning(info?.reasoning || null);
        setEffort((prior) =>
          info?.reasoning?.efforts.some((item) => item.id === prior) ? prior : '',
        );
      })
      .catch((error) => alive && setModelError(error.message))
      .finally(() => alive && setLoadingModel(false));
    return () => {
      alive = false;
    };
  }, [model]);
  useEffect(() => {
    try {
      if (model) localStorage.setItem('inleaf.citationModel', JSON.stringify({ model, effort }));
    } catch {}
  }, [model, effort]);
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
  function setDisclosure(key, section, open) {
    setDisclosures((prior) => {
      if (!!prior[key]?.[section] === open) return prior;
      return { ...prior, [key]: { ...prior[key], [section]: open } };
    });
  }
  async function verify(keys = selected) {
    cancelled.current = false;
    const chosen = entries.filter((entry) => keys.includes(identity(entry)));
    const selectedRoute = model || (defaultModel?.startsWith('{') ? defaultModel : '');
    const target = selectedRoute
      ? { ...JSON.parse(selectedRoute), ...(effort ? { reasoningEffort: effort } : {}) }
      : undefined;
    try {
      for (const [index, entry] of chosen.entries()) {
        if (cancelled.current) break;
        const key = identity(entry);
        setRunning(`${index + 1} / ${chosen.length}`);
        const verificationId = crypto.randomUUID();
        currentRequest.current = verificationId;
        try {
          const result = await request('verifyCitation', {
            id: projectId,
            verificationId,
            entry,
            model: target,
          });
          if (cancelled.current) break;
          setResults((prior) => ({
            ...prior,
            [key]: { ...result, fingerprint: fingerprint(entry) },
          }));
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
        <div className="il-citation-model">
          <label>
            <span className="il-tool-label">核验模型</span>
            <select
              className="il-field"
              aria-label="文献核验模型"
              title={models.find((item) => item.id === model)?.name || '跟随当前会话'}
              value={model}
              disabled={!!running || !models.length}
              onChange={(event) => {
                setModel(event.target.value);
                setEffort('');
              }}
            >
              <option value="">
                {loadingModel ? '正在读取模型…' : models.length ? '跟随当前会话' : '元数据核验'}
              </option>
              {models.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {reasoning?.efforts?.length > 0 && (
            <label>
              <span className="il-tool-label">思考强度</span>
              <select
                className="il-field"
                aria-label="文献核验思考强度"
                value={effort}
                disabled={!!running || loadingModel}
                onChange={(event) => setEffort(event.target.value)}
              >
                <option value="">默认</option>
                {reasoning.efforts.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name || item.id}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {modelError && <div className="il-notice error">{modelError}</div>}
        <input
          className="il-field"
          aria-label="搜索文献"
          placeholder="查找题名、作者或引用键…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="il-actions">
          <label className="il-check">
            <input
              type="checkbox"
              aria-label="选择全部文献"
              checked={
                visible.length > 0 && visible.every((entry) => selected.includes(identity(entry)))
              }
              onChange={(event) =>
                setSelected((prior) =>
                  event.target.checked
                    ? [...new Set([...prior, ...visible.map(identity)])]
                    : prior.filter((key) => !visible.some((entry) => identity(entry) === key)),
                )
              }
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
            <button
              className="il-btn primary"
              disabled={!selected.length || loadingModel || (!!model && !!modelError)}
              onClick={() => verify()}
            >
              核验所选 {selected.length || ''}
            </button>
          )}
        </div>
      </div>
      <div className="il-citation-list">
        {visible.map((entry) => {
          const key = identity(entry);
          const saved = results[key];
          const result = saved?.fingerprint === fingerprint(entry) ? saved : null;
          const expanded = !!disclosures[key]?.entry;
          return (
            <article className="il-citation-entry il-tool-card" key={key}>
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
                  title={entry.title || entry.key}
                  aria-expanded={expanded}
                  onClick={() => setDisclosure(key, 'entry', !expanded)}
                >
                  <span className="il-citation-heading">
                    <strong>{entry.title || entry.key}</strong>
                    <span className="il-citation-chevron" aria-hidden="true">
                      ›
                    </span>
                  </span>
                  {entry.author && <small className="il-citation-authors">{entry.author}</small>}
                  <small>{[entry.year, entry.key].filter(Boolean).join(' · ')}</small>
                </button>
              </header>
              <div className="il-citation-entry-actions">
                <span className={`il-verdict ${result?.status || ''}`}>
                  {result?.error ? '核验失败' : labels[result?.status] || '待核验'}
                </span>
                <button
                  className="il-btn text"
                  disabled={!!running || loadingModel || (!!model && !!modelError)}
                  onClick={() => {
                    setDisclosure(key, 'entry', true);
                    verify([key]);
                  }}
                >
                  核验
                </button>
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
                  Scholar
                </a>
              </div>
              {expanded && result && (
                <div className="il-citation-evidence">
                  {result.error ? (
                    <div className="il-notice error">{result.error}</div>
                  ) : (
                    <>
                      <p>{result.reason}</p>
                      {result.match?.doi &&
                        (!result.analysis ||
                          result.analysis.evidenceIndexes.some(
                            (index) => result.sources[index]?.url === result.match.metadataUrl,
                          )) && (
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
                        <details
                          className="il-evidence-section"
                          open={!!disclosures[key]?.checks}
                          onToggle={(event) => setDisclosure(key, 'checks', event.currentTarget.open)}
                        >
                          <summary>字段对照</summary>
                          <div className="il-evidence-table">
                            <table>
                              <thead>
                                <tr>
                                  <th>字段</th>
                                  <th>BibTeX</th>
                                  <th>检索记录</th>
                                </tr>
                              </thead>
                              <tbody>
                                {result.checks.map((check) => (
                                  <tr
                                    key={check.field}
                                    className={
                                      check.match === false && result.status !== 'verified'
                                        ? 'mismatch'
                                        : ''
                                    }
                                  >
                                    <td>{check.field}</td>
                                    <td>{check.submitted || '—'}</td>
                                    <td>{check.found || '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </details>
                      )}
                      {result.analysis && (
                        <div className="il-ai-evidence">
                          <small>
                            模型判读 · {result.analysis.model}
                            {result.analysis.reasoningEffort
                              ? ` · ${result.analysis.reasoningEffort}`
                              : ''}
                          </small>
                          <p>
                            依据来源{' '}
                            {result.analysis.evidenceIndexes
                              .map((index) => `[${index + 1}]`)
                              .join(' ')}
                          </p>
                        </div>
                      )}
                      {result.sources?.length > 0 && (
                        <details
                          className="il-evidence-section"
                          open={!!disclosures[key]?.sources}
                          onToggle={(event) => setDisclosure(key, 'sources', event.currentTarget.open)}
                        >
                          <summary>
                            来源 <span>{result.sources.length}</span>
                          </summary>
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
                        </details>
                      )}
                      {result.errors?.length > 0 && (
                        <details
                          open={!!disclosures[key]?.errors}
                          onToggle={(event) => setDisclosure(key, 'errors', event.currentTarget.open)}
                        >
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
        {!entries.length && <div className="il-panel-empty">暂无文献</div>}
        {entries.length > 0 && !visible.length && <div className="il-panel-empty">没有匹配的文献</div>}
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
