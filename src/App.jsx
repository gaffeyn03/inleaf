import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import Editor from './Editor.jsx';
import { compareProjectEntries } from '../lib/file-order.js';
import Brand from './Brand.jsx';
import ChatMarkdown from './ChatMarkdown.jsx';
import { themes, getTheme, readTheme, saveTheme, themeVariables } from './themes.js';
import Pdf from './Pdf.jsx';
import ImagePreview from './ImagePreview.jsx';
import MathPanel from './MathPanel.jsx';
import Citations from './Citations.jsx';
import ProjectTools from './ProjectTools.jsx';
import { readEditorPreferences, saveEditorPreferences } from './preferences.js';

const paths = {
  leaf: 'M20 3C9 2 3 8 5 15c2 6 10 7 14 1 2-4 1-9 1-13ZM4 21 16 9M8 17v-5m4 1h5',
  folder: 'M3 6h6l2 2h10v11H3ZM3 6V4h6l2 2',
  file: 'M6 3h8l4 4v14H6ZM14 3v5h4M9 13h6M9 17h6',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  close: 'm6 6 12 12M18 6 6 18',
  chevronRight: 'm9 5 7 7-7 7',
  chevronLeft: 'm15 5-7 7 7 7',
  chevronDown: 'm5 9 7 7 7-7',
  search: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 6 6',
  play: 'm8 5 11 7-11 7Z',
  refresh: 'M20 7v5h-5M4 17v-5h5M5 8a8 8 0 0 1 13-2l2 4M4 14l2 4a8 8 0 0 0 13-2',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5',
  download: 'M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4',
  spark: 'm12 3 2 6 6 2-6 2-2 6-2-6-6-2 6-2ZM20 16v6m-3-3h6',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM10 2h4l1 3 3 1 3 2-1 4 1 4-3 2-3 1-1 3h-4l-1-3-3-1-3-2 1-4-1-4 3-2 3-1Z',
  check: 'm5 12 4 4L20 5',
  branch: 'M6 3v12a4 4 0 0 0 4 4h8M6 7h10a3 3 0 0 1 3 3v3M4 3h4M17 19h4',
  book: 'M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3ZM12 6v15',
  terminal: 'm4 6 6 6-6 6m9 0h7',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  fit: 'M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5',
  panel: 'M3 4h18v16H3ZM10 4v16',
  history: 'M4 9V3m0 6h6M5 7a9 9 0 1 1-1 8m8-8v6l4 2',
  bold: 'M7 3h6a4 4 0 0 1 0 8H7Zm0 8h7a5 5 0 0 1 0 10H7Z',
  italic: 'M10 3h9M5 21h9M15 3 9 21',
  math: 'M19 3h-8l-6 18h8M8 12h9',
  wrap: 'M3 6h18M3 11h13a4 4 0 0 1 0 8h-4m3-3-3 3 3 3M3 16h4',
  image: 'M3 5h18v14H3ZM8.5 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM21 16l-5-5-4 4-3-3-6 7',
  more: 'M5 11h1v1H5Zm6 0h1v1h-1Zm6 0h1v1h-1Z',
};
export function Icon({ name, size = 16 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] || paths.file} />
    </svg>
  );
}
export function Mark() {
  return <Brand size={18} />;
}
const API = '/plugins/dsh-inleaf/api';
async function hostRequest(action, params = {}) {
  const response = await fetch(API, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, params }),
  });
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error(`Host 请求失败 ${response.status}`);
  }
  if (!response.ok || !body.ok) throw new Error(body.error?.message || '请求失败');
  return body.data;
}
const statusLabels = {
  added: '远端新增',
  modified: '远端修改',
  deleted: '远端删除',
  conflict: '需要解决冲突',
  merged: '可合并两侧修改',
};
function collectFolderPaths(files = [], dirs = []) {
  const folders = new Set();
  const addPrefixes = (parts, limit) => {
    for (let index = 1; index <= limit; index++) {
      const prefix = parts.slice(0, index).join('/');
      if (prefix) folders.add(prefix);
    }
  };
  for (const dir of dirs) {
    if (!dir) continue;
    const parts = String(dir).split('/').filter(Boolean);
    addPrefixes(parts, parts.length);
  }
  for (const file of files) {
    const filePath = file?.path;
    if (!filePath) continue;
    const parts = String(filePath).split('/').filter(Boolean);
    addPrefixes(parts, parts.length - 1);
  }
  return folders;
}
function Button({ icon, children, primary, ...props }) {
  return (
    <button className={`il-btn${primary ? ' primary' : ''}`} {...props}>
      {icon && <Icon name={icon} size={13} />}
      {children}
    </button>
  );
}
function Diff({ text }) {
  return (
    <div style={{ maxHeight: 300, overflow: 'auto' }}>
      {text?.split('\n').map((line, index) => (
        <div
          key={index}
          className={`il-diff-line ${line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : ''}`}
        >
          {line || ' '}
        </div>
      ))}
    </div>
  );
}

function isImeEvent(event, imeRef) {
  const native = event.nativeEvent || event;
  if (
    native.isComposing ||
    event.isComposing ||
    native.keyCode === 229 ||
    event.keyCode === 229 ||
    event.key === 'Process'
  ) {
    return true;
  }
  if (imeRef?.current) {
    if (imeRef.current.composing) return true;
    if (Date.now() - imeRef.current.endedAt < 100) return true;
  }
  return false;
}

export default function App({ ctx = {} }) {
  const imeRef = useRef({ composing: false, endedAt: 0 });
  const imeProps = {
    onCompositionStart: () => {
      imeRef.current.composing = true;
    },
    onCompositionEnd: () => {
      imeRef.current.composing = false;
      imeRef.current.endedAt = Date.now();
    },
  };
  const request = (action, params = {}) =>
    hostRequest(action, {
      ...params,
      sessionId:
        ctx.get?.('uiWorkspace')?.mainReference?.sessionId ??
        ctx.get?.('uiSession')?.current?.value?.key,
    });
  const [project, setProject] = useState(null);
  const [recent, setRecent] = useState([]);
  const [tree, setTree] = useState([]);
  const [directories, setDirectories] = useState([]);
  const [documents, setDocuments] = useState({});
  const [active, setActive] = useState('');
  const [busy, setBusy] = useState('');
  const [capabilities, setCapabilities] = useState({ engines: [] });
  const [symbols, setSymbols] = useState({ headings: [], citations: [], labels: [] });
  const [mode, setMode] = useState('pdf');
  const [sidebarTab, setSidebarTab] = useState('files');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      const saved = localStorage.getItem('inleaf.sidebarCollapsed');
      if (saved !== null) return saved === 'true';
    } catch {}
    return window.matchMedia('(max-width: 760px)').matches;
  });
  useEffect(() => {
    try {
      localStorage.setItem('inleaf.sidebarCollapsed', String(sidebarCollapsed));
    } catch {}
  }, [sidebarCollapsed]);
  const [toolTab, setToolTab] = useState('info');
  const [chatMessages, setChatMessages] = useState([]);
  const [chatRunning, setChatRunning] = useState(false);
  const [chatActivity, setChatActivity] = useState('');
  const [chatStaleTools, setChatStaleTools] = useState(false);
  const [chatError, setChatError] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [chatImages, setChatImages] = useState([]);
  const chatImageInput = useRef(null);
  const treeFileSet = useMemo(() => new Set(tree.map((file) => file.path)), [tree]);
  const [chatHistory, setChatHistory] = useState([]);
  const [chatWorkspace, setChatWorkspace] = useState('');
  const [chatFolder, setChatFolder] = useState('');
  const [conversationId, setConversationId] = useState('');
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const n = Number(localStorage.getItem('inleaf.sidebarWidth'));
      return n >= 220 && n <= 640 ? n : 288;
    } catch {
      return 288;
    }
  });
  const [chatModels, setChatModels] = useState([]);
  const [chatModel, setChatModel] = useState('');
  const [chatEffort, setChatEffort] = useState('');
  const restoredChatSelection = useRef('');
  const [chatReasoning, setChatReasoning] = useState(null);
  const [chatReasoningLoading, setChatReasoningLoading] = useState(false);
  const chatEfforts = capabilities.assistant === 'dsh'
    ? chatReasoning?.efforts || []
    : (chatModels.find((model) => model.id === chatModel)?.efforts || []).map((id) => ({ id, name: id }));
  const [mobile, setMobile] = useState('source');
  const [ratio, setRatio] = useState(0.5);
  const [build, setBuild] = useState(null);
  const observedBuild = useRef(0);
  const [logsOpen, setLogsOpen] = useState(false);
  const [autoCompile, setAutoCompile] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [editRevision, setEditRevision] = useState(0);
  const compileRunning = useRef(false);
  const lastCompileAttempt = useRef(null);
  const [selection, setSelection] = useState(null);
  const [dismissedSelectionKey, setDismissedSelectionKey] = useState('');
  const selectionKey =
    selection?.text && selection.path === active
      ? `${selection.path}:${selection.start}:${selection.end}`
      : '';
  const [proposals, setProposals] = useState([]);
  const [selectedHunks, setSelectedHunks] = useState({});
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState(new Set());
  const [modal, setModal] = useState('');
  const [folder, setFolder] = useState('');
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(null);
  const [selectedFolder, setSelectedFolder] = useState('');
  const [selectedTreePath, setSelectedTreePath] = useState('');
  const [fileMenu, setFileMenu] = useState(null);
  const [tabMenu, setTabMenu] = useState(null);
  const [fileClipboard, setFileClipboard] = useState(null);
  const [treeBusy, setTreeBusy] = useState(false);
  const [pickingFolder, setPickingFolder] = useState(false);
  const [confirmDeletePath, setConfirmDeletePath] = useState('');
  const [autoApply, setAutoApply] = useState(() => {
    try {
      return localStorage.getItem('inleaf.autoApplyProposals') === 'true';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('inleaf.autoApplyProposals', String(autoApply));
    } catch {}
  }, [autoApply]);
  const [lastApplied, setLastApplied] = useState(null);
  const [applyingProposals, setApplyingProposals] = useState(false);
  const [reviewTargetId, setReviewTargetId] = useState('');
  const compileMenuRef = useRef(null);
  const pendingJumpRef = useRef(null);
  const sendingChatRef = useRef(false);
  const chatScrollRef = useRef(null);
  const chatPinnedRef = useRef(true);
  const lastChatSigRef = useRef('');
  const lastProposalsSigRef = useRef('');
  const autoAppliedSignatureRef = useRef('');
  const wasChatRunningRef = useRef(false);
  const trashLabel =
    typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)
      ? '移到废纸篓'
      : '移到回收站';
  const creationLock = useRef(false);
  const deletionLock = useRef(false);
  const treeRef = useRef(null);
  const [renameFrom, setRenameFrom] = useState('');
  const [renameIsFolder, setRenameIsFolder] = useState(false);
  const [template, setTemplate] = useState('article');
  const [publish, setPublish] = useState(null);
  const [published, setPublished] = useState(false);
  const [importReport, setImportReport] = useState(null);
  const [importChoices, setImportChoices] = useState({});
  const [adoptImportName, setAdoptImportName] = useState(false);
  const [manualMerge, setManualMerge] = useState({});
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [toast, setToast] = useState('');
  const [themeId, setThemeId] = useState(readTheme);
  const theme = getTheme(themeId);
  useEffect(() => {
    saveTheme(themeId);
  }, [themeId]);
  const [fontSize, setFontSize] = useState(() => readEditorPreferences().fontSize);
  const [wrap, setWrap] = useState(() => readEditorPreferences().wrap);
  const [lineHeight, setLineHeight] = useState(() => readEditorPreferences().lineHeight);
  useEffect(() => {
    saveEditorPreferences({ fontSize, wrap, lineHeight });
  }, [fontSize, wrap, lineHeight]);
  const [targetPage, setTargetPage] = useState(null);
  const latest = useRef({});
  latest.current = { project, documents, active, busy, editRevision };
  const storeDocuments = (update) => {
    const next = typeof update === 'function' ? update(latest.current.documents) : update;
    if (
      Object.entries(next).some(
        ([path, value]) =>
          latest.current.documents[path] && latest.current.documents[path].text !== value.text,
      )
    ) {
      setEditRevision((value) => value + 1);
    }
    latest.current.documents = next;
    setDocuments(next);
  };
  const pendingSaves = useRef(new Map());
  const editorRef = useRef(null);
  const paneRef = useRef(null);
  const fileInput = useRef(null);
  const addFileInput = useRef(null);
  const addFolderInput = useRef(null);
  const addParent = useRef('');
  const chatEnd = useRef(null);
  const fileTabs = useRef(null);
  const timer = useRef(null);
  const doc = documents[active];
  const hasEditorConflict = Object.values(documents).some((document) => document.conflict);
  const notify = useCallback((message) => {
    setToast(String(message));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(''), 6500);
  }, []);
  const safe =
    (operation) =>
    async (...args) => {
      try {
        return await operation(...args);
      } catch (error) {
        notify(error.message);
      }
    };
  useEffect(() => {
    if (!project || sidebarTab !== 'chats' || capabilities.assistant === 'chatgpt') return;
    let alive = true;
    request('models')
      .then(({ providers, errors }) => {
        if (!alive) return;
        const models = providers.flatMap((provider) =>
          provider.models.map((model) => ({
            id: JSON.stringify({ provider: provider.id, model: model.id }),
            name: model.name || model.id,
            efforts: (model.reasoning?.efforts || []).map((e) => e.id),
          })),
        );
        setChatModels(models);
        setChatModel(
          (prior) =>
            prior ||
            models.find((m) => {
              const route = JSON.parse(m.id);
              return `${route.provider}/${route.model}` === capabilities.model;
            })?.id ||
            models[0]?.id ||
            '',
        );
        if (!models.length && errors?.length) setChatError(errors.join('；'));
      })
      .catch((error) => alive && setChatError(error.message));
    return () => {
      alive = false;
    };
  }, [project?.id, sidebarTab, capabilities.assistant]);
  useEffect(() => {
    if (!chatModel || capabilities.assistant !== 'dsh') return;
    let alive = true;
    setChatReasoning(null);
    setChatReasoningLoading(true);
    // listModels returns summaries; reasoning controls live in resolved model metadata.
    request('modelInfo', { model: JSON.parse(chatModel) })
      .then((info) => {
        if (alive) setChatReasoning(info?.reasoning || null);
      })
      .catch((error) => alive && setChatError('无法读取思考强度：' + error.message))
      .finally(() => alive && setChatReasoningLoading(false));
    return () => { alive = false; };
  }, [chatModel, capabilities.assistant]);
  const pendingProposals = useMemo(
    () => proposals.filter((proposal) => proposal.files?.length),
    [proposals],
  );
  const activeModelLabel = useMemo(() => {
    if (chatModel) {
      const found = chatModels.find((item) => item.id === chatModel);
      if (found) return found.name;
      try {
        const parsed = JSON.parse(chatModel);
        return parsed.model || chatModel;
      } catch {
        return chatModel;
      }
    }
    return capabilities.model || '未连接';
  }, [chatModel, chatModels, capabilities.model]);
  const chatRunningRef = useRef(chatRunning);
  chatRunningRef.current = chatRunning;
  const applyProposalsList = useCallback((nextList) => {
    const sig = JSON.stringify(
      (nextList || []).map((p) => [
        p.id,
        p.files?.map((f) => `${f.path}:${f.additions}:${f.deletions}:${f.hunks?.length}`),
      ]),
    );
    if (sig !== lastProposalsSigRef.current) {
      lastProposalsSigRef.current = sig;
      setProposals(nextList || []);
    }
  }, []);
  useEffect(() => {
    if (!project || sidebarTab !== 'chats' || !capabilities.agent) return undefined;
    let alive = true;
    let chatPending = false;
    let proposalPending = false;
    let chatTimer = 0;
    let proposalTimer = 0;
    const refreshProposals = () => {
      if (proposalPending) return;
      proposalPending = true;
      request('proposals', { id: project.id })
        .then((result) => {
          if (alive) applyProposalsList(result.proposals);
        })
        .catch(() => {})
        .finally(() => {
          proposalPending = false;
        });
    };
    const refreshChat = () => {
      if (chatPending) return Promise.resolve();
      chatPending = true;
      return request('chatState', {
        id: project.id,
        path: latest.current.active || project.mainFile,
      })
        .then((result) => {
          if (!alive) return;
          const serverMessages = result.messages || [];
          const lastServer = serverMessages.at(-1);
          const chatSig = JSON.stringify([
            serverMessages.length,
            lastServer?.id,
            lastServer?.text?.length,
            lastServer?.streaming,
            result.running,
            result.activity || '',
            Boolean(result.staleTools),
            result.error || '',
            result.conversationId || '',
            (result.conversations || []).map((c) => `${c.id}:${c.title}`),
            result.chatFolder || '',
            result.workspacePath || '',
          ]);
          if (chatSig !== lastChatSigRef.current) {
            lastChatSigRef.current = chatSig;
            setChatMessages((prior) => {
              if (sendingChatRef.current) {
                const pendingLocals = prior.filter((m) => String(m.id).startsWith('local:'));
                if (
                  pendingLocals.length &&
                  !pendingLocals.every((local) =>
                    serverMessages.some((m) => m.role === 'user' && m.text === local.text),
                  )
                ) {
                  return [...serverMessages, ...pendingLocals];
                }
              }
              return serverMessages;
            });
            setChatHistory(result.conversations || []);
            setChatFolder(result.chatFolder || '');
            setChatWorkspace(result.workspacePath || '');
            setConversationId(result.conversationId || '');
          }
          if (
            result.conversationId &&
            restoredChatSelection.current !== result.conversationId &&
            (result.model || result.effort !== undefined)
          ) {
            restoredChatSelection.current = result.conversationId;
            if (typeof result.model === 'object' && result.model) {
              setChatModel(
                JSON.stringify({ provider: result.model.provider, model: result.model.model }),
              );
              setChatEffort(result.model.reasoningEffort || '');
            } else if (typeof result.model === 'string') {
              setChatModel(result.model);
              setChatEffort(result.effort || '');
            }
          }
          const nowRunning = !!result.running;
          setChatRunning(nowRunning);
          setChatActivity(nowRunning ? result.activity || '' : '');
          setChatStaleTools(!!result.staleTools);
          setChatError(result.error || '');
          if (Array.isArray(result.proposals)) applyProposalsList(result.proposals);
          if (wasChatRunningRef.current && !nowRunning) {
            refreshProposals();
            const currentProject = latest.current.project;
            if (currentProject) {
              request('refresh', { id: currentProject.id })
                .then((payload) => {
                  if (!alive || latest.current.project?.id !== currentProject.id) return;
                  if (payload?.project) setProject(payload.project);
                  if (Array.isArray(payload?.tree?.directories)) {
                    setDirectories(payload.tree.directories);
                  }
                  const treeFiles = Array.isArray(payload?.tree?.files) ? payload.tree.files : [];
                  setTree(treeFiles);
                  refreshSymbols(currentProject.id);

                  const treeMap = new Map(treeFiles.map((file) => [file.path, file]));
                  const prevDocs = latest.current.documents;
                  const staleClean = Object.keys(prevDocs).filter(
                    (p) => !treeMap.has(p) && !prevDocs[p]?.dirty,
                  );
                  if (staleClean.length) {
                    const nextDocs = { ...prevDocs };
                    for (const p of staleClean) delete nextDocs[p];
                    storeDocuments(nextDocs);
                    if (staleClean.includes(latest.current.active)) {
                      setActive(Object.keys(nextDocs).at(-1) || '');
                    }
                  }

                  for (const [docPath, docEntry] of Object.entries(prevDocs)) {
                    if (!docEntry || docEntry.dirty || docEntry.binary) continue;
                    const diskMeta = treeMap.get(docPath);
                    if (!diskMeta || diskMeta.mtimeMs === docEntry.mtimeMs) continue;
                    request('file', { id: currentProject.id, path: docPath })
                      .then((file) => {
                        if (!alive || latest.current.project?.id !== currentProject.id) return;
                        const docNow = latest.current.documents[docPath];
                        if (!docNow || docNow.dirty || docNow.text === file.text) return;
                        storeDocuments((prior) => ({
                          ...prior,
                          [docPath]: { ...file, dirty: false },
                        }));
                      })
                      .catch(() => {});
                  }

                  if (payload?.pdfMtimeMs && payload.pdfMtimeMs > observedBuild.current) {
                    observedBuild.current = payload.pdfMtimeMs;
                    setBuild((prior) => ({
                      ...(prior || { ok: true }),
                      ok: true,
                      pdfUrl: `/plugins/dsh-inleaf/pdf?id=${currentProject.id}&v=${payload.pdfMtimeMs}`,
                    }));
                  }
                })
                .catch(() => {});
            }
          }
          wasChatRunningRef.current = nowRunning;
          if (result.models) {
            setChatModels((prior) =>
              JSON.stringify(prior) === JSON.stringify(result.models) ? prior : result.models,
            );
            setChatModel(
              (prior) =>
                prior ||
                (typeof result.model === 'string'
                  ? result.model
                  : result.model
                    ? JSON.stringify({ provider: result.model.provider, model: result.model.model })
                    : '') ||
                result.models.find((model) => model.isDefault)?.id ||
                result.models[0]?.id ||
                '',
            );
          }
        })
        .catch((error) => {
          if (alive) setChatError(error.message);
        })
        .finally(() => {
          chatPending = false;
        });
    };
    const scheduleChat = () => {
      if (!alive) return;
      const delay = chatRunningRef.current ? 500 : 3000;
      chatTimer = setTimeout(() => {
        if (!alive) return;
        if (typeof document !== 'undefined' && document.hidden) {
          scheduleChat();
          return;
        }
        refreshChat().finally(scheduleChat);
      }, delay);
    };
    refreshChat().finally(scheduleChat);
    refreshProposals();
    proposalTimer = setInterval(() => {
      if (!document.hidden) refreshProposals();
    }, 4000);
    return () => {
      alive = false;
      clearTimeout(chatTimer);
      clearInterval(proposalTimer);
    };
  }, [project?.id, sidebarTab, capabilities.agent, applyProposalsList]);
  const lastChatMessageTextLen = chatMessages.at(-1)?.text?.length || 0;
  useEffect(() => {
    if (sidebarTab === 'chats' && chatPinnedRef.current) {
      chatEnd.current?.scrollIntoView({ block: 'end' });
    }
  }, [
    chatMessages.length,
    lastChatMessageTextLen,
    chatRunning,
    pendingProposals.length,
    sidebarTab,
  ]);
  const updateDoc = (path, update) =>
    storeDocuments((prior) => ({ ...prior, [path]: { ...prior[path], ...update } }));
  const refreshSymbols = useCallback(async (id) => {
    try {
      const result = await request('symbols', { id });
      if (latest.current.project?.id === id) setSymbols(result);
    } catch {}
  }, []);

  const save = useCallback(async (path) => {
    const state = latest.current;
    path = path || state.active;
    const current = state.documents[path];
    if (!current || current.binary || !current.dirty) return true;
    if (current.conflict) throw new Error('磁盘文件已变化，请先处理冲突');
    if (pendingSaves.current.has(path)) {
      await pendingSaves.current.get(path);
      return save(path);
    }
    const job = (async () => {
      const result = await request('save', {
        id: state.project.id,
        path,
        text: current.text,
        baseMtime: current.mtimeMs,
      });
      if (latest.current.project?.id !== state.project.id) return false;
      if (result.conflict) {
        storeDocuments((prior) => ({ ...prior, [path]: { ...prior[path], conflict: result } }));
        throw new Error(`磁盘文件发生变化 ${path}。当前草稿已保留，请审阅冲突。`);
      }
      storeDocuments((prior) => ({
        ...prior,
        [path]: {
          ...prior[path],
          mtimeMs: result.mtimeMs,
          dirty: prior[path].text !== current.text,
        },
      }));
      return latest.current.documents[path]?.text === current.text;
    })();
    pendingSaves.current.set(path, job);
    try {
      return await job;
    } finally {
      pendingSaves.current.delete(path);
    }
  }, []);
  async function saveAll(excludePaths = []) {
    const excluded = Array.isArray(excludePaths) ? excludePaths : [excludePaths];
    for (const [path, value] of Object.entries(latest.current.documents)) {
      if (excluded.some((ex) => ex && (path === ex || path.startsWith(ex + '/')))) continue;
      if (value.dirty && !(await save(path))) throw new Error('正在保存，请稍后重试');
    }
  }
  useEffect(() => {
    if (!project || busy) return;
    const timeout = setTimeout(() => {
      for (const [path, value] of Object.entries(documents))
        if (value.dirty && !value.conflict) save(path).catch((error) => notify(error.message));
    }, 900);
    return () => clearTimeout(timeout);
  }, [documents, project, busy, save, notify]);
  useEffect(() => {
    function leave(event) {
      if (Object.values(latest.current.documents).some((value) => value.dirty)) {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', leave);
    return () => {
      window.removeEventListener('beforeunload', leave);
      clearTimeout(timer.current);
    };
  }, []);

  async function activate(payload) {
    setProject(payload.project);
    try {
      localStorage.setItem('inleaf.lastProject', payload.project.id);
    } catch {}
    lastCompileAttempt.current = null;
    setEditRevision(0);
    try {
      setAutoCompile(localStorage.getItem(`inleaf.autoCompile.${payload.project.id}`) === 'true');
    } catch {
      setAutoCompile(false);
    }
    setMode('pdf');
    setSidebarTab('files');
    const files = payload.tree?.files || [];
    const dirs = payload.tree?.directories || [];
    setTree(files);
    setDirectories(dirs);
    setCollapsed(collectFolderPaths(files, dirs));
    setCreating(null);
    setSelectedFolder('');
    setSelectedTreePath('');
    storeDocuments({});
    setActive('');
    setBuild(null);
    observedBuild.current = payload.settings?.lastCompile?.at || 0;
    setSelection(null);
    setProposals([]);
    lastProposalsSigRef.current = '';
    lastChatSigRef.current = '';
    autoAppliedSignatureRef.current = '';
    setLastApplied(null);
    setReviewTargetId('');
    setConfirmDeletePath('');
    setFileMenu(null);
    setTabMenu(null);
    setChatMessages([]);
    setChatRunning(false);
    setChatError('');
    setChatInput('');
    setChatHistory([]);
    setChatFolder('');
    setConversationId('');
    setChatModels([]);
    restoredChatSelection.current = '';
    setChatModel('');
    setChatEffort('');
    setFilter('');
    setSymbols({ headings: [], citations: [], labels: [] });
    setCapabilities(payload.capabilities || { engines: [] });
    if (payload.project.mainFile) {
      const file = await request('file', {
        id: payload.project.id,
        path: payload.project.mainFile,
      });
      storeDocuments({ [file.path]: { ...file, dirty: false } });
      setActive(file.path);
    }
    if (payload.settings?.lastCompile) {
      const previous = payload.settings.lastCompile;
      const savedLog = await request('log', { id: payload.project.id }).catch(() => ({}));
      setBuild({
        ...previous,
        ...savedLog,
        pdfUrl: previous.pdfFile
          ? `/plugins/dsh-inleaf/pdf?id=${payload.project.id}&v=${Date.now()}`
          : undefined,
      });
      if (previous.ok === false) {
        setMode('pdf');
        setLogsOpen(true);
      }
    }
    request('recent').then((data) => setRecent(data.recent));
    refreshSymbols(payload.project.id);
  }
  async function openProject(value, byId = false) {
    await saveAll();
    setBusy('打开项目');
    try {
      const payload = await request(
        byId ? 'refresh' : 'open',
        byId ? { id: value } : { path: value },
      );
      await activate(payload);
      setModal('');
    } finally {
      setBusy('');
    }
  }
  useEffect(() => {
    let alive = true;
    request('bootstrap')
      .then(async (data) => {
        if (!alive) return;
        setRecent(data.recent || []);
        setCapabilities(data.capabilities || {});
        let projectId = data.lastProjectId;
        try {
          const remembered = localStorage.getItem('inleaf.lastProject');
          if ((data.recent || []).some((item) => item.id === remembered)) projectId = remembered;
        } catch {}
        if (projectId) {
          try {
            const payload = await request('refresh', { id: projectId });
            if (alive) await activate(payload);
          } catch (error) {
            notify(error.message);
          }
        }
      })
      .catch((error) => notify(error.message));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!project) return;
    const controller = new AbortController();
    async function poll() {
      try {
        const result = await request('proposals', { id: project.id });
        if (controller.signal.aborted) return;
        applyProposalsList(result.proposals);
        const summary = result.build;
        if (summary?.at && summary.at !== observedBuild.current) {
          const log = await request('log', { id: project.id });
          if (controller.signal.aborted) return;
          observedBuild.current = summary.at;
          setBuild((prior) => ({
            ...summary,
            ...log,
            pdfUrl: summary.ok
              ? `/plugins/dsh-inleaf/pdf?id=${project.id}&v=${summary.at}`
              : prior?.pdfUrl,
          }));
          if (!summary.ok) {
            setMode('pdf');
            setLogsOpen(true);
          } else setLogsOpen(false);
        }
      } catch {}
    }
    poll();
    const interval = setInterval(poll, 4000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [project?.id]);
  async function pickFolder() {
    setPickingFolder(true);
    try {
      const picker = globalThis.__DSH_DIRECTORY_PICKER__;
      const workspace = ctx.get?.('uiWorkspace') || ctx.uiWorkspace;
      const picked = picker?.pick
        ? await picker.pick()
        : workspace?.pickDirectory
          ? await workspace.pickDirectory()
          : (await request('pickDirectory')).path;
      const path = typeof picked === 'string' ? picked : picked?.path;
      if (path) setFolder(path);
      return path || null;
    } finally {
      setPickingFolder(false);
    }
  }
  function openProjectModal() {
    setFolder('');
    setModal('open');
    request('recent')
      .then((data) => setRecent(data.recent || []))
      .catch(() => {});
  }
  async function forgetRecent(id, event) {
    event.stopPropagation();
    await request('forget', { id });
    setRecent((prior) => prior.filter((item) => item.id !== id));
  }
  async function openFolder() {
    await saveAll();
    const path = await pickFolder();
    if (path) await openProject(path);
  }
  async function chooseChatWorkspace() {
    const path = await pickFolder();
    if (!path) return;
    const result = await request('chatWorkspace', { id: project.id, path });
    setChatWorkspace(result.workspacePath);
    notify('已更新聊天工作目录');
  }
  async function openFile(path, line) {
    if (!project || latest.current.busy) return;
    if (!latest.current.documents[path]) {
      const file = await request('file', { id: project.id, path });
      if (file.binary && !['pdf', 'image'].includes(file.kind))
        throw new Error('暂不支持预览此文件格式');
      storeDocuments((prior) => ({ ...prior, [path]: { ...file, dirty: false } }));
    }
    setSelectedFolder(path.split('/').slice(0, -1).join('/'));
    setSelectedTreePath(path);
    setActive(path);
    setSelection(null);
    setModal('');
    setMobile('source');
    if (line) {
      if (
        latest.current.active === path &&
        latest.current.documents[path] &&
        !latest.current.documents[path].binary &&
        editorRef.current
      ) {
        pendingJumpRef.current = null;
        editorRef.current.jump(line);
      } else {
        pendingJumpRef.current = { path, line };
      }
    }
  }
  useEffect(() => {
    const pending = pendingJumpRef.current;
    if (pending && active === pending.path && doc && !doc.binary && editorRef.current) {
      pendingJumpRef.current = null;
      editorRef.current.jump(pending.line);
    }
  }, [active, doc?.binary]);
  async function closeFile(event, path) {
    event.stopPropagation();
    if (!(await save(path))) return;
    const next = { ...latest.current.documents };
    delete next[path];
    storeDocuments(next);
    if (active === path) setActive(Object.keys(next).at(-1) || '');
  }
  async function refresh() {
    if (!project) return;
    const payload = await request('refresh', { id: project.id });
    setTree(payload.tree.files);
    setDirectories(payload.tree.directories || []);
    setProject(payload.project);
    refreshSymbols(project.id);
  }
  function changeAutoCompile(enabled) {
    if (enabled) lastCompileAttempt.current = null;
    setAutoCompile(enabled);
    try {
      localStorage.setItem(`inleaf.autoCompile.${project.id}`, String(enabled));
    } catch {}
  }
  async function compile(options = {}) {
    const state = latest.current;
    if (!state.project || state.busy || compileRunning.current) return;
    const target = state.project;
    const automatic = options.automatic === true;
    compileRunning.current = true;
    lastCompileAttempt.current = { id: target.id, revision: state.editRevision };
    setCompiling(true);
    let saved = false;
    try {
      await saveAll();
      if (latest.current.project?.id !== target.id) return;
      saved = true;
      const result = await request('compile', { id: target.id, engine: target.engine });
      if (latest.current.project?.id !== target.id) return;
      observedBuild.current = result.at || observedBuild.current;
      setBuild((prior) => ({ ...result, pdfUrl: result.ok ? result.pdfUrl : prior?.pdfUrl }));
      if (!automatic || !result.ok) setMode('pdf');
      setLogsOpen(!result.ok);
      if (result.ok) {
        if (!automatic)
          notify(`编译完成 · ${result.engine} · ${(result.durationMs / 1000).toFixed(1)}s`);
      } else {
        setMobile('preview');
        if (!automatic) notify('编译失败，点击诊断信息可定位源码');
      }
      refreshSymbols(target.id);
    } catch (error) {
      if (latest.current.project?.id !== target.id) return;
      if (!saved) {
        notify(error.message);
        return;
      }
      setBuild((prior) => ({
        ...prior,
        ok: false,
        log: error.message,
        errors: [{ path: target.mainFile, message: error.message, severity: 'error' }],
        warnings: [],
      }));
      setMode('pdf');
      setLogsOpen(true);
      setMobile('preview');
    } finally {
      compileRunning.current = false;
      setCompiling(false);
    }
  }
  useEffect(() => {
    if (!project || !autoCompile || compiling || busy) return;
    const attempted = lastCompileAttempt.current;
    if (attempted?.id === project.id && attempted.revision === editRevision) return;
    if (hasEditorConflict) return;
    const timeout = setTimeout(() => {
      compile({ automatic: true });
    }, 1500);
    return () => clearTimeout(timeout);
  }, [project?.id, autoCompile, compiling, busy, editRevision, hasEditorConflict]);
  latest.current.compile = compile;
  latest.current.saveAll = saveAll;
  latest.current.notify = notify;
  latest.current.setModal = setModal;
  latest.current.setQuery = setQuery;
  latest.current.setWrap = setWrap;
  latest.current.setFontSize = setFontSize;
  useEffect(() => {
    const handler = (event) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.key === 'Process')
        return;
      if (event.altKey && event.code === 'KeyZ' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        latest.current.setWrap((value) => !value);
        return;
      }
      if (!(event.metaKey || event.ctrlKey)) return;
      if (
        !event.altKey &&
        (event.code === 'Equal' || event.code === 'NumpadAdd' || event.key === '+')
      ) {
        event.preventDefault();
        latest.current.setFontSize((value) => Math.min(24, value + 1));
        return;
      }
      if (
        !event.altKey &&
        (event.code === 'Minus' || event.code === 'NumpadSubtract' || event.key === '-')
      ) {
        event.preventDefault();
        latest.current.setFontSize((value) => Math.max(10, value - 1));
        return;
      }
      if (event.shiftKey && event.code === 'KeyM') {
        event.preventDefault();
        latest.current.setModal('math');
        return;
      }
      if (event.shiftKey && ['Period', 'Comma'].includes(event.code)) {
        event.preventDefault();
        latest.current.setFontSize((value) =>
          Math.min(24, Math.max(10, value + (event.code === 'Period' ? 1 : -1))),
        );
        return;
      }
      if (event.code === 'Comma' && !event.shiftKey) {
        event.preventDefault();
        latest.current.setModal('settings');
        return;
      }
      if (event.key.toLowerCase() === 'p') {
        event.preventDefault();
        latest.current.setModal('quick');
        latest.current.setQuery('');
      }
      if (event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        latest.current.setModal('search');
        latest.current.setQuery('');
      }
      if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!latest.current.project?.mainFile) {
          latest.current
            .saveAll()
            .then(() => latest.current.notify('已保存'))
            .catch((error) => latest.current.notify(error.message));
        } else {
          latest.current.compile().catch((error) => latest.current.notify(error.message));
        }
      }
      if (
        event.key === 'Enter' &&
        !event.target.closest('textarea,input,[contenteditable="true"],.il-compose')
      ) {
        event.preventDefault();
        latest.current.compile().catch((error) => latest.current.notify(error.message));
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  useEffect(() => {
    const onPointerDown = (event) => {
      const menu = compileMenuRef.current;
      if (menu?.open && !menu.contains(event.target)) menu.open = false;
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && compileMenuRef.current?.open) {
        compileMenuRef.current.open = false;
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);
  async function syncPdf() {
    const result = await request('syncPdf', {
      id: project.id,
      path: active,
      line: selection?.startLine || 1,
    });
    setTargetPage({ page: result.page, at: Date.now() });
    setMode('pdf');
    setMobile('preview');
  }
  async function reverseSync(page, x, y) {
    const result = await request('syncSource', { id: project.id, page, x, y });
    await openFile(result.path, result.line);
  }
  function startResize(event) {
    event.preventDefault();
    const element = paneRef.current;
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (event) => {
      const rect = element.getBoundingClientRect();
      setRatio(Math.max(0.25, Math.min(0.75, (event.clientX - rect.left) / rect.width)));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  }
  async function attachChatImages(fileList) {
    const allowed = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
    const incoming = [...(fileList || [])].filter((file) => allowed.has(file.type));
    if (!incoming.length) return;
    const slots = Math.max(0, 4 - chatImages.length);
    if (slots === 0) {
      setChatError('单次最多附带 4 张图片');
      return;
    }
    const added = [];
    for (const file of incoming.slice(0, slots)) {
      if (file.size > 6 * 1024 * 1024) {
        setChatError(`图片过大：${file.name || 'image'}（限制 6 MB）`);
        continue;
      }
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.readAsDataURL(file);
      });
      added.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name || 'screenshot.png',
        mimeType: file.type,
        dataUrl,
      });
    }
    if (added.length) {
      setChatError('');
      setChatImages((prior) => [...prior, ...added].slice(0, 4));
    }
  }
  async function sendChat(preset) {
    const text = String(preset ?? chatInput).trim();
    const images = preset ? [] : chatImages;
    if ((!text && images.length === 0) || !project || chatRunning) return;
    const displayText = text || '请查看附图';
    setChatInput('');
    if (!preset) setChatImages([]);
    setChatError('');
    try {
      await saveAll();
    } catch (error) {
      setChatError(error.message);
      if (!preset && images.length) setChatImages(images);
      return;
    }
    chatPinnedRef.current = true;
    sendingChatRef.current = true;
    setChatMessages((prior) => [
      ...prior,
      {
        id: `local:${Date.now()}`,
        role: 'user',
        text: displayText,
        ...(images.length ? { images } : {}),
      },
    ]);
    setChatRunning(true);
    try {
      const result = await request('chatSend', {
        id: project.id,
        path: active || project.mainFile,
        instruction: text,
        autoApply,
        ...(images.length
          ? {
              images: images.map(({ name, mimeType, dataUrl }) => ({ name, mimeType, dataUrl })),
            }
          : {}),
        ...(capabilities.assistant === 'chatgpt'
          ? { model: chatModel || undefined, effort: chatEffort || undefined }
          : chatModel
            ? {
                model: {
                  ...JSON.parse(chatModel),
                  ...(chatEffort ? { reasoningEffort: chatEffort } : {}),
                },
              }
            : {}),
        scope: 'project',
        selection: selection?.text ? selection : undefined,
      });
      setChatRunning(!!result?.running);
      setChatActivity(result?.running ? result.activity || '' : '');
    } catch (error) {
      setChatError(error.message);
      setChatInput((value) => value || text);
      if (!preset && images.length) setChatImages((prior) => (prior.length ? prior : images));
      setChatRunning(false);
      setChatActivity('');
    } finally {
      sendingChatRef.current = false;
    }
  }
  async function cancelChat() {
    if (!project) return;
    try {
      const result = await request('chatCancel', { id: project.id });
      if (result?.messages) setChatMessages(result.messages);
      setChatRunning(!!result?.running);
      setChatActivity('');
    } catch (error) {
      setChatError(error.message);
    }
  }
  function resizeSidebar(event) {
    event.preventDefault();
    const handle = event.currentTarget;
    const start = event.clientX,
      width = sidebarWidth;
    handle.setPointerCapture(event.pointerId);
    const move = (e) => {
      const next = Math.round(
        Math.max(220, Math.min(640, window.innerWidth * 0.55, width + e.clientX - start)),
      );
      setSidebarWidth(next);
      try {
        localStorage.setItem('inleaf.sidebarWidth', String(next));
      } catch {}
    };
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  }
  async function switchChat(id) {
    const result = await request('chatSession', { id: project.id, conversationId: id });
    lastChatSigRef.current = '';
    setChatMessages(result.messages || []);
    setConversationId(result.conversationId);
    restoredChatSelection.current = result.conversationId;
    setChatModel(
      typeof result.model === 'object' && result.model
        ? JSON.stringify({ provider: result.model.provider, model: result.model.model })
        : result.model || '',
    );
    setChatEffort(result.model?.reasoningEffort || result.effort || '');
    setChatStaleTools(!!result.staleTools);
    setChatActivity('');
    setChatError(result.error || '');
  }
  async function newChat() {
    if (!project || busy || chatRunning) return;
    setBusy('新建对话');
    try {
      await saveAll();
      await request('chatSession', {
        id: project.id,
        path: active || project.mainFile,
        fresh: true,
      });
      lastChatSigRef.current = '';
      setChatMessages([]);
      setChatError('');
      setChatInput('');
      setChatImages([]);
      setChatActivity('');
      setChatStaleTools(false);
      setChatRunning(false);
      setSidebarTab('chats');
      setSidebarCollapsed(false);
    } catch (error) {
      setChatError(error.message);
    } finally {
      setBusy('');
    }
  }
  async function openConversation(options = {}) {
    if (!project || busy) return null;
    const instruction = String(options.instruction || '').trim();
    setBusy('打开 DSH 对话');
    try {
      await saveAll();
      const result = await request('chatSession', {
        id: project.id,
        path: active || project.mainFile,
        instruction: instruction || undefined,
        selection: selection?.text ? selection : undefined,
        fresh: options.fresh === true,
      });
      if (!result?.sessionId) throw new Error('未能创建 DSH 对话');
      const workspace = ctx.get?.('uiWorkspace') || ctx.uiWorkspace;
      if (!workspace?.openSession) throw new Error('当前 DSH 环境不支持打开内置对话');
      workspace.openSession(result.sessionId);
      return result;
    } catch (error) {
      notify(error.message);
      return null;
    } finally {
      setBusy('');
    }
  }
  async function propose(options = {}) {
    setSidebarCollapsed(false);
    setSidebarTab('chats');
    const task = String(options.instruction ?? '').trim();
    if (!task) return;
    await sendChat(task);
  }
  async function applyProposal(proposal, all) {
    const rebuild = autoCompile || (mode === 'pdf' && build?.ok === false);
    await saveAll();
    setApplyingProposals(true);
    try {
      const selections = proposal.files
        .map((file) => ({
          path: file.path,
          hunks: all
            ? file.hunks.map((hunk) => hunk.index)
            : (selectedHunks[`${proposal.id}:${file.path}`] ??
              file.hunks.map((hunk) => hunk.index)),
        }))
        .filter((file) => file.hunks.length);
      const result = await request('applyProposal', {
        id: project.id,
        proposalId: proposal.id,
        selections,
      });
      lastProposalsSigRef.current = '';
      setProposals((prior) =>
        result.remaining
          ? prior.map((item) => (item.id === proposal.id ? result.remaining : item))
          : prior.filter((item) => item.id !== proposal.id),
      );
      setSelectedHunks({});
      if (result.backupId && result.applied?.length) {
        setLastApplied({
          backupId: result.backupId,
          paths: result.applied,
          count: result.applied.length,
          at: Date.now(),
        });
      }
      await reloadDocuments(result.applied);
      await refresh();
      notify(`已应用 ${result.applied.length} 个文件 · 已创建恢复点`);
    } finally {
      setApplyingProposals(false);
    }
    if (rebuild && project.mainFile) {
      await compile({ automatic: true });
    }
  }
  async function applyAllPending({ automatic = false, proposalIds } = {}) {
    if (!project || applyingProposals || !pendingProposals.length) return;
    const targets = proposalIds
      ? pendingProposals.filter((p) => proposalIds.includes(p.id))
      : pendingProposals;
    if (!targets.length) return;
    const targetPaths = [...new Set(targets.flatMap((p) => p.files.map((f) => f.path)))];
    if (automatic) {
      const blocked = targetPaths.find((path) => {
        const docState = latest.current.documents[path];
        return docState?.dirty || docState?.conflict;
      });
      if (blocked) {
        notify(`文件 ${blocked} 有未保存编辑或冲突，暂不自动应用`);
        return;
      }
    }
    const rebuild = autoCompile || (mode === 'pdf' && build?.ok === false);
    setApplyingProposals(true);
    try {
      await saveAll();
      const result = await request('applyProposals', {
        id: project.id,
        ...(proposalIds ? { proposalIds } : {}),
      });
      lastProposalsSigRef.current = '';
      setProposals(result.remaining || []);
      setSelectedHunks({});
      if (modal === 'review' && !(result.remaining || []).length) {
        setModal('');
        setReviewTargetId('');
      }
      if (result.backupId && result.applied?.length) {
        setLastApplied({
          backupId: result.backupId,
          paths: result.applied,
          count: result.applied.length,
          at: Date.now(),
        });
      }
      await reloadDocuments(result.applied || []);
      await refresh();
      notify(
        automatic
          ? `已自动应用 ${result.applied.length} 个文件 · 可随时撤销`
          : `已应用 ${result.applied.length} 个文件 · 已创建恢复点`,
      );
    } finally {
      setApplyingProposals(false);
    }
    if (rebuild && project.mainFile) {
      await compile({ automatic: true });
    }
  }
  async function discardAllPending(proposalIds) {
    if (!project || applyingProposals) return;
    setApplyingProposals(true);
    try {
      const result = await request('discardProposals', {
        id: project.id,
        ...(proposalIds ? { proposalIds } : {}),
      });
      lastProposalsSigRef.current = '';
      setProposals(result.remaining || []);
      setSelectedHunks({});
      if (modal === 'review' && !(result.remaining || []).length) {
        setModal('');
        setReviewTargetId('');
      }
    } finally {
      setApplyingProposals(false);
    }
  }
  async function undoLastApply() {
    if (!project || !lastApplied || applyingProposals) return;
    const rebuild = autoCompile || (mode === 'pdf' && build?.ok === false);
    setApplyingProposals(true);
    try {
      await saveAll();
      const result = await request('undoBackup', {
        id: project.id,
        backupId: lastApplied.backupId,
        paths: lastApplied.paths,
      });
      await reloadDocuments(result.applied || [], result.deleted || []);
      if (result.tree) {
        setTree(result.tree.files);
        setDirectories(result.tree.directories || []);
      }
      if (result.project) setProject(result.project);
      refreshSymbols(project.id);
      setLastApplied(null);
      notify('已撤销上次修改');
    } finally {
      setApplyingProposals(false);
    }
    if (rebuild && project.mainFile) {
      await compile({ automatic: true });
    }
  }
  useEffect(() => {
    if (!autoApply || !project || !pendingProposals.length || applyingProposals || busy) return;
    const sig = pendingProposals.map((p) => p.id).join(',');
    if (autoAppliedSignatureRef.current === sig) return;
    autoAppliedSignatureRef.current = sig;
    applyAllPending({ automatic: true }).catch((error) => notify(error.message));
  }, [autoApply, project?.id, pendingProposals, applyingProposals, busy]);
  async function reloadDocuments(paths, deleted = []) {
    const next = { ...latest.current.documents };
    for (const path of paths)
      if (next[path] && !deleted.includes(path))
        next[path] = { ...(await request('file', { id: project.id, path })), dirty: false };
    for (const path of deleted) delete next[path];
    storeDocuments(next);
    if (!next[active]) setActive(Object.keys(next)[0] || '');
  }
  async function previewPublish() {
    await saveAll();
    setBusy('准备发布');
    try {
      setPublish(await request('publishPreview', { id: project.id }));
      setPublished(false);
      setModal('publish');
    } finally {
      setBusy('');
    }
  }
  async function downloadZip(openOverleaf = false) {
    if (openOverleaf) {
      // Reserve a real browser tab while the click still has user activation.
      // Desktop windows instead hand the completed loopback URL to the OS.
      const popup = location.protocol === 'dsh-app:' ? null : window.open('about:blank', '_blank');
      if (popup) popup.opener = null;
      setBusy('准备导入 Overleaf');
      try {
        const bridge = await request('publishOverleaf', {
          id: project.id,
          exportId: publish.exportId,
        });
        setPublish((prior) => ({ ...prior, handoff: bridge }));
        if (popup && !popup.closed) popup.location.replace(bridge.url);
        else window.open(bridge.url, '_blank', 'noopener,noreferrer');
        notify('已打开浏览器导入页，项目创建成功后可保存发布基准');
      } catch (error) {
        popup?.close();
        throw error;
      } finally {
        setBusy('');
      }
      return;
    }
    const result = await request('publishZip', { id: project.id, exportId: publish.exportId });
    const anchor = document.createElement('a');
    anchor.href = result.url;
    anchor.download = result.filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }
  async function scanZip(file) {
    if (!file) return;
    if (file.size > 64 * 1024 * 1024) throw new Error('ZIP 超过 64 MB 限额');
    await saveAll();
    setBusy('比较 ZIP');
    try {
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const result = await request('importScan', { id: project.id, name: file.name, data });
      showImport(result);
    } finally {
      setBusy('');
    }
  }
  function showImport(result) {
    setImportReport(result);
    setAdoptImportName(false);
    setImportChoices(
      Object.fromEntries(
        result.changes.map((change) => [
          change.path,
          change.status === 'conflict'
            ? 'keep-local'
            : change.status === 'merged'
              ? 'merge'
              : 'take-remote',
        ]),
      ),
    );
    setManualMerge({});
    setModal('import');
  }
  async function applyImport() {
    await saveAll();
    setBusy('应用导入');
    try {
      const choices = importReport.changes.map((change) => ({
        path: change.path,
        action: importChoices[change.path],
        content: manualMerge[change.path],
      }));
      const result = await request('importApply', {
        id: project.id,
        importId: importReport.importId,
        adoptName: adoptImportName,
        choices,
      });
      await reloadDocuments(result.applied, result.deleted);
      await refresh();
      setModal('');
      setImportReport(null);
      notify(
        result.nameWarning ||
          (importReport.recovery
            ? '版本已恢复，已备份恢复前的文件'
            : '导入完成，已创建备份。可以重新编译论文'),
      );
    } finally {
      setBusy('');
    }
  }
  function ask(preset) {
    setMobile('source');
    propose({ instruction: preset }).catch((error) => notify(error.message));
  }
  async function createProject() {
    setBusy('创建项目');
    try {
      const payload = await request('createProject', { path: folder, name: newName, template });
      await activate(payload);
      setModal('');
    } finally {
      setBusy('');
    }
  }
  function openRename(path = active) {
    if (typeof path !== 'string') path = active;
    setRenameFrom(path);
    setRenameIsFolder(directories.includes(path));
    setNewName(path.split('/').at(-1));
    setModal('renameFile');
  }
  async function renameCurrentFile() {
    const name = newName.trim();
    if (!name || busy || treeBusy) return;
    if (/[\\/]/.test(name) || ['.', '..'].includes(name)) throw new Error('名称不能包含路径分隔符');
    const to = [...renameFrom.split('/').slice(0, -1), name].join('/');
    if (to === renameFrom) {
      setModal('');
      return;
    }
    setTreeBusy(true);
    try {
      await saveAll();
      await request('renameFile', { id: project.id, from: renameFrom, to });
      const renamed = (path) =>
        path === renameFrom || path.startsWith(renameFrom + '/')
          ? to + path.slice(renameFrom.length)
          : path;
      storeDocuments((prior) =>
        Object.fromEntries(
          Object.entries(prior).map(([path, value]) => {
            const next = { ...value, path: renamed(path) };
            if (value.binary && value.url && renamed(path) !== path) {
              const url = new URL(value.url, 'http://localhost');
              url.searchParams.set('path', renamed(path));
              next.url = url.pathname + url.search;
            }
            return [renamed(path), next];
          }),
        ),
      );
      setActive((path) => renamed(path));
      setSelectedTreePath((path) => renamed(path));
      setSelectedFolder((path) => renamed(path));
      setCollapsed((prior) => new Set([...prior].map(renamed)));
      setSelection(null);
      await refresh();
      setModal('');
    } finally {
      setTreeBusy(false);
    }
  }
  function selectTree(path, folder = directories.includes(path)) {
    setSelectedTreePath(path);
    setSelectedFolder(folder ? path : path.split('/').slice(0, -1).join('/'));
  }
  function treeMenu(event, path = '', folder = false) {
    event.preventDefault();
    event.stopPropagation();
    selectTree(path, folder);
    setTabMenu(null);
    setFileMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 218)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 350)),
      path,
    });
  }
  function clipFile(cut, path = selectedTreePath) {
    if (!path) return;
    setFileClipboard({ id: project.id, path, cut });
    setFileMenu(null);
  }
  async function pasteFile() {
    setFileMenu(null);
    if (!fileClipboard || fileClipboard.id !== project.id || busy || treeBusy) return;
    setTreeBusy(true);
    try {
      await saveAll();
      const from = fileClipboard.path;
      if (fileClipboard.cut) {
        const to = [selectedFolder, from.split('/').at(-1)].filter(Boolean).join('/');
        if (to === from) return;
        await request('renameFile', { id: project.id, from, to });
        const next = {};
        for (const [path, value] of Object.entries(latest.current.documents)) {
          const target =
            path === from || path.startsWith(from + '/') ? to + path.slice(from.length) : path;
          next[target] =
            target === path
              ? value
              : { ...(await request('file', { id: project.id, path: target })), dirty: false };
        }
        storeDocuments(next);
        setActive((path) =>
          path === from || path.startsWith(from + '/') ? to + path.slice(from.length) : path,
        );
        setFileClipboard(null);
        selectTree(to, directories.includes(from));
      } else {
        const result = await request('copyFile', { id: project.id, from, parent: selectedFolder });
        selectTree(result.to, directories.includes(from));
      }
      await refresh();
    } finally {
      setTreeBusy(false);
    }
  }
  const rows = useMemo(() => {
    const folderRows = new Map(
      directories
        .filter((path) => !filter || path.toLowerCase().includes(filter.toLowerCase()))
        .map((path) => [path, { path, folder: true }]),
    );
    for (const file of tree.filter(
      (file) => !filter || file.path.toLowerCase().includes(filter.toLowerCase()),
    )) {
      const parts = file.path.split('/');
      for (let index = 1; index < parts.length; index++) {
        const path = parts.slice(0, index).join('/');
        folderRows.set(path, { path, folder: true });
      }
      folderRows.set(file.path, file);
    }
    return [...folderRows.values()].sort(compareProjectEntries);
  }, [directories, tree, filter]);
  const wordCount = useMemo(() => {
    if (!doc || doc.binary || !doc.text) return 0;
    const trimmed = doc.text.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [doc?.binary, doc?.text]);
  async function deleteEntry(path = selectedTreePath, { confirmed = false } = {}) {
    setFileMenu(null);
    if (!path || busy || treeBusy || deletionLock.current) return;
    const isNonEmptyFolder =
      directories.includes(path) &&
      (tree.some((file) => file.path.startsWith(path + '/')) ||
        directories.some((dir) => dir.startsWith(path + '/')));
    if (isNonEmptyFolder && !confirmed) {
      setConfirmDeletePath(path);
      setModal('confirmDelete');
      return;
    }
    const visibleBefore = rows.filter(
      (row) =>
        (filter ||
          !row.path
            .split('/')
            .slice(0, -1)
            .some((_, index, parts) => collapsed.has(parts.slice(0, index + 1).join('/')))) &&
        row.path !== path &&
        !row.path.startsWith(path + '/'),
    );
    const removedIdx = rows.findIndex((row) => row.path === path);
    const fallbackRow =
      visibleBefore[Math.min(Math.max(0, removedIdx), visibleBefore.length - 1)] || null;
    deletionLock.current = true;
    setTreeBusy(true);
    try {
      await saveAll([path]);
      const result = await request('deleteFile', { id: project.id, path });
      const deleted = Object.keys(latest.current.documents).filter(
        (name) => name === path || name.startsWith(path + '/'),
      );
      await reloadDocuments([], deleted);
      setTree(result.tree.files);
      setDirectories(result.tree.directories || []);
      if (result.project) setProject(result.project);
      setConfirmDeletePath('');
      if (modal === 'confirmDelete') setModal('');
      if (fallbackRow) {
        selectTree(fallbackRow.path, !!fallbackRow.folder);
        requestAnimationFrame(() => {
          treeRef.current
            ?.querySelector(`[data-tree-path="${CSS.escape(fallbackRow.path)}"]`)
            ?.focus();
        });
      } else {
        setSelectedTreePath('');
        setSelectedFolder(path.split('/').slice(0, -1).join('/'));
        treeRef.current?.focus();
      }
      refreshSymbols(project.id);
      notify(`${trashLabel}成功，可在系统废纸篓/回收站中恢复`);
    } finally {
      deletionLock.current = false;
      setTreeBusy(false);
    }
  }
  function treeKeys(event) {
    if (event.target.closest('input,textarea,[contenteditable="true"]')) return;
    const focused = event.target.closest('[data-tree-path]');
    const path = focused?.dataset.treePath || selectedTreePath;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
      const buttons = [...event.currentTarget.querySelectorAll('[data-tree-path]')];
      const index = buttons.indexOf(focused);
      const next =
        buttons[
          Math.max(0, Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
        ];
      event.preventDefault();
      next?.focus();
      return;
    }
    let action;
    if (mod && key === 'c') action = () => clipFile(false, path);
    if (mod && key === 'x') action = () => clipFile(true, path);
    if (mod && key === 'v') action = pasteFile;
    if (event.key === 'Delete' || event.key === 'Backspace') action = () => deleteEntry(path);
    if (event.key === 'F2' && path) action = () => openRename(path);
    if (event.key === 'Escape') action = () => setFileMenu(null);
    if (action) {
      event.preventDefault();
      event.stopPropagation();
      safe(action)();
    }
  }
  function chooseAddFiles(folder = false) {
    addParent.current = selectedFolder;
    setFileMenu(null);
    (folder ? addFolderInput : addFileInput).current.click();
  }
  async function addExistingFiles(files, folder) {
    if (!files.length) return;
    if (
      files.length > 1000 ||
      files.some((file) => file.size > 24 * 1024 * 1024) ||
      files.reduce((n, file) => n + file.size, 0) > 64 * 1024 * 1024
    )
      throw new Error('最多 1000 个文件，单文件 24 MB，单次总量 64 MB');
    setTreeBusy(true);
    try {
      const entries = [];
      for (const file of files) {
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
          reader.onerror = () => reject(new Error('无法读取 ' + file.name));
          reader.readAsDataURL(file);
        });
        entries.push({ path: folder ? file.webkitRelativePath : file.name, data });
      }
      const result = await request('addFiles', {
        id: project.id,
        parent: addParent.current,
        files: entries,
      });
      setCollapsed(
        (prior) =>
          new Set(
            [...prior].filter(
              (path) => !result.applied.some((file) => file.startsWith(path + '/')),
            ),
          ),
      );
      await refresh();
      notify(
        `已添加 ${result.applied.length} 个文件${result.excluded.length ? '，排除 ' + result.excluded.length + ' 个缓存或敏感文件' : ''}`,
      );
    } finally {
      setTreeBusy(false);
    }
  }
  function startCreate(kind) {
    if (creationLock.current) return;
    setFileMenu(null);
    setSidebarCollapsed(false);
    setSidebarTab('files');
    setFilter('');
    setCollapsed(
      (prior) =>
        new Set(
          [...prior].filter(
            (folder) => folder !== selectedFolder && !selectedFolder.startsWith(folder + '/'),
          ),
        ),
    );
    setCreating({ kind, parent: selectedFolder, name: '', pending: false, error: '' });
  }
  function cancelCreate() {
    if (creationLock.current) return;
    setCreating(null);
    treeRef.current?.focus();
  }
  async function finishCreate(event) {
    event.preventDefault();
    if (imeRef.current.composing || Date.now() - imeRef.current.endedAt < 100) return;
    if (!creating?.name.trim() || creationLock.current) return;
    if (/[\\/]/.test(creating.name.trim()) || ['.', '..'].includes(creating.name.trim())) {
      setCreating({ ...creating, error: '请输入名称，不包含路径分隔符' });
      return;
    }
    creationLock.current = true;
    const path = [creating.parent, creating.name.trim()].filter(Boolean).join('/');
    setCreating((value) => ({ ...value, pending: true, error: '' }));
    try {
      await request(creating.kind === 'folder' ? 'createFolder' : 'createFile', {
        id: project.id,
        path,
        text: '',
      });
      await refresh();
      setCollapsed(
        (prior) => new Set([...prior].filter((folder) => !path.startsWith(folder + '/'))),
      );
      setCreating(null);
      setSelectedTreePath(path);
      if (creating.kind === 'folder') setSelectedFolder(path);
      else {
        const file = await request('file', { id: project.id, path });
        if (!file.binary || ['pdf', 'image'].includes(file.kind)) await openFile(path);
        else notify(`已创建 ${path}`);
      }
    } catch (error) {
      setCreating((value) => value && { ...value, pending: false, error: error.message });
    } finally {
      creationLock.current = false;
    }
  }
  async function updateSettings(change) {
    const result = await request('settings', { id: project.id, ...change });
    setProject(result.project);
    setCapabilities(result.capabilities);
    if (change.name !== undefined) setRecent((await request('recent')).recent);
  }
  async function searchProject(value) {
    setQuery(value);
    if (value.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    const result = await request('search', { id: project.id, query: value });
    if (latestQuery.current === value) setSearchResults(result.matches);
  }
  const latestQuery = useRef(query);
  latestQuery.current = query;

  useEffect(() => {
    fileTabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({
      block: 'nearest', inline: 'nearest',
    });
  }, [active]);

  async function applyFileFromProposal(proposal, file) {
    const rebuild = autoCompile || (mode === 'pdf' && build?.ok === false);
    await saveAll();
    setApplyingProposals(true);
    try {
      const result = await request('applyProposal', {
        id: project.id,
        proposalId: proposal.id,
        selections: [{ path: file.path, hunks: file.hunks.map((hunk) => hunk.index) }],
      });
      lastProposalsSigRef.current = '';
      setProposals((prior) =>
        result.remaining
          ? prior.map((item) => (item.id === proposal.id ? result.remaining : item))
          : prior.filter((item) => item.id !== proposal.id),
      );
      setSelectedHunks({});
      if (result.backupId && result.applied?.length) {
        setLastApplied({
          backupId: result.backupId,
          paths: result.applied,
          count: result.applied.length,
          at: Date.now(),
        });
      }
      await reloadDocuments(result.applied);
      await refresh();
      notify(`已应用 ${file.path} · 已创建恢复点`);
    } finally {
      setApplyingProposals(false);
    }
    if (rebuild && project.mainFile) {
      await compile({ automatic: true });
    }
  }
  const pendingSummary = useMemo(() => {
    const byPath = new Map();
    const ordered = [...pendingProposals].sort((a, b) => a.createdAt - b.createdAt);
    for (const proposal of ordered) {
      for (const file of proposal.files) {
        byPath.set(file.path, { proposal, file });
      }
    }
    const items = [...byPath.values()];
    const additions = items.reduce((sum, item) => sum + (item.file.additions || 0), 0);
    const deletions = items.reduce((sum, item) => sum + (item.file.deletions || 0), 0);
    return { items, additions, deletions };
  }, [pendingProposals]);

  function renderAI() {
    return (
      <div className="il-assistant">
        <div className="il-chat-header">
          <select
            aria-label="会话历史"
            value={conversationId}
            disabled={chatRunning}
            onChange={(event) => safe(() => switchChat(event.target.value))()}
          >
            {!chatHistory.some((item) => item.id === conversationId) && (
              <option value={conversationId}>新对话</option>
            )}
            {chatHistory.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
          <button
            className="il-icon"
            title={capabilities.assistant === 'chatgpt' ? '新建论文对话' : '新建 DSH 对话'}
            aria-label="新建对话"
            onClick={() => newChat()}
            disabled={!!busy || chatRunning || !capabilities.agent}
          >
            <Icon name="plus" />
          </button>
          {capabilities.assistant !== 'chatgpt' && (
            <button
              className="il-icon"
              title="在 DSH 中打开此对话"
              aria-label="在 DSH 中打开此对话"
              disabled={!!busy || !capabilities.agent}
              onClick={() => openConversation()}
            >
              <Icon name="arrow" size={16} />
            </button>
          )}
        </div>
        {!capabilities.agent && (
          <p className="il-model-error" role="status">
            聊天未连接，请检查客户端服务。
          </p>
        )}
        <div
          ref={chatScrollRef}
          className="il-chat-scroll"
          aria-label={capabilities.assistant === 'chatgpt' ? 'ChatGPT 对话' : 'DSH Agent 对话'}
          onScroll={(event) => {
            const el = event.currentTarget;
            chatPinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
          }}
        >
          {!chatMessages.length && !chatRunning && (
            <div className="il-chat-empty">今天写点什么？</div>
          )}
          {chatMessages.map((message) => (
            <article
              className={`il-chat-message ${message.role}${message.error ? ' error' : ''}`}
              key={message.id}
            >
              {Array.isArray(message.images) && message.images.length > 0 && (
                <div className="il-chat-msg-images">
                  {message.images.map((img, idx) =>
                    img.dataUrl ? (
                      <img
                        key={idx}
                        className="il-chat-msg-img"
                        src={img.dataUrl}
                        alt={img.name || '附图'}
                      />
                    ) : (
                      <span key={idx} className="il-chat-msg-img-tag">
                        [图片: {img.name || 'image'}]
                      </span>
                    ),
                  )}
                </div>
              )}
              {message.role === 'assistant' ? (
                <ChatMarkdown
                  text={message.text}
                  projectFiles={treeFileSet}
                  onOpenFile={(filePath) => safe(() => openFile(filePath))()}
                />
              ) : (
                <div className="il-chat-text">{message.text}</div>
              )}
            </article>
          ))}
          {chatRunning && (
            <div className="il-thinking" role="status" aria-label="Agent 正在处理">
              <span className="il-thinking-dots">•••</span>
              {chatActivity && <span className="il-chat-activity">{chatActivity}</span>}
            </div>
          )}
          {chatError && (
            <div className="il-notice error" role="alert">
              {chatError}
            </div>
          )}
          <div ref={chatEnd} />
        </div>
        {pendingSummary.items.length > 0 ? (
          <section className="il-pending-tray" aria-label="待应用修改">
            <div className="il-pending-tray-head">
              <span>
                待应用 · {pendingSummary.items.length} 个文件 (
                <span className="il-stat-add">+{pendingSummary.additions}</span>{' '}
                <span className="il-stat-del">−{pendingSummary.deletions}</span>)
              </span>
              <div className="il-actions">
                <button
                  type="button"
                  className="il-btn primary"
                  disabled={applyingProposals || !!busy}
                  onClick={safe(() => applyAllPending())}
                >
                  全部应用
                </button>
                <button
                  type="button"
                  className="il-btn"
                  onClick={() => {
                    setReviewTargetId('');
                    setModal('review');
                  }}
                >
                  审阅
                </button>
                <button
                  type="button"
                  className="il-btn text"
                  disabled={applyingProposals}
                  onClick={safe(() => discardAllPending())}
                >
                  拒绝
                </button>
              </div>
            </div>
            <div className="il-pending-files">
              {pendingSummary.items.map(({ proposal, file }) => (
                <div className="il-pending-file" key={`${proposal.id}:${file.path}`}>
                  <button
                    type="button"
                    className="il-pending-file-name"
                    title={file.path}
                    onClick={safe(() => openFile(file.path))}
                  >
                    {file.path}
                  </button>
                  <span className="il-pending-stats">
                    <span className="il-stat-add">+{file.additions}</span>{' '}
                    <span className="il-stat-del">−{file.deletions}</span>
                  </span>
                  <button
                    type="button"
                    className="il-btn text"
                    disabled={applyingProposals || !!busy}
                    onClick={safe(() => applyFileFromProposal(proposal, file))}
                  >
                    应用
                  </button>
                  <button
                    type="button"
                    className="il-btn text"
                    onClick={() => {
                      setReviewTargetId(proposal.id);
                      setModal('review');
                    }}
                  >
                    审阅
                  </button>
                  <button
                    type="button"
                    className="il-icon"
                    title="拒绝此修改"
                    aria-label={`拒绝 ${file.path}`}
                    disabled={applyingProposals}
                    onClick={safe(async () => {
                      await request('discardProposal', { proposalId: proposal.id, id: project.id });
                      lastProposalsSigRef.current = '';
                      setProposals((prior) => prior.filter((item) => item.id !== proposal.id));
                    })}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : (
          lastApplied && (
            <div className="il-undo-bar" role="status">
              <span>已应用 {lastApplied.count} 个文件</span>
              <div className="il-actions">
                <button
                  type="button"
                  className="il-btn text"
                  disabled={applyingProposals || !!busy}
                  onClick={safe(undoLastApply)}
                >
                  撤销
                </button>
                <button
                  type="button"
                  className="il-icon"
                  aria-label="关闭撤销提示"
                  onClick={() => setLastApplied(null)}
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
            </div>
          )
        )}
        {chatStaleTools && !chatRunning && (
          <div className="il-chat-stale-banner">
            <span>旧对话沿用旧工具集</span>
            <button type="button" className="il-btn" onClick={() => newChat()}>
              新建完整对话
            </button>
          </div>
        )}
        <form
          className="il-sidebar-composer"
          onSubmit={(event) => {
            event.preventDefault();
            sendChat();
          }}
        >
          {chatImages.length > 0 && (
            <div className="il-chat-attachments">
              {chatImages.map((img) => (
                <div key={img.id} className="il-chat-thumb" title={img.name}>
                  <img src={img.dataUrl} alt={img.name} />
                  <button
                    type="button"
                    className="il-chat-thumb-rm"
                    aria-label={`移除 ${img.name}`}
                    onClick={() => setChatImages((prior) => prior.filter((item) => item.id !== img.id))}
                  >
                    <Icon name="close" size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <textarea
            aria-label={capabilities.assistant === 'chatgpt' ? '询问 ChatGPT' : '询问 DSH Agent'}
            value={chatInput}
            disabled={!capabilities.agent}
            placeholder={
              capabilities.assistant === 'chatgpt'
                ? '询问或修改论文（可粘贴截图）…'
                : '询问或修改论文…'
            }
            {...imeProps}
            onChange={(event) => setChatInput(event.target.value)}
            onPaste={(event) => {
              if (capabilities.assistant !== 'chatgpt') return;
              const items = [...(event.clipboardData?.items || [])];
              const files = items
                .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
                .map((item) => item.getAsFile())
                .filter(Boolean);
              if (files.length) {
                event.preventDefault();
                safe(() => attachChatImages(files))();
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !isImeEvent(event, imeRef)) {
                event.preventDefault();
                sendChat();
              }
            }}
          />
          <div className="il-sidebar-composer-footer">
            <div className="il-chat-model-pickers">
              {capabilities.assistant === 'chatgpt' && (
                <button
                  type="button"
                  className="il-icon"
                  title="附带图片或截图"
                  aria-label="附带图片"
                  disabled={chatRunning || !capabilities.agent || chatImages.length >= 4}
                  onClick={() => chatImageInput.current?.click()}
                >
                  <Icon name="image" size={15} />
                </button>
              )}
              <select
                aria-label="聊天模型"
                value={chatModel}
                disabled={chatRunning || !chatModels.length}
                onChange={(event) => {
                  setChatModel(event.target.value);
                  setChatEffort('');
                }}
              >
                {!chatModels.length && (
                  <option value="">{chatError ? '连接未就绪' : '使用默认模型'}</option>
                )}
                {chatModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name}
                  </option>
                ))}
              </select>
              {(capabilities.assistant === 'dsh' || chatEfforts.length > 0) && (
                <select
                  aria-label="思考强度"
                  value={chatEffort}
                  disabled={chatRunning || chatReasoningLoading || !chatEfforts.length}
                  onChange={(event) => setChatEffort(event.target.value)}
                >
                  <option value="">
                    {chatReasoningLoading ? '加载思考强度…' : !chatEfforts.length ? '不支持调节' :
                      `默认${chatReasoning?.defaultEffort ? ` · ${chatEfforts.find((e) => e.id === chatReasoning.defaultEffort)?.name || chatReasoning.defaultEffort}` : ''}`}
                  </option>
                  {chatEfforts.map((effort) => (
                    <option key={effort.id} value={effort.id}>
                      {effort.name || effort.id}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <label
              className="il-auto-apply"
              title="开启后自动应用 Agent 建议的修改（自动备份，可一键撤销）"
            >
              <input
                type="checkbox"
                aria-label="自动应用 Agent 修改"
                checked={autoApply}
                onChange={(event) => setAutoApply(event.target.checked)}
              />
              <span>自动应用</span>
            </label>
            {chatRunning ? (
              <button type="button" className="il-btn" onClick={cancelChat}>
                停止
              </button>
            ) : (
              <button
                type="submit"
                className="il-btn primary"
                disabled={(!chatInput.trim() && chatImages.length === 0) || !capabilities.agent}
              >
                发送
              </button>
            )}
          </div>
        </form>
      </div>
    );
  }
  function renderProposalChanges(proposals) {
    return (
      <div className="il-review">
        {!proposals.length
          ? null
          : proposals.map((proposal) => (
              <section key={proposal.id} className="il-proposal">
                {proposal.rejected?.map((item, index) => (
                  <div className="il-notice error" key={index}>
                    {item.path} · {item.reason}
                  </div>
                ))}
                <div className="il-proposal-actions">
                  {proposal.files.length > 0 && (
                    <>
                      <Button
                        primary
                        icon="check"
                        onClick={safe(() => applyProposal(proposal, false))}
                        disabled={applyingProposals || !!busy}
                      >
                        {mode === 'pdf' && build?.ok === false ? '应用所选并编译' : '应用所选片段'}
                      </Button>
                      <Button
                        onClick={safe(() => applyProposal(proposal, true))}
                        disabled={applyingProposals || !!busy}
                      >
                        {mode === 'pdf' && build?.ok === false ? '全部应用并编译' : '全部应用'}
                      </Button>
                    </>
                  )}
                  <Button
                    disabled={applyingProposals}
                    onClick={safe(async () => {
                      await request('discardProposal', { proposalId: proposal.id, id: project.id });
                      lastProposalsSigRef.current = '';
                      setProposals((prior) => {
                        const next = prior.filter((item) => item.id !== proposal.id);
                        if (modal === 'review' && !next.some((item) => item.files?.length)) {
                          setModal('');
                          setReviewTargetId('');
                        }
                        return next;
                      });
                    })}
                  >
                    拒绝
                  </Button>
                </div>
                {proposal.files.map((file) => (
                  <div className="il-diff-file" key={file.path}>
                    <div className="il-diff-file-head">
                      {file.path}
                      <span>
                        <span className="il-stat-add">+{file.additions}</span>{' '}
                        <span className="il-stat-del">−{file.deletions}</span>
                      </span>
                    </div>
                    {file.hunks.map((hunk) => {
                      const key = `${proposal.id}:${file.path}`;
                      const selected = selectedHunks[key] ?? file.hunks.map((item) => item.index);
                      return (
                        <div className="il-hunk" key={hunk.index}>
                          <header>
                            <input
                              type="checkbox"
                              aria-label={`选择 ${file.path} 第 ${hunk.index + 1} 个修改片段`}
                              checked={selected.includes(hunk.index)}
                              onChange={(event) =>
                                setSelectedHunks((prior) => ({
                                  ...prior,
                                  [key]: event.target.checked
                                    ? [...selected, hunk.index]
                                    : selected.filter((index) => index !== hunk.index),
                                }))
                              }
                            />
                            @@ −{hunk.oldStart},{hunk.oldCount} +{hunk.newStart},{hunk.newCount} @@
                          </header>
                          {hunk.lines.map((line, index) => (
                            <div
                              className={`il-diff-line ${line.type === 'insert' ? 'add' : line.type === 'delete' ? 'del' : ''}`}
                              key={index}
                            >
                              {line.type === 'insert' ? '+' : line.type === 'delete' ? '−' : ' '}
                              {line.text || ' '}
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </section>
            ))}
      </div>
    );
  }
  function renderBuildLog() {
    return (
      <div className="il-build-log">
        <div className="il-build-diagnostics">
          {[...(build?.errors || []), ...(build?.warnings || [])].map((item, index) => (
            <button
              className="il-diagnostic"
              key={index}
              onClick={safe(() => openFile(item.path || item.file || project.mainFile, item.line))}
            >
              <small>
                {item.path || item.file || project.mainFile}
                {item.line ? ` · ${item.line}` : ''}
              </small>
              {item.message}
            </button>
          ))}
        </div>
        <pre>{build?.log || '暂无日志'}</pre>
      </div>
    );
  }
  function renderCreation() {
    return (
      <form
        key="__creating"
        className="il-create-inline"
        style={{ paddingLeft: 8 + (creating.parent ? creating.parent.split('/').length : 0) * 12 }}
        onSubmit={finishCreate}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          cancelCreate();
        }}
      >
        <div className="il-form-row">
          <Icon name={creating.kind === 'folder' ? 'folder' : 'file'} size={18} />
          <input
            autoFocus
            className="il-create-name"
            aria-label={creating.kind === 'folder' ? '新文件夹名称' : '新文件名称'}
            placeholder={creating.kind === 'folder' ? '新文件夹' : '新文件名'}
            {...imeProps}
            style={{
              width: `${Math.max(14, Math.min(34, [...creating.name].reduce((n, char) => n + (char.charCodeAt(0) > 255 ? 2 : 1), 0) + 2))}ch`,
            }}
            value={creating.name}
            disabled={creating.pending}
            onChange={(event) => setCreating({ ...creating, name: event.target.value, error: '' })}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && isImeEvent(event, imeRef)) event.preventDefault();
            }}
          />
          <div className="il-create-actions">
            <button
              type="submit"
              className="il-icon"
              title="创建（Enter）"
              aria-label={creating.kind === 'folder' ? '创建文件夹' : '创建文件'}
              disabled={creating.pending || !creating.name.trim()}
            >
              <Icon name="check" size={15} />
            </button>
            <button
              type="button"
              className="il-icon"
              title="取消（Esc）"
              aria-label={creating.kind === 'folder' ? '取消新建文件夹' : '取消新建文件'}
              disabled={creating.pending}
              onClick={cancelCreate}
            >
              <Icon name="close" size={15} />
            </button>
          </div>
        </div>
        {!creating.error &&
          creating.kind === 'file' &&
          creating.name.trim() &&
          !creating.name.includes('.') && (
            <small className="il-create-hint">无后缀文件 · Enter 创建，Esc 取消</small>
          )}
        {creating.error && (
          <small role="alert" className="il-create-error">
            {creating.error}
          </small>
        )}
      </form>
    );
  }
  function renderPreview() {
    const failed = build?.ok === false;
    return (
      <div className={`il-preview-content${failed ? ' has-errors' : ''}`}>
        {failed ? (
          <>
            <div className="il-panel-toolbar">
              <strong>编译失败{build.errors?.length ? ` · ${build.errors.length}` : ''}</strong>
              <div className="il-actions">
                <Button
                  icon="spark"
                  disabled={!!busy || !capabilities.agent}
                  onClick={safe(() =>
                    propose({
                      instruction:
                        '根据当前编译日志定位错误，提出最小 LaTeX 修复。保留论文正文含义与引用。',
                    }),
                  )}
                >
                  让 AI 修复
                </Button>
                <Button icon="play" disabled={!!busy} onClick={safe(compile)}>
                  重新编译
                </Button>
              </div>
            </div>
            {renderBuildLog()}
          </>
        ) : build?.pdfUrl ? (
          <>
            <Pdf
              url={build.pdfUrl}
              Icon={Icon}
              onReverse={safe(reverseSync)}
              targetPage={targetPage}
            />
            {logsOpen && <section className="il-preview-log">{renderBuildLog()}</section>}
          </>
        ) : (
          <div className="il-empty-state">
            <Button primary icon="play" disabled={!!busy} onClick={safe(compile)}>
              编译
            </Button>
          </div>
        )}
      </div>
    );
  }
  function renderEditorPreferences() {
    return (
      <>
        <div className="il-form-row">
          <div>
            <label className="il-label">源码字号（px） · ⌘/Ctrl + + / −</label>
            <input
              className="il-field"
              type="number"
              aria-label="源码字号"
              min="10"
              max="24"
              value={fontSize}
              onChange={(event) =>
                setFontSize(Math.max(10, Math.min(24, Number(event.target.value))))
              }
            />
          </div>
          <div>
            <label className="il-label">自动换行 · Alt + Z</label>
            <select
              className="il-field"
              aria-label="自动换行"
              value={wrap ? 'on' : 'off'}
              onChange={(event) => setWrap(event.target.value === 'on')}
            >
              <option value="on">开启</option>
              <option value="off">关闭</option>
            </select>
          </div>
        </div>
        <label className="il-label">行间距</label>
        <select
          className="il-field"
          aria-label="源码行间距"
          value={lineHeight}
          onChange={(event) => setLineHeight(event.target.value)}
        >
          <option value="compact">紧凑</option>
          <option value="normal">正常</option>
          <option value="wide">宽松</option>
        </select>
      </>
    );
  }
  function renderModal() {
    if (!modal) return null;
    const titles = {
      open: '打开本地项目',
      newProject: '新建论文',
      renameFile: renameIsFolder ? '重命名文件夹' : '重命名文件',
      renameProject: '修改项目名称',
      confirmDelete: '确认删除文件夹',
      review: '审阅 Agent 修改',
      collaboration: 'Overleaf 协作',
      publish: '与 Overleaf 协作',
      import: importReport?.recovery ? '审阅版本恢复' : '审阅导入的修改',
      settings: '工作台设置',
      quick: '快速打开文件',
      search: '搜索整个项目',
      conflict: '处理外部修改',
      help: '写作快捷键',
      math: '公式',
    };
    let body, footer;
    if (modal === 'math') {
      body = (
        <MathPanel
          text={doc?.text || ''}
          path={active}
          selection={selection}
          editorRef={editorRef}
          disabled={!!busy || !doc}
          notify={notify}
        />
      );
    } else if (modal === 'confirmDelete') {
      body = (
        <p style={{ margin: 0, lineHeight: 1.7 }}>
          确定将非空文件夹 <strong>{confirmDeletePath}</strong> 及其中的所有文件移到
          {trashLabel === '移到废纸篓' ? '系统废纸篓' : '系统回收站'}吗？
        </p>
      );
      footer = (
        <>
          <Button
            onClick={() => {
              setConfirmDeletePath('');
              setModal('');
            }}
          >
            取消
          </Button>
          <Button
            primary
            autoFocus
            disabled={treeBusy || !!busy}
            onClick={safe(() => deleteEntry(confirmDeletePath, { confirmed: true }))}
          >
            确认{trashLabel}
          </Button>
        </>
      );
    } else if (modal === 'review') {
      const reviewProposals = reviewTargetId
        ? pendingProposals.filter((p) => p.id === reviewTargetId)
        : pendingProposals;
      body = reviewProposals.length ? (
        renderProposalChanges(reviewProposals)
      ) : (
        <p className="il-panel-empty">没有待审阅的修改</p>
      );
      footer = (
        <>
          <Button
            disabled={applyingProposals || !reviewProposals.length}
            onClick={safe(() => discardAllPending(reviewTargetId ? [reviewTargetId] : undefined))}
          >
            {reviewTargetId ? '拒绝此建议' : '全部拒绝'}
          </Button>
          <Button
            primary
            icon="check"
            disabled={applyingProposals || !!busy || !reviewProposals.length}
            onClick={safe(() => applyAllPending({ proposalIds: reviewTargetId ? [reviewTargetId] : undefined }))}
          >
            {reviewTargetId ? '应用此建议' : '全部应用'}
          </Button>
        </>
      );
    } else if (modal === 'open' || modal === 'newProject') {
      body = (
        <>
          <label className="il-label">{modal === 'newProject' ? '工作文件夹' : '项目文件夹'}</label>
          <div className="il-form-row">
            <input
              autoFocus
              className="il-field"
              placeholder="输入或粘贴本地文件夹路径，或点右侧选择…"
              {...imeProps}
              value={folder}
              onChange={(event) => setFolder(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !isImeEvent(event, imeRef) &&
                  folder.trim() &&
                  modal === 'open'
                ) {
                  event.preventDefault();
                  safe(() => openProject(folder))();
                }
              }}
            />
            <Button icon="folder" disabled={pickingFolder} onClick={safe(pickFolder)}>
              {pickingFolder ? '选择中…' : '选择文件夹'}
            </Button>
          </div>
          {pickingFolder && <small className="il-muted">正在打开系统文件夹选择器…</small>}
          {modal === 'newProject' && (
            <>
              <label className="il-label">项目名称</label>
              <input
                className="il-field"
                placeholder="my-paper"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
              />
              <label className="il-label" style={{ marginTop: 15 }}>
                起始模板
              </label>
              <select
                className="il-field"
                value={template}
                onChange={(event) => setTemplate(event.target.value)}
              >
                <option value="article">英文论文 · Article</option>
                <option value="chinese">中文论文 · CTeX / XeLaTeX</option>
                <option value="blank">空白文档</option>
              </select>
            </>
          )}
          {recent.length > 0 && modal === 'open' && (
            <>
              <label className="il-label" style={{ marginTop: 10 }}>
                最近打开
              </label>
              <div className="il-recent">
                {recent.map((item) => (
                  <div
                    className={`il-recent-row${item.id === project?.id ? ' current' : ''}`}
                    key={item.id}
                  >
                    <button
                      type="button"
                      className="il-recent-item"
                      onClick={safe(() => openProject(item.id, true))}
                    >
                      <Icon name="folder" />
                      <span>
                        {item.name}
                        {item.id === project?.id ? ' · 当前' : ''}
                        <small>{item.path}</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="il-icon"
                      title="从最近列表移除"
                      aria-label={`移除 ${item.name}`}
                      onClick={safe((event) => forgetRecent(item.id, event))}
                    >
                      <Icon name="close" size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      );
      footer = (
        <>
          {modal === 'open' && (
            <Button
              icon="plus"
              onClick={() => {
                setFolder('');
                setNewName('my-paper');
                setModal('newProject');
              }}
            >
              新建论文…
            </Button>
          )}
          <Button
            primary
            icon="arrow"
            disabled={!!busy || !folder.trim() || (modal === 'newProject' && !newName.trim())}
            onClick={safe(() =>
              modal === 'newProject' ? createProject() : openProject(folder.trim()),
            )}
          >
            {modal === 'newProject' ? '创建项目' : '打开项目'}
          </Button>
        </>
      );
    } else if (modal === 'collaboration') {
      body = (
        <div className="il-collaboration-actions">
          <Button icon="upload" onClick={safe(previewPublish)} disabled={!!busy}>
            上传到 Overleaf
          </Button>
          <Button
            icon="folder"
            onClick={() => {
              setImportReport(null);
              setModal('import');
            }}
          >
            从 Overleaf 导入 ZIP
          </Button>
        </div>
      );
    } else if (modal === 'renameProject') {
      const submit = async () => {
        if (!newName.trim() || busy) return;
        await updateSettings({ name: newName.trim() });
        setModal('');
      };
      body = (
        <>
          <label className="il-label">项目名称</label>
          <input
            autoFocus
            className="il-field"
            {...imeProps}
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) =>
              event.key === 'Enter' && !isImeEvent(event, imeRef) && safe(submit)()
            }
          />
        </>
      );
      footer = (
        <Button primary disabled={!!busy || !newName.trim()} onClick={safe(submit)}>
          保存名称
        </Button>
      );
    } else if (modal === 'renameFile') {
      body = (
        <>
          <label className="il-label" htmlFor="il-rename-path">
            {renameIsFolder ? '文件夹名称' : '文件名称'}
          </label>
          <input
            id="il-rename-path"
            autoFocus
            className="il-field"
            {...imeProps}
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) =>
              event.key === 'Enter' && !isImeEvent(event, imeRef) && safe(renameCurrentFile)()
            }
          />
        </>
      );
      footer = (
        <Button
          primary
          onClick={safe(renameCurrentFile)}
          disabled={!!busy || treeBusy || !newName.trim()}
        >
          保存名称
        </Button>
      );
    } else if (modal === 'publish') {
      body = publish && (
        <>
          <div className="il-notice">
            下面是这次发布的固定快照。确认后通过官方导入表单打开 Overleaf，或下载 ZIP 手动上传。
          </div>
          <div className="il-actions" style={{ marginTop: 14 }}>
            <span className="il-pill">{publish.files.length} 个文件</span>
            <span className="il-pill">{(publish.totalBytes / 1024).toFixed(1)} KB</span>
            <span className="il-pill">已排除 {publish.excludedCount} 项</span>
          </div>
          <div className="il-publish-name">
            <span>
              项目名称 <strong>{publish.projectName}</strong>
            </span>
            <Button
              onClick={safe(async () => {
                await navigator.clipboard.writeText(publish.projectName);
                notify('已复制项目名称');
              })}
            >
              复制名称
            </Button>
          </div>
          <p className="il-name-help">
            快捷导入后请在 Overleaf 确认项目名；上传同名 ZIP 可沿用名称。
          </p>
          <div className="il-file-list">
            {publish.files.map((file) => (
              <div key={file.path}>
                <Icon name="file" size={13} />
                {file.path}
                <small>{Math.ceil(file.size / 1024)} KB</small>
              </div>
            ))}
          </div>
          <details style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 16 }}>
            <summary>查看排除规则与文件</summary>
            <p>版本控制、构建产物、缓存、环境变量、密钥和插件状态会排除。</p>
            {publish.excluded.map((item) => (
              <div key={item.path}>
                {item.path} · {item.reason}
              </div>
            ))}
          </details>
          <label className="il-check">
            <input
              type="checkbox"
              checked={published}
              onChange={(event) => setPublished(event.target.checked)}
            />
            我已确认 Overleaf 成功创建了本次发布的项目，保存该快照作为下次导入的比较基准。
          </label>
        </>
      );
      footer = (
        <>
          <Button
            onClick={() =>
              window.open('https://www.overleaf.com/project', '_blank', 'noopener,noreferrer')
            }
          >
            打开上传页
          </Button>
          <Button icon="download" onClick={safe(() => downloadZip())}>
            下载 ZIP
          </Button>
          {publish.handoff?.expiresAt > Date.now() ? (
            <a
              className="il-btn"
              href={publish.handoff.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              重新打开导入页
            </a>
          ) : (
            <Button icon="upload" disabled={!!busy} onClick={safe(() => downloadZip(true))}>
              确认并打开 Overleaf
            </Button>
          )}
          <Button
            primary
            disabled={!published || !!busy}
            onClick={safe(async () => {
              await request('markPublished', {
                id: project.id,
                exportId: publish.exportId,
                confirmed: true,
              });
              setModal('');
              notify('已保存本次 ZIP 的基准快照');
            })}
          >
            保存基准
          </Button>
        </>
      );
    } else if (modal === 'import') {
      body = (
        <>
          <div className="il-notice">
            {importReport?.recovery
              ? `与保存的版本比较 · ${importReport.versionLabel || '恢复点'}`
              : importReport?.hasBaseline
                ? `与发布基准三方比较 · ${new Date(importReport.baselineAt).toLocaleString('zh-CN')}`
                : '没有发布基准时，同名且内容不同的文件需要逐项确认。'}
            <br />
            应用前创建项目备份，比较后文件发生变化时会要求重新扫描。
          </div>
          {!importReport && (
            <Button onClick={() => fileInput.current.click()}>选择 Overleaf source ZIP</Button>
          )}
          {importReport && (
            <>
              {importReport.nameChange && !importReport.recovery && (
                <label className="il-check">
                  <input
                    type="checkbox"
                    checked={adoptImportName}
                    onChange={(event) => setAdoptImportName(event.target.checked)}
                  />
                  <span>
                    同步项目名称 <strong>{importReport.nameChange.current}</strong> →{' '}
                    <strong>{importReport.nameChange.incoming}</strong>（从 ZIP 文件名识别）
                  </span>
                </label>
              )}
              {importReport.extraZipSuffix && (
                <div className="il-notice">
                  ZIP 名称比本地项目名多出 {importReport.extraZipSuffix}
                  ，可能来自旧版本的命名后缀。沿用本地名称时，请保持“同步项目名称”未勾选。
                </div>
              )}
              <div className="il-actions" style={{ margin: '14px 0' }}>
                {Object.entries(importReport.summary)
                  .filter(([, count]) => count)
                  .map(([status, count]) => (
                    <span key={status} className="il-pill">
                      {importReport.recovery
                        ? statusLabels[status].replace('远端', '版本')
                        : statusLabels[status]}{' '}
                      {count}
                    </span>
                  ))}
              </div>
              {!importReport.changes.length && (
                <div className="il-notice">
                  {importReport.recovery ? '文件与此版本一致。' : '文件一致，没有待导入的变更。'}
                </div>
              )}
              {importReport.changes.map((change) => (
                <section className="il-import-change" key={change.path}>
                  <header>
                    <strong>
                      {change.path}
                      <small
                        style={{
                          display: 'block',
                          color: change.conflict ? 'var(--error)' : 'var(--muted)',
                          fontWeight: 400,
                          marginTop: 3,
                        }}
                      >
                        {importReport.recovery
                          ? statusLabels[change.status].replace('远端', '版本')
                          : statusLabels[change.status]}
                      </small>
                    </strong>
                    <select
                      value={importChoices[change.path]}
                      onChange={(event) => {
                        const action = event.target.value;
                        setImportChoices((prior) => ({ ...prior, [change.path]: action }));
                        if (action === 'manual' && manualMerge[change.path] === undefined)
                          setManualMerge((prior) => ({
                            ...prior,
                            [change.path]: change.localText || '',
                          }));
                      }}
                    >
                      <option value="keep-local">保留本地</option>
                      <option value="take-remote">
                        {change.status === 'deleted'
                          ? '确认删除'
                          : importReport.recovery
                            ? '使用保存的版本'
                            : '使用 ZIP 版本'}
                      </option>
                      {change.status === 'merged' && <option value="merge">合并双方修改</option>}
                      {!change.binary && <option value="manual">手动解决冲突</option>}
                    </select>
                  </header>
                  {change.diff && (
                    <details>
                      <summary>
                        查看差异 · +{change.additions} −{change.deletions}
                      </summary>
                      <Diff text={change.diff} />
                    </details>
                  )}
                  {change.conflict && !change.binary && (
                    <details>
                      <summary>
                        {importReport.recovery ? '本地与保存版本全文' : '基准、本地与远端全文'}
                      </summary>
                      {[
                        ['基准', change.baseText],
                        ['本地', change.localText],
                        [importReport.recovery ? '保存的版本' : 'ZIP 版本', change.remoteText],
                      ].map(([title, text]) => (
                        <div key={title}>
                          <strong>{title}</strong>
                          <pre>{text ?? '此版本中不存在该文件'}</pre>
                        </div>
                      ))}
                    </details>
                  )}
                  {importChoices[change.path] === 'manual' && (
                    <div style={{ padding: 12 }}>
                      <label className="il-label">合并后的完整文件内容</label>
                      <textarea
                        className="il-field code"
                        value={manualMerge[change.path] || ''}
                        onChange={(event) =>
                          setManualMerge((prior) => ({
                            ...prior,
                            [change.path]: event.target.value,
                          }))
                        }
                      />
                    </div>
                  )}
                </section>
              ))}
            </>
          )}
        </>
      );
      footer = (
        <>
          {!importReport?.recovery && (
            <Button onClick={() => fileInput.current.click()}>重新选择 ZIP</Button>
          )}
          <Button
            primary
            disabled={
              !!busy ||
              (!(adoptImportName && importReport?.nameChange) &&
                !importReport?.changes.some(
                  (change) => importChoices[change.path] !== 'keep-local',
                ))
            }
            onClick={safe(applyImport)}
          >
            {importReport?.recovery ? '确认恢复所选文件' : '确认应用所选修改'}
          </Button>
        </>
      );
    } else if (modal === 'settings') {
      body = (
        <>
          <fieldset className="il-theme-settings">
            <legend>主题</legend>
            <div className="il-theme-grid">
              {themes.map((option) => (
                <label key={option.id} className="il-theme-option" style={themeVariables(option)}>
                  <input
                    type="radio"
                    name="inleaf-theme"
                    value={option.id}
                    checked={themeId === option.id}
                    onChange={() => setThemeId(option.id)}
                  />
                  <span className="il-theme-preview" aria-hidden="true">
                    <span className="il-theme-preview-sidebar">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span className="il-theme-preview-code">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span className="il-theme-preview-page" />
                  </span>
                  <span className="il-theme-name">
                    {option.name}
                    <Icon name="check" size={14} />
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="il-label">当前项目文件夹</label>
          <div className="il-form-row">
            <input className="il-field" value={project?.path || ''} readOnly />
            <Button onClick={safe(openFolder)}>切换项目</Button>
          </div>
          {project && (
            <div className="il-form-row">
              <div>
                <label className="il-label">编译主文件</label>
                <select
                  className="il-field"
                  value={project.mainFile || ''}
                  onChange={(event) =>
                    safe(() => updateSettings({ mainFile: event.target.value }))()
                  }
                >
                  {tree
                    .filter((file) => /\.(tex|ltx)$/i.test(file.path))
                    .map((file) => (
                      <option key={file.path}>{file.path}</option>
                    ))}
                </select>
              </div>
              <div>
                <label className="il-label">LaTeX 引擎</label>
                <select
                  className="il-field"
                  value={project.engine || 'auto'}
                  onChange={(event) => safe(() => updateSettings({ engine: event.target.value }))()}
                >
                  <option value="auto">自动检测</option>
                  {capabilities.engines?.map((engine) => (
                    <option key={engine}>{engine}</option>
                  ))}
                </select>
              </div>
            </div>
          )}
          {renderEditorPreferences()}
          {project && capabilities.assistant === 'chatgpt' && (
            <details className="il-workspace-choice">
              <summary>聊天设置</summary>
              <label className="il-label">聊天工作目录</label>
              <div className="il-form-row">
                <input
                  className="il-field"
                  aria-label="聊天工作目录"
                  readOnly
                  value={chatWorkspace || project.path}
                />
                <Button disabled={chatRunning} onClick={safe(chooseChatWorkspace)}>
                  选择文件夹
                </Button>
              </div>
              <Button
                disabled={chatRunning}
                onClick={safe(async () => {
                  await request('chatWorkspace', {
                    id: project.id,
                    path: chatWorkspace || project.path,
                    open: true,
                  });
                  notify('已在 Codex 中打开工作目录');
                })}
              >
                在 Codex 中打开
              </Button>
              {chatFolder && <small title={chatFolder}>记录位置：{chatFolder}</small>}
            </details>
          )}
        </>
      );
      footer = (
        <Button primary onClick={() => setModal('')}>
          完成
        </Button>
      );
    } else if (modal === 'quick' || modal === 'search') {
      body = (
        <>
          <div className="il-search" style={{ margin: '0 0 15px', padding: 10 }}>
            <Icon name="search" />
            <input
              autoFocus
              placeholder={modal === 'quick' ? '输入文件名…' : '搜索源码内容，至少两个字符…'}
              value={query}
              onChange={(event) =>
                modal === 'quick'
                  ? setQuery(event.target.value)
                  : safe(() => searchProject(event.target.value))()
              }
            />
          </div>
          <div className="il-command">
            {modal === 'quick'
              ? tree
                  .filter((file) => file.path.toLowerCase().includes(query.toLowerCase()))
                  .map((file) => (
                    <button key={file.path} onClick={safe(() => openFile(file.path))}>
                      <Icon name="file" size={14} />
                      {file.path}
                    </button>
                  ))
              : searchResults.map((item, index) => (
                  <button key={index} onClick={safe(() => openFile(item.path, item.line))}>
                    <div>
                      <strong>
                        {item.path} · {item.line}
                      </strong>
                      <br />
                      <small>{item.text}</small>
                    </div>
                  </button>
                ))}
          </div>
        </>
      );
    } else if (modal === 'conflict') {
      body = (
        <>
          <div className="il-notice error">
            磁盘文件被其他程序修改。下方保留当前草稿，请合并后确认保存。
          </div>
          <Diff text={doc?.conflict?.diff} />
          <label className="il-label" style={{ marginTop: 16 }}>
            合并后的完整文件内容
          </label>
          <textarea
            className="il-field code"
            value={doc?.text || ''}
            onChange={(event) => updateDoc(active, { text: event.target.value, dirty: true })}
          />
        </>
      );
      footer = (
        <>
          <Button
            onClick={() => {
              updateDoc(active, {
                text: doc.conflict.text,
                mtimeMs: doc.conflict.mtimeMs,
                dirty: false,
                conflict: null,
              });
              setModal('');
            }}
          >
            采用磁盘版本
          </Button>
          <Button
            primary
            onClick={() => {
              updateDoc(active, { mtimeMs: doc.conflict.mtimeMs, conflict: null, dirty: true });
              setModal('');
            }}
          >
            确认合并草稿
          </Button>
        </>
      );
    } else {
      body = (
        <div className="il-help-grid">
          {[
            ['⌘ / Ctrl + S', '编译项目'],
            ['⌘ / Ctrl + Enter', '编译项目'],
            ['⌘ / Ctrl + P', '快速打开文件'],
            ['⌘ / Ctrl + F', '文件内搜索与替换'],
            ['⌘ / Ctrl + Shift + F', '搜索整个项目'],
            ['⌘ / Ctrl + Z', '撤销编辑'],
            ['⌘ / Ctrl + Shift + L', '跳转到行'],
            ['⌘ / Ctrl + /', '切换注释'],
            ['⌘ / Ctrl + D', '删除当前行'],
            ['⌘ / Ctrl + B / I', '加粗 / 斜体'],
            ['Alt + Z', '自动换行'],
            ['⌘ / Ctrl + Shift + M', '公式源码与渲染'],
            ['⌘ / Ctrl + + / −', '增大 / 减小源码字号'],
            ['⌘ / Ctrl + ,', '设置'],
            ['Tab', '补全或缩进'],
            ['⌘ / Ctrl + 点击 PDF', 'SyncTeX 定位源码'],
          ].map(([key, text]) => (
            <div key={key}>
              <strong>{key}</strong>
              {text}
            </div>
          ))}
        </div>
      );
    }
    return (
      <div
        className="il-overlay"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) setModal('');
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) setModal('');
        }}
      >
        <section className="il-modal" role="dialog" aria-modal="true" aria-label={titles[modal]}>
          <header className="il-modal-head">
            <h2>{titles[modal]}</h2>
            <button
              className="il-icon"
              aria-label="关闭对话框"
              disabled={!!busy}
              onClick={() => setModal('')}
            >
              <Icon name="close" />
            </button>
          </header>
          <div className="il-modal-body">{body}</div>
          {footer && <footer className="il-modal-foot">{footer}</footer>}
        </section>
      </div>
    );
  }
  return (
    <div className={`il sidebar-${sidebarTab}`} data-theme={theme.id} style={themeVariables(theme)}>
      {fileMenu && (
        <>
          <div
            className="il-file-menu-mask"
            onPointerDown={() => setFileMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setFileMenu(null);
            }}
          />
          <div
            className="il-file-menu"
            role="menu"
            aria-label="文件操作"
            style={{ left: fileMenu.x, top: fileMenu.y }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setFileMenu(null);
            }}
          >
            <button role="menuitem" onClick={() => startCreate('file')}>
              新建文件
            </button>
            <button role="menuitem" onClick={() => startCreate('folder')}>
              新建文件夹
            </button>
            <button role="menuitem" onClick={() => chooseAddFiles(false)}>
              添加文件…
            </button>
            <button role="menuitem" onClick={() => chooseAddFiles(true)}>
              添加文件夹…
            </button>
            <hr />
            <button
              role="menuitem"
              disabled={!fileMenu.path}
              onClick={() => clipFile(false, fileMenu.path)}
            >
              复制 <kbd>⌘/Ctrl C</kbd>
            </button>
            <button
              role="menuitem"
              disabled={!fileMenu.path}
              onClick={() => clipFile(true, fileMenu.path)}
            >
              剪切 <kbd>⌘/Ctrl X</kbd>
            </button>
            <button
              role="menuitem"
              disabled={!fileClipboard || fileClipboard.id !== project?.id}
              onClick={safe(pasteFile)}
            >
              粘贴 <kbd>⌘/Ctrl V</kbd>
            </button>
            {/\.(tex|ltx)$/i.test(fileMenu.path || '') && fileMenu.path !== project?.mainFile && (
              <>
                <hr />
                <button
                  role="menuitem"
                  onClick={safe(async () => {
                    const target = fileMenu.path;
                    setFileMenu(null);
                    await updateSettings({ mainFile: target });
                    notify(`已将 ${target} 设为编译主文件`);
                  })}
                >
                  设为编译主文件
                </button>
              </>
            )}
            <hr />
            <button
              role="menuitem"
              disabled={!fileMenu.path}
              onClick={() => {
                openRename(fileMenu.path);
                setFileMenu(null);
              }}
            >
              重命名 <kbd>F2</kbd>
            </button>
            <button
              role="menuitem"
              disabled={!fileMenu.path}
              onClick={safe(() => deleteEntry(fileMenu.path))}
            >
              {trashLabel} <kbd>Delete</kbd>
            </button>
          </div>
        </>
      )}
      {tabMenu && (
        <>
          <div
            className="il-file-menu-mask"
            onPointerDown={() => setTabMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setTabMenu(null);
            }}
          />
          <div
            className="il-file-menu"
            role="menu"
            aria-label="标签页操作"
            style={{ left: tabMenu.x, top: tabMenu.y }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setTabMenu(null);
            }}
          >
            <button
              role="menuitem"
              onClick={safe(async (event) => {
                const target = tabMenu.path;
                setTabMenu(null);
                await closeFile(event, target);
              })}
            >
              关闭
            </button>
            <button
              role="menuitem"
              disabled={Object.keys(documents).length <= 1}
              onClick={safe(async () => {
                const keep = tabMenu.path;
                setTabMenu(null);
                await saveAll();
                const keepDoc = latest.current.documents[keep];
                if (keepDoc) {
                  storeDocuments({ [keep]: keepDoc });
                  setActive(keep);
                }
              })}
            >
              关闭其他
            </button>
            <hr />
            <button
              role="menuitem"
              onClick={() => {
                const target = tabMenu.path;
                setTabMenu(null);
                openRename(target);
              }}
            >
              重命名 <kbd>F2</kbd>
            </button>
            {/\.(tex|ltx)$/i.test(tabMenu.path) && tabMenu.path !== project?.mainFile && (
              <button
                role="menuitem"
                onClick={safe(async () => {
                  const target = tabMenu.path;
                  setTabMenu(null);
                  await updateSettings({ mainFile: target });
                  notify(`已将 ${target} 设为编译主文件`);
                })}
              >
                设为编译主文件
              </button>
            )}
          </div>
        </>
      )}
      {(busy || treeBusy || applyingProposals) && <div className="il-progress" />}
      <header className="il-header">
        {project && (
          <button
            className="il-icon il-sidebar-toggle"
            title={sidebarCollapsed ? '展开左侧栏' : '收起左侧栏'}
            aria-label={sidebarCollapsed ? '展开左侧栏' : '收起左侧栏'}
            aria-expanded={!sidebarCollapsed}
            aria-controls="inleaf-project-sidebar"
            onClick={() => {
              setSidebarCollapsed((value) => !value);
              setFileMenu(null);
              setTabMenu(null);
            }}
          >
            <Icon name="panel" size={18} />
          </button>
        )}
        <div className="il-actions">
          <button
            className="il-icon"
            title="打开或切换项目"
            aria-label="打开项目"
            onClick={openProjectModal}
            disabled={!!busy}
          >
            <Icon name="folder" size={17} />
          </button>
          <button className="il-icon" title="设置" onClick={() => setModal('settings')}>
            <Icon name="settings" />
          </button>
          {project && (
            <>
              <Button
                icon="upload"
                title="Overleaf 协作"
                aria-label="Overleaf 协作"
                onClick={() => setModal('collaboration')}
                disabled={!!busy}
              >
                <span className="il-wide-only">Overleaf 协作</span>
              </Button>
            </>
          )}
        </div>
        <div className="il-brand" aria-label="inleaf" title="inleaf">
          <Brand size={29} />
        </div>
      </header>
      {project ? (
        <div className="il-workspace">
          <aside
            id="inleaf-project-sidebar"
            className="il-explorer"
            hidden={sidebarCollapsed}
            style={{ width: sidebarWidth }}
          >
            <div className="il-sidebar-tabs" role="tablist" aria-label="项目侧栏">
              <button
                role="tab"
                aria-selected={sidebarTab === 'files'}
                onClick={() => setSidebarTab('files')}
              >
                文件
              </button>
              <button
                role="tab"
                aria-selected={sidebarTab === 'chats'}
                onClick={() => setSidebarTab('chats')}
              >
                对话
              </button>
            </div>
            {sidebarTab === 'files' ? (
              <>
                <div className="il-explorer-title">
                  <span>项目文件</span>
                  <div className="il-actions">
                    <button
                      className="il-icon"
                      title={`新建文件 · ${selectedFolder || '项目根目录'}`}
                      aria-label="新建文件"
                      disabled={!!busy || treeBusy}
                      onClick={() => {
                        startCreate('file');
                      }}
                    >
                      <Icon name="plus" size={14} />
                    </button>
                    <button
                      className="il-icon"
                      title={`新建文件夹 · ${selectedFolder || '项目根目录'}`}
                      aria-label="新建文件夹"
                      disabled={!!busy || treeBusy}
                      onClick={() => {
                        startCreate('folder');
                      }}
                    >
                      <Icon name="folder" size={14} />
                    </button>
                    <button
                      className="il-icon"
                      title="添加已有文件"
                      aria-label="添加已有文件"
                      disabled={!!busy || treeBusy}
                      onClick={() => chooseAddFiles(false)}
                    >
                      <Icon name="upload" size={16} />
                    </button>
                    <button
                      className="il-icon"
                      title="刷新项目"
                      onClick={safe(refresh)}
                      disabled={!!busy || treeBusy}
                    >
                      <Icon name="refresh" size={12} />
                    </button>
                  </div>
                </div>
                <div className="il-search">
                  <Icon name="search" size={12} />
                  <input
                    placeholder="查找文件…"
                    aria-label="查找项目文件"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape' && filter) {
                        event.preventDefault();
                        setFilter('');
                      }
                    }}
                  />
                  {filter ? (
                    <button
                      type="button"
                      className="il-icon il-search-clear"
                      aria-label="清除文件过滤"
                      onClick={() => setFilter('')}
                    >
                      <Icon name="close" size={11} />
                    </button>
                  ) : (
                    <kbd>⌘P</kbd>
                  )}
                </div>
                <div
                  className="il-tree"
                  ref={treeRef}
                  tabIndex={0}
                  onKeyDown={treeKeys}
                  onContextMenu={(event) => treeMenu(event)}
                  onClick={(event) => {
                    if (event.target === event.currentTarget) {
                      setSelectedTreePath('');
                      setSelectedFolder('');
                    }
                  }}
                >
                  {(() => {
                    const visible = rows.filter(
                      (row) =>
                        filter ||
                        !row.path
                          .split('/')
                          .slice(0, -1)
                          .some((_, index, parts) =>
                            collapsed.has(parts.slice(0, index + 1).join('/')),
                          ),
                    );
                    if (creating)
                      visible.splice(
                        creating.parent
                          ? visible.findIndex((row) => row.path === creating.parent) + 1
                          : 0,
                        0,
                        { creating: true, path: '__creating' },
                      );
                    return visible;
                  })().map((row) =>
                    row.creating ? (
                      renderCreation()
                    ) : (
                      <button
                        key={row.path}
                        data-tree-path={row.path}
                        onFocus={() => selectTree(row.path, row.folder)}
                        title={row.path}
                        onContextMenu={(event) => {
                          treeMenu(event, row.path, row.folder);
                        }}
                        disabled={!!busy || treeBusy}
                        className={`il-tree-row${row.path === selectedTreePath ? ' active' : ''}${fileClipboard?.cut && fileClipboard.path === row.path ? ' cut' : ''}`}
                        aria-current={row.path === selectedTreePath ? 'true' : undefined}
                        style={{ paddingLeft: 8 + (row.path.split('/').length - 1) * 12 }}
                        onClick={safe(() => {
                          setSelectedTreePath(row.path);
                          if (row.folder) {
                            setSelectedFolder(row.path);
                            setCollapsed((prior) => {
                              const next = new Set(prior);
                              if (next.has(row.path)) next.delete(row.path);
                              else next.add(row.path);
                              return next;
                            });
                          } else {
                            setSelectedFolder(row.path.split('/').slice(0, -1).join('/'));
                            return openFile(row.path);
                          }
                        })}
                      >
                        {row.folder ? (
                          <Icon
                            name={collapsed.has(row.path) ? 'chevronRight' : 'chevronDown'}
                            size={11}
                          />
                        ) : (
                          <span className={`il-file-type ${/\.tex$/.test(row.path) ? 'tex' : ''}`}>
                            {row.path.split('.').at(-1).slice(0, 3)}
                          </span>
                        )}
                        <span className="name">{row.path.split('/').at(-1)}</span>
                        {row.path === project.mainFile && <span className="main">MAIN</span>}
                        {documents[row.path]?.dirty && <span className="il-dot" />}
                      </button>
                    ),
                  )}
                </div>
                <details className="il-outline" open={!!filter}>
                  <summary className="il-explorer-title">
                    <span>章节大纲</span>
                    <Icon name="book" size={12} />
                  </summary>
                  {symbols.headings.map((heading, index) => (
                    <button
                      key={index}
                      style={{ paddingLeft: 16 + (heading.level - 1) * 9 }}
                      title={heading.path}
                      onClick={safe(() => openFile(heading.path, heading.line))}
                    >
                      {heading.title}
                    </button>
                  ))}
                </details>
                <div className="il-explorer-bottom">
                  <span>
                    <span className="il-dot" /> {tree.length} 个文件
                  </span>
                </div>
              </>
            ) : (
              renderAI()
            )}
          </aside>
          <div
            className="il-sidebar-resizer"
            hidden={sidebarCollapsed}
            role="separator"
            aria-label="调整侧栏宽度"
            aria-orientation="vertical"
            aria-valuemin={220}
            aria-valuemax={640}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            onPointerDown={resizeSidebar}
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
              event.preventDefault();
              const next = Math.max(
                220,
                Math.min(640, sidebarWidth + (event.key === 'ArrowRight' ? 20 : -20)),
              );
              setSidebarWidth(next);
              try {
                localStorage.setItem('inleaf.sidebarWidth', String(next));
              } catch {}
            }}
          />
          <section className="il-writing">
            <div className={`il-panes mobile-${mobile}`} ref={paneRef}>
              <section className="il-source" style={{ width: `${ratio * 100}%` }}>
                <nav className="il-tabs" aria-label="编辑区工具栏">
                  <div className="il-file-tabs" ref={fileTabs} role="tablist" aria-label="已打开文件">
                    {Object.keys(documents).map((path) => (
                      <div
                        key={path}
                        title={path}
                        role="tab"
                        tabIndex={0}
                        aria-selected={active === path}
                        className={`il-tab${active === path ? ' active' : ''}`}
                        onClick={() => {
                          setActive(path);
                          setSelectedTreePath(path);
                          setSelectedFolder(path.split('/').slice(0, -1).join('/'));
                          setSelection(null);
                        }}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setFileMenu(null);
                          setTabMenu({
                            x: Math.max(8, Math.min(event.clientX, window.innerWidth - 210)),
                            y: Math.max(8, Math.min(event.clientY, window.innerHeight - 200)),
                            path,
                          });
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'F2') {
                            event.preventDefault();
                            openRename(path);
                          }
                          if (event.key === 'Enter') {
                            setActive(path);
                            setSelectedTreePath(path);
                            setSelectedFolder(path.split('/').slice(0, -1).join('/'));
                          }
                        }}
                      >
                        <span className={`il-file-type ${documents[path].binary ? '' : 'tex'}`}>
                          {path.split('.').at(-1)}
                        </span>
                        <span className="il-tab-name">{path.split('/').at(-1)}</span>
                        {documents[path].dirty && <span className="il-dot" />}
                        <button
                          className="il-icon"
                          aria-label={`关闭 ${path}`}
                          onClick={safe((event) => closeFile(event, path))}
                        >
                          <Icon name="close" size={11} />
                        </button>
                      </div>
                    ))}
                    <button
                      className="il-icon"
                      style={{ alignSelf: 'center', marginLeft: 7 }}
                      title="快速打开文件"
                      onClick={() => {
                        setQuery('');
                        setModal('quick');
                      }}
                    >
                      <Icon name="plus" size={13} />
                    </button>
                  </div>
                  <div className="il-editor-actions">
                    <span className="il-save-status" role="status" aria-label="文件保存状态">
                      {doc?.dirty ? '未保存' : '已保存'}
                    </span>

                    <button
                      className={`il-tools-toggle${mode === 'tools' ? ' active' : ''}`}
                      aria-expanded={mode === 'tools'}
                      onClick={() => {
                        setMode(mode === 'tools' ? 'pdf' : 'tools');
                        setMobile('preview');
                      }}
                    >
                      {mode === 'tools' ? 'Close' : 'Tools'}
                      <Icon name={mode === 'tools' ? 'close' : 'panel'} />
                    </button>
                  </div>
                </nav>
                {doc?.conflict && (
                  <div className="il-banner">
                    <span>磁盘文件已变化，草稿已保留</span>
                    <Button onClick={() => setModal('conflict')}>审阅</Button>
                  </div>
                )}
                {pendingSummary.items.length > 0 &&
                  (sidebarCollapsed || sidebarTab !== 'chats') && (
                    <div className="il-proposal-banner" role="status">
                      <span>
                        Agent 提出了 {pendingSummary.items.length} 个文件修改 (
                        <span className="il-stat-add">+{pendingSummary.additions}</span>{' '}
                        <span className="il-stat-del">−{pendingSummary.deletions}</span>)
                      </span>
                      <div className="il-actions">
                        <Button
                          primary
                          icon="check"
                          disabled={applyingProposals || !!busy}
                          onClick={safe(() => applyAllPending())}
                        >
                          全部应用
                        </Button>
                        <Button
                          onClick={() => {
                            setReviewTargetId('');
                            setModal('review');
                          }}
                        >
                          审阅 Diff
                        </Button>
                        <Button
                          disabled={applyingProposals}
                          onClick={safe(() => discardAllPending())}
                        >
                          全部拒绝
                        </Button>
                      </div>
                    </div>
                  )}
                {doc?.binary ? (
                  <div className="il-file-preview" aria-label={`文件预览 ${active}`}>
                    {doc.kind === 'pdf' ? (
                      <Pdf key={doc.url} url={doc.url} Icon={Icon} />
                    ) : (
                      <ImagePreview key={doc.url} url={doc.url} path={active} Icon={Icon} />
                    )}
                  </div>
                ) : doc ? (
                  <div className="il-editor-stage">
                    <Editor
                      path={active}
                      text={doc.text}
                      disabled={!!busy}
                      onChange={(text) => updateDoc(active, { text, dirty: true })}
                      onSelection={setSelection}
                      onCompile={safe(compile)}
                      symbols={symbols}
                      editorRef={editorRef}
                      theme={theme}
                      fontSize={fontSize}
                      wrap={wrap}
                      lineHeight={lineHeight}
                    />
                    {selectionKey &&
                      !selection.searching &&
                      !selection.dragging &&
                      dismissedSelectionKey !== selectionKey && (
                        <div
                          className="il-selection"
                          onMouseDown={(event) => event.preventDefault()}
                        >
                          <span className="il-selection-count">
                            已选 {selection.text.length} 字符
                          </span>
                          <div className="il-actions">
                            <button
                              type="button"
                              className="il-btn text"
                              disabled={chatRunning || !capabilities.agent}
                              onClick={() => ask('润色选中的文字，保留原意、LaTeX 命令与引用')}
                            >
                              AI 润色
                            </button>
                            <button
                              type="button"
                              className="il-btn text"
                              onClick={() => {
                                setToolTab('comments');
                                setMode('tools');
                                setMobile('preview');
                              }}
                            >
                              笔记
                            </button>
                            <button
                              type="button"
                              className="il-icon"
                              title="定位 PDF"
                              onClick={safe(syncPdf)}
                            >
                              <Icon name="arrow" size={13} />
                            </button>
                            <button
                              type="button"
                              className="il-icon"
                              title="隐藏操作条"
                              aria-label="隐藏操作条"
                              onClick={() => setDismissedSelectionKey(selectionKey)}
                            >
                              <Icon name="close" size={11} />
                            </button>
                          </div>
                        </div>
                      )}
                  </div>
                ) : (
                  <div className="il-empty-state">
                    <Button
                      onClick={() => {
                        startCreate('file');
                      }}
                    >
                      新建文件
                    </Button>
                  </div>
                )}
              </section>
              <div
                className="il-resizer"
                role="separator"
                aria-label="调整编辑器与预览宽度"
                aria-orientation="vertical"
                tabIndex={0}
                onPointerDown={startResize}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft') setRatio(Math.max(0.25, ratio - 0.05));
                  if (event.key === 'ArrowRight') setRatio(Math.min(0.75, ratio + 0.05));
                }}
              />
              <aside className="il-viewer">
                {mode === 'tools' ? (
                  <div className="il-tools-tabs" role="tablist" aria-label="Tools">
                    {[
                      ['info', '项目信息'],
                      ['versions', '版本'],
                      ['comments', '笔记'],
                      ['citations', '文献'],
                    ].map(([value, title]) => (
                      <button
                        key={value}
                        role="tab"
                        aria-selected={toolTab === value}
                        onClick={() => setToolTab(value)}
                      >
                        {title}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="il-preview-heading">
                    <div className="il-actions">
                      <details className="il-compile-menu" ref={compileMenuRef}>
                        <summary
                          className={`il-compile-status${build?.ok === false ? ' failed' : ''}`}
                        >
                          <Icon
                            name={
                              compiling
                                ? 'refresh'
                                : build?.ok
                                  ? 'check'
                                  : build?.ok === false
                                    ? 'terminal'
                                    : 'play'
                            }
                          />
                          {compiling
                            ? '编译中…'
                            : build?.ok
                              ? '已编译'
                              : build?.ok === false
                                ? '编译失败'
                                : '编译'}
                          <Icon name="chevronDown" size={14} />
                        </summary>
                        <div className="il-compile-options">
                          <label>
                            <input
                              type="checkbox"
                              checked={autoCompile}
                              onChange={(event) => changeAutoCompile(event.target.checked)}
                            />
                            实时编译
                          </label>
                        </div>
                      </details>
                      <button
                        className="il-icon"
                        title="编译（⌘S / ⌘↵）"
                        aria-label="立即编译"
                        disabled={!!busy || compiling}
                        onClick={safe(() => compile())}
                      >
                        <Icon name={compiling ? 'refresh' : 'play'} size={14} />
                      </button>
                    </div>
                    <button
                      className="il-icon"
                      title="编译日志"
                      onClick={() => setLogsOpen((value) => !value)}
                    >
                      <Icon name="terminal" />
                    </button>
                  </div>
                )}
                {mode === 'pdf' && renderPreview()}
                <div
                  className="il-persistent-panel"
                  hidden={mode !== 'tools' || toolTab === 'citations'}
                >
                  <ProjectTools
                    key={project.id}
                    tab={toolTab}
                    project={project}
                    tree={tree}
                    capabilities={capabilities}
                    activeModel={activeModelLabel}
                    request={request}
                    selection={selection}
                    active={active}
                    openFile={openFile}
                    settings={() => setModal('settings')}
                    saveAll={saveAll}
                    showImport={showImport}
                    notify={notify}
                    busy={busy}
                  />
                </div>
                <div
                  className="il-persistent-panel"
                  hidden={mode !== 'tools' || toolTab !== 'citations'}
                >
                  <Citations
                    key={project.id}
                    defaultModel={
                      capabilities.assistant === 'dsh'
                        ? chatModel || capabilities.model
                        : chatModel
                          ? JSON.stringify({ provider: 'codex', model: chatModel })
                          : ''
                    }
                    citations={symbols.citations}
                    selection={selection}
                    active={active}
                    text={doc?.text || ''}
                    projectId={project.id}
                    request={request}
                    editorRef={editorRef}
                    notify={notify}
                  />
                </div>
              </aside>
            </div>
          </section>
        </div>
      ) : (
        <main className="il-welcome">
          <div className="il-actions">
            <Button primary icon="folder" onClick={safe(openFolder)}>
              打开项目
            </Button>
            <Button
              icon="plus"
              onClick={() => {
                setFolder('');
                setNewName('my-paper');
                setModal('newProject');
              }}
            >
              新建论文
            </Button>
          </div>
          {recent.length > 0 && (
            <>
              <div className="il-section-title">继续写作</div>
              <div className="il-recent">
                {recent.slice(0, 3).map((item) => (
                  <button key={item.id} onClick={safe(() => openProject(item.id, true))}>
                    <Icon name="file" size={18} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      {item.name}
                      <small>{item.path}</small>
                    </span>
                    <Icon name="arrow" size={14} />
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="il-shortcuts">
            <span>
              <kbd>⌘ S</kbd>编译
            </span>
            <span>
              <kbd>⌘ ↵</kbd>编译
            </span>
            <span>
              <kbd>⌘ P</kbd>打开文件
            </span>
          </div>
        </main>
      )}
      <footer className="il-footer">
        <span>
          <span className="il-dot" />
          {busy || (treeBusy ? '处理文件…' : applyingProposals ? '应用修改…' : '就绪')}
          {project && (
            <button
              className="il-status-file"
              title="修改项目名称"
              onClick={() => {
                setNewName(project.name);
                setModal('renameProject');
              }}
            >
              {project.name}
            </button>
          )}
        </span>
        <span>
          {project && (
            <>
              <button
                className="il-btn text il-mobile-preview"
                onClick={() => setMobile(mobile === 'source' ? 'preview' : 'source')}
              >
                {mobile === 'source' ? '查看预览' : '查看源码'}
              </button>
              {selection
                ? selection.text && selection.path === active
                  ? `Ln ${selection.startLine} · 已选 ${selection.text.length} 字符`
                  : `Ln ${selection.startLine}`
                : ''}
              {doc && !doc.binary ? `${wordCount} words · ${doc.text.length} 字符` : ''}
              <span className="il-wide-mobile">UTF-8 · {project.engine || 'auto'}</span>
            </>
          )}
          <button
            className="il-icon"
            title="快捷键"
            style={{ height: 20 }}
            onClick={() => setModal('help')}
          >
            <Icon name="more" size={13} />
          </button>
        </span>
      </footer>
      {toast && (
        <div role="status" className="il-toast">
          {toast}
        </div>
      )}
      {renderModal()}
      <input
        ref={addFileInput}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const files = [...event.target.files];
          event.target.value = '';
          safe(() => addExistingFiles(files, false))();
        }}
      />
      <input
        ref={addFolderInput}
        type="file"
        multiple
        webkitdirectory=""
        hidden
        onChange={(event) => {
          const files = [...event.target.files];
          event.target.value = '';
          safe(() => addExistingFiles(files, true))();
        }}
      />
      <input
        ref={fileInput}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          safe(() => scanZip(file))();
          event.target.value = '';
        }}
      />
      <input
        ref={chatImageInput}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        onChange={(event) => {
          const files = [...event.target.files];
          event.target.value = '';
          safe(() => attachChatImages(files))();
        }}
      />
    </div>
  );
}
