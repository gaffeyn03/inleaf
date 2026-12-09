import React, { useEffect, useState } from 'react';

function date(value) {
  return new Date(value).toLocaleString();
}

export default function ProjectTools({
  tab,
  project,
  tree,
  capabilities,
  activeModel,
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
  const [editingId, setEditingId] = useState('');
  const [editingText, setEditingText] = useState('');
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
  function deleteNote(note) {
    if (editingId === note.id) {
      setEditingId('');
      setEditingText('');
    }
    run(() => updateComment({ operation: 'delete', threadId: note.id }));
  }
  const disabled = pending || !!busy;
  const notes = [...comments.threads].sort((left, right) =>
    String(right.createdAt || '').localeCompare(String(left.createdAt || '')),
  );
  return (
    <div className="il-project-tools">
      {error && (
        <div className="il-notice error" role="alert">
          {error}
        </div>
      )}
      {tab === 'info' && (
        <>
          <div className="il-tool-heading">
            <h2>{project.name}</h2>
            <button className="il-btn" onClick={settings}>
              设置
            </button>
          </div>
          <section className="il-tool-card il-project-location">
            <span className="il-tool-label">项目位置</span>
            <p>{project.path}</p>
          </section>
          <dl className="il-project-facts il-tool-card">
            <div>
              <dt>主文件</dt>
              <dd className="il-fact-code">{project.mainFile || '未设置'}</dd>
            </div>
            <div>
              <dt>项目文件</dt>
              <dd>{tree.length} 个</dd>
            </div>
            <div>
              <dt>编译引擎</dt>
              <dd>
                {!project.engine || project.engine === 'auto' ? '自动选择' : project.engine}
              </dd>
            </div>
            <div>
              <dt>当前模型</dt>
              <dd>{activeModel || capabilities.model || '未连接'}</dd>
            </div>
          </dl>
        </>
      )}
      {tab === 'versions' && (
        <>
          <form
            className="il-version-create il-tool-card"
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
              <article className="il-tool-card" key={version.id}>
                <div className="il-version-description">
                  <strong>{version.label || '恢复点'}</strong>
                  <span>
                    {date(version.createdAt)} · {version.files} 个文件
                  </span>
                </div>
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
                  查看差异 <span aria-hidden="true">→</span>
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
            className="il-comment-create il-tool-card"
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
            <span className="il-comment-location" title={active || '项目笔记'}>
              {active
                ? `${active}${selection?.text ? ` · 第 ${selection.startLine} 行选区` : ''}`
                : '项目笔记'}
            </span>
            {selection?.text && <blockquote>{selection.text.slice(0, 500)}</blockquote>}
            <textarea
              className="il-field"
              aria-label="新笔记"
              placeholder="写下这条笔记…"
              maxLength={5000}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            <div className="il-note-create-actions">
              <button className="il-btn primary" disabled={disabled || !draft.trim()}>
                添加笔记
              </button>
            </div>
          </form>
          <div className="il-note-list">
            {notes.map((note) => (
              <article className="il-comment-thread il-tool-card" key={note.id}>
                <header>
                  {note.anchor ? (
                    <button
                      className="il-comment-anchor"
                      title={`${note.anchor.path} · 第 ${note.anchor.line} 行`}
                      onClick={() => run(() => openFile(note.anchor.path, note.anchor.line))}
                    >
                      {note.anchor.path} · {note.anchor.line}
                    </button>
                  ) : (
                    <span>项目笔记</span>
                  )}
                  <div className="il-note-actions">
                    {editingId !== note.id && (
                      <button
                        className="il-btn text"
                        disabled={disabled}
                        onClick={() => {
                          setEditingId(note.id);
                          setEditingText(note.text);
                        }}
                      >
                        编辑
                      </button>
                    )}
                    <button
                      className="il-btn text"
                      style={{ color: 'var(--red)' }}
                      aria-label="删除笔记"
                      disabled={disabled}
                      onClick={() => deleteNote(note)}
                    >
                      删除
                    </button>
                  </div>
                </header>
                {note.anchor?.quote && <blockquote>{note.anchor.quote}</blockquote>}
                {editingId === note.id ? (
                  <div className="il-note-edit">
                    <textarea
                      className="il-field"
                      aria-label="编辑笔记"
                      value={editingText}
                      maxLength={5000}
                      onChange={(event) => setEditingText(event.target.value)}
                    />
                    <div className="il-note-actions">
                      <button
                        className="il-btn text"
                        disabled={disabled}
                        onClick={() => {
                          setEditingId('');
                          setEditingText('');
                        }}
                      >
                        取消
                      </button>
                      <button
                        className="il-btn primary"
                        disabled={disabled || !editingText.trim()}
                        onClick={() =>
                          run(async () => {
                            await updateComment({
                              operation: 'edit',
                              threadId: note.id,
                              text: editingText,
                            });
                            setEditingId('');
                            setEditingText('');
                          })
                        }
                      >
                        保存
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="il-comment-message">
                    <small>我 · {date(note.createdAt)}</small>
                    <p>{note.text}</p>
                  </div>
                )}
              </article>
            ))}
            {!notes.length && <p className="il-panel-empty">暂无笔记</p>}
          </div>
        </>
      )}
    </div>
  );
}
