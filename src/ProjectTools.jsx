import React, { useEffect, useState } from 'react';

function date(value) {
  return new Date(value).toLocaleString();
}

export default function ProjectTools({
  tab,
  project,
  tree,
  capabilities,
  request,
  selection,
  active,
  openFile,
  settings,
  saveAll,
  showImport,
  notify,
  busy,
}) {
  const [comments, setComments] = useState({ threads: [], revision: 0 });
  const [versions, setVersions] = useState([]);
  const [draft, setDraft] = useState('');
  const [reply, setReply] = useState({});
  const [showResolved, setShowResolved] = useState(false);
  const [pending, setPending] = useState(false);
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const action = tab === 'comments' ? 'comments' : tab === 'versions' ? 'backups' : null;
    if (action) {
      setError('');
      request(action, { id: project.id })
        .then((value) => {
          if (!alive) return;
          if (action === 'comments') setComments(value);
          else setVersions(value.backups);
        })
        .catch((error) => alive && setError(error.message));
    }
    return () => {
      alive = false;
    };
  }, [tab, project.id]);

  async function run(task) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await task();
    } catch (error) {
      setError(error.message);
      if (tab === 'comments') {
        const current = await request('comments', { id: project.id }).catch(() => null);
        if (current) setComments(current);
      }
    } finally {
      setPending(false);
    }
  }
  async function updateComment(params) {
    const result = await request('commentUpdate', {
      id: project.id,
      revision: comments.revision,
      ...params,
    });
    setComments(result);
  }
  const disabled = pending || !!busy;
  return (
    <div className="il-project-tools">
      {error && (
        <div className="il-notice error" role="alert">
          {error}
        </div>
      )}
      {tab === 'info' && (
        <>
          <h2>{project.name}</h2>
          <dl className="il-project-facts">
            <dt>位置</dt>
            <dd>{project.path}</dd>
            <dt>主文件</dt>
            <dd>{project.mainFile || '未设置'}</dd>
            <dt>文件</dt>
            <dd>{tree.length}</dd>
            <dt>编译引擎</dt>
            <dd>{project.engine || '自动选择'}</dd>
            <dt>当前模型</dt>
            <dd>{capabilities.model || '未连接'}</dd>
          </dl>
          <button className="il-btn" onClick={settings}>
            项目设置
          </button>
        </>
      )}
      {tab === 'versions' && (
        <>
          <form
            className="il-version-create"
            onSubmit={(event) => {
              event.preventDefault();
              run(async () => {
                await saveAll();
                const result = await request('createVersion', { id: project.id, label });
                setVersions(result.backups);
                setLabel('');
                notify('版本已保存');
              });
            }}
          >
            <input
              className="il-field"
              aria-label="版本名称"
              placeholder="版本名称（可选）"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              maxLength={80}
            />
            <button className="il-btn primary" disabled={disabled}>
              保存版本
            </button>
          </form>
          <div className="il-version-list">
            {versions.map((version) => (
              <article key={version.id}>
                <strong>{version.label || '恢复点'}</strong>
                <span>
                  {date(version.createdAt)} · {version.files} 个文件
                </span>
                <button
                  className="il-btn"
                  disabled={disabled}
                  onClick={() =>
                    run(async () => {
                      await saveAll();
                      const report = await request('recoveryPreview', {
                        id: project.id,
                        backupId: version.id,
                      });
                      showImport({ ...report, recovery: true, versionLabel: version.label });
                    })
                  }
                >
                  查看差异 / 恢复
                </button>
              </article>
            ))}
            {!versions.length && <p className="il-panel-empty">暂无保存的版本</p>}
          </div>
        </>
      )}
      {tab === 'comments' && (
        <>
          <form
            className="il-comment-create"
            onSubmit={(event) => {
              event.preventDefault();
              run(async () => {
                await updateComment({
                  operation: 'add',
                  text: draft,
                  anchor: active
                    ? {
                        path: active,
                        line: selection?.startLine || 1,
                        quote: selection?.text || '',
                      }
                    : null,
                });
                setDraft('');
              });
            }}
          >
            {active && (
              <span className="il-comment-location">
                {active}
                {selection?.text ? ` · 第 ${selection.startLine} 行选区` : ''}
              </span>
            )}
            {selection?.text && <blockquote>{selection.text.slice(0, 500)}</blockquote>}
            <textarea
              className="il-field"
              aria-label="新评论"
              placeholder="添加评论…"
              maxLength={5000}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            <button className="il-btn primary" disabled={disabled || !draft.trim()}>
              发表评论
            </button>
          </form>
          <label className="il-resolved-filter">
            <input
              type="checkbox"
              checked={showResolved}
              onChange={(event) => setShowResolved(event.target.checked)}
            />
            显示已解决
          </label>
          {comments.threads
            .filter((thread) => showResolved || !thread.resolved)
            .map((thread) => (
              <article
                className={`il-comment-thread${thread.resolved ? ' resolved' : ''}`}
                key={thread.id}
              >
                <header>
                  {thread.anchor ? (
                    <button
                      className="il-comment-anchor"
                      onClick={() => run(() => openFile(thread.anchor.path, thread.anchor.line))}
                    >
                      {thread.anchor.path} · {thread.anchor.line}
                    </button>
                  ) : (
                    <span>项目评论</span>
                  )}
                  <button
                    className="il-btn text"
                    disabled={disabled}
                    onClick={() =>
                      run(() =>
                        updateComment({
                          operation: 'resolve',
                          threadId: thread.id,
                          resolved: !thread.resolved,
                        }),
                      )
                    }
                  >
                    {thread.resolved ? '重新打开' : '解决'}
                  </button>
                </header>
                {thread.anchor?.quote && <blockquote>{thread.anchor.quote}</blockquote>}
                {thread.messages.map((message) => (
                  <div className="il-comment-message" key={message.id}>
                    <small>我 · {date(message.createdAt)}</small>
                    <p>{message.text}</p>
                  </div>
                ))}
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    run(async () => {
                      await updateComment({
                        operation: 'reply',
                        threadId: thread.id,
                        text: reply[thread.id],
                      });
                      setReply((prior) => ({ ...prior, [thread.id]: '' }));
                    });
                  }}
                >
                  <textarea
                    className="il-field"
                    aria-label={`回复评论 ${thread.id}`}
                    placeholder="回复…"
                    maxLength={5000}
                    value={reply[thread.id] || ''}
                    onChange={(event) =>
                      setReply((prior) => ({ ...prior, [thread.id]: event.target.value }))
                    }
                  />
                  <button className="il-btn" disabled={disabled || !reply[thread.id]?.trim()}>
                    回复
                  </button>
                </form>
              </article>
            ))}
          {!comments.threads.some((thread) => showResolved || !thread.resolved) && (
            <p className="il-panel-empty">暂无{showResolved ? '' : '未解决'}评论</p>
          )}
        </>
      )}
    </div>
  );
}
