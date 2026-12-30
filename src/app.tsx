import type {
  ChatState,
  DirectoryEntry,
  SessionState,
  SessionSummary,
  TerminalState,
  URI
} from '@microsoft/agent-host-protocol';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  addTaskComment,
  approveFileDiff,
  cancelTurn,
  changeChatConfig,
  clearHostTerminal,
  connectToAhpHost,
  createHostSession,
  createHostTerminal,
  decideCommandApproval,
  disposeHostTerminal,
  extractSyncMeta,
  extractTerminalCwd,
  extractTerminalText,
  extractTurnText,
  fetchFileDiff,
  fetchRemoteOverview,
  formatVscVersionLabel,
  joinChildUri,
  listHostSessions,
  listWorkspaceEntries,
  parentDirectoryUri,
  readWorkspaceFile,
  reduceChat,
  reduceSession,
  reduceTerminal,
  rejectFileDiff,
  requestCommandApproval,
  requestNewVsCodeChat,
  sendTerminalInput,
  sendTurn,
  splitWsUrlToken,
  triggerTestAlert,
  updateAlertConfig,
  watchChannel,
  type AhpConnection,
  type ChatActivityMap,
  type ChatActivityStep,
  type CommandApprovalItem,
  type DiffFileEntry,
  type HostAgentInfo,
  type HostAlertConfig,
  type HostAlertItem,
  type TaskPlanItem
} from './client.js';
import { parseListItem, tokenizeInline } from './markdown.js';
import {
  getPerfProfile,
  parsePerfMode,
  PERF_MODE_KEY,
  resolveEffectivePerf,
  type PerfMode
} from './perf.js';
import {
  detectInitialLang,
  LANG_STORAGE_KEY,
  localizeHostText,
  localizeQueueError,
  t as tr,
  type Lang,
  type TranslationKey
} from './i18n.js';
import { requestAlertPermissions, showLocalAlert } from './notifications.js';
import {
  IconActivity,
  IconAgent,
  IconArrowUp,
  IconChat,
  IconChevronDown,
  IconChevronLeft,
  IconClose,
  IconFile,
  IconFolder,
  IconMenu,
  IconPlug,
  IconPlus,
  IconRefresh,
  IconStop,
  IconTerminal
} from './icons.js';
import {
  enqueuePrompt,
  loadQueue,
  makeId,
  markAllSendingUnknown,
  markPending,
  markUnknown,
  removeQueueItem,
  saveQueue,
  transitionToSending,
  type QueueItem
} from './queue.js';

type ConnStatus = 'disconnected' | 'connecting' | 'connected' | 'error';
type ActiveTab = 'chat' | 'files' | 'terminal' | 'activity' | 'agents';

const DEFAULT_WS_URL = 'ws://127.0.0.1:8765';
const LAST_URL_KEY = 'vsc-mobile-ahp.last-url.v1';
const SAVED_TOKEN_KEY = 'vsc-mobile-ahp.saved-token.v1';
const REMEMBER_KEY = 'vsc-mobile-ahp.remember-device.v1';
const LAST_MODEL_KEY = 'vsc-mobile-ahp.last-model.v3';
const LAST_SESSION_KEY = 'vsc-mobile-ahp.last-session.v1';
const ALERTS_ENABLED_KEY = 'vsc-mobile-ahp.alerts-enabled.v1';
const QUICK_TERM_COMMANDS = ['pwd', 'dir', 'git status', 'cd ..'];

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Ignore storage failures.
  }
}

function readLastUrl(): string {
  const raw = readStorage(LAST_URL_KEY);
  if (!raw) return DEFAULT_WS_URL;
  try {
    return splitWsUrlToken(raw).baseUrl;
  } catch {
    return DEFAULT_WS_URL;
  }
}

function readSavedModel(): { provider: string; modelId: string } {
  try {
    const raw = readStorage(LAST_MODEL_KEY);
    if (!raw) return { provider: '', modelId: '' };
    const parsed = JSON.parse(raw) as { provider?: unknown; modelId?: unknown };
    return {
      provider: typeof parsed.provider === 'string' ? parsed.provider : '',
      modelId: typeof parsed.modelId === 'string' ? parsed.modelId : ''
    };
  } catch {
    return { provider: '', modelId: '' };
  }
}

function renderInline(line: string, keyPrefix: string) {
  return tokenizeInline(line).map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (tok.kind === 'strong') return <strong key={key}>{tok.text}</strong>;
    if (tok.kind === 'code') return <code key={key}>{tok.text}</code>;
    if (tok.kind === 'em') return <em key={key}>{tok.text}</em>;
    if (tok.kind === 'link') {
      return (
        <a
          key={key}
          class="md-link"
          href={tok.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {tok.label}
        </a>
      );
    }
    return tok.text;
  });
}

function isTableRow(line: string): boolean {
  const t = line.trim();
  return t.startsWith('|') && t.endsWith('|') && t.length > 2;
}

function isTableDivider(line: string): boolean {
  const t = line.trim();
  return isTableRow(t) && /^\|[\s:-]+(?:\|[\s:-]+)*\|$/.test(t);
}

function splitTableCells(line: string): string[] {
  return line
    .trim()
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim());
}

function RichText({ text }: { text: string }) {
  const segments = text.split(/(```[\s\S]*?```)/g);
  return (
    <div class="agent-body">
      {segments.map((seg, sIdx) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const inner = seg.slice(3, -3).replace(/^[a-zA-Z0-9_-]*\r?\n/, '');
          return (
            <pre key={`code-${sIdx}`}>
              <code>{inner}</code>
            </pre>
          );
        }
        const lines = seg.split(/\r?\n/);
        const nodes = [];
        for (let lIdx = 0; lIdx < lines.length; lIdx += 1) {
          const line = lines[lIdx];
          const trimmed = line.trim();
          if (!trimmed) continue;
          if (/^([-*_])\1{2,}$/.test(trimmed)) {
            nodes.push(<hr key={`hr-${sIdx}-${lIdx}`} class="md-hr" />);
            continue;
          }
          if (isTableRow(trimmed) && lIdx + 1 < lines.length && isTableDivider(lines[lIdx + 1])) {
            const headers = splitTableCells(trimmed);
            const rows: string[][] = [];
            let rIdx = lIdx + 2;
            while (rIdx < lines.length && isTableRow(lines[rIdx])) {
              rows.push(splitTableCells(lines[rIdx]));
              rIdx += 1;
            }
            nodes.push(
              <div key={`tbl-${sIdx}-${lIdx}`} class="md-table-wrap">
                <table class="md-table">
                  <thead>
                    <tr>
                      {headers.map((h, hIdx) => (
                        <th key={hIdx}>{renderInline(h, `th-${sIdx}-${lIdx}-${hIdx}`)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, rowIdx) => (
                      <tr key={rowIdx}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx}>{renderInline(cell, `td-${sIdx}-${lIdx}-${rowIdx}-${cIdx}`)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
            lIdx = rIdx - 1;
            continue;
          }
          if (trimmed.startsWith('> ')) {
            nodes.push(
              <blockquote key={`q-${sIdx}-${lIdx}`}>
                {renderInline(trimmed.slice(2), `q-${sIdx}-${lIdx}`)}
              </blockquote>
            );
            continue;
          }
          const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
          if (headingMatch) {
            nodes.push(
              <h4 key={`h-${sIdx}-${lIdx}`} class="md-h">
                {renderInline(headingMatch[1], `h-${sIdx}-${lIdx}`)}
              </h4>
            );
            continue;
          }
          const listItem = parseListItem(trimmed);
          if (listItem) {
            nodes.push(
              <div key={`li-${sIdx}-${lIdx}`} class="md-li">
                {listItem.marker} {renderInline(listItem.content, `li-${sIdx}-${lIdx}`)}
              </div>
            );
            continue;
          }
          nodes.push(<p key={`p-${sIdx}-${lIdx}`}>{renderInline(line, `p-${sIdx}-${lIdx}`)}</p>);
        }
        return nodes;
      })}
    </div>
  );
}

function providerShortLabel(provider: string, agents: HostAgentInfo[], lang: Lang): string {
  if (provider === 'vscode-chat') return tr(lang, 'providerVscShort');
  if (provider === 'agente-vsc') return tr(lang, 'providerQueueShort');
  if (provider === 'freellmapi') return tr(lang, 'providerDirectShort');
  if (provider === 'local-echo') return tr(lang, 'providerEchoShort');
  const found = agents.find((a) => a.provider === provider);
  return found ? found.displayName : provider;
}

function providerSectionTag(provider: string, lang: Lang): string {
  if (provider === 'vscode-chat') return tr(lang, 'sectionSynced');
  if (provider === 'agente-vsc') return tr(lang, 'sectionQueue');
  if (provider === 'freellmapi' || provider === 'openai-compatible') return tr(lang, 'sectionDirect');
  return tr(lang, 'sectionDev');
}

function isDirectLlmProvider(provider: string): boolean {
  return provider === 'freellmapi' || provider === 'openai-compatible';
}

function providerBadge(provider: string, lang: Lang): string {
  if (provider === 'freellmapi' || provider === 'openai-compatible') return 'LLM';
  if (provider === 'agente-vsc') return tr(lang, 'badgeTagQueue');
  if (provider === 'vscode-chat') return 'VSC';
  return 'DEV';
}

export function App() {
  const initialRemember = readStorage(REMEMBER_KEY) !== 'false';
  const initialModel = readSavedModel();

  const [lang, setLang] = useState<Lang>(() => detectInitialLang());
  const tx = (key: TranslationKey, vars?: Record<string, string | number>) => tr(lang, key, vars);
  const langRef = useRef<Lang>(lang);
  langRef.current = lang;

  const [perfMode, setPerfMode] = useState<PerfMode>(() => parsePerfMode(readStorage(PERF_MODE_KEY)));
  const effectivePerf = useMemo(() => resolveEffectivePerf(perfMode), [perfMode]);
  const perfProfile = useMemo(() => getPerfProfile(effectivePerf), [effectivePerf]);

  const handleSetPerfMode = (next: PerfMode) => {
    setPerfMode(next);
    writeStorage(PERF_MODE_KEY, next);
  };

  useEffect(() => {
    try {
      document.documentElement.lang = lang;
    } catch {
      // Ignore DOM access errors.
    }
  }, [lang]);

  const handleSetLang = (next: Lang) => {
    setLang(next);
    langRef.current = next;
    writeStorage(LANG_STORAGE_KEY, next);
  };

  const renderLangToggle = () => (
    <div class="lang-toggle" role="group" aria-label={tx('langLabel')}>
      <button
        type="button"
        class={`lang-btn ${lang === 'es' ? 'active' : ''}`}
        aria-pressed={lang === 'es'}
        onClick={() => handleSetLang('es')}
      >
        {tx('langEs')}
      </button>
      <button
        type="button"
        class={`lang-btn ${lang === 'en' ? 'active' : ''}`}
        aria-pressed={lang === 'en'}
        onClick={() => handleSetLang('en')}
      >
        {tx('langEn')}
      </button>
    </div>
  );

  const [wsUrl, setWsUrl] = useState(readLastUrl);
  const [token, setToken] = useState(() => (initialRemember ? readStorage(SAVED_TOKEN_KEY) : ''));
  const [rememberDevice, setRememberDevice] = useState(initialRemember);
  const [status, setStatus] = useState<ConnStatus>('disconnected');
  const [connInfo, setConnInfo] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [agents, setAgents] = useState<HostAgentInfo[]>([]);
  const [selectedProvider, setSelectedProvider] = useState(initialModel.provider);
  const [selectedModelId, setSelectedModelId] = useState(initialModel.modelId);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selectedSessionUri, setSelectedSessionUri] = useState<URI>('');
  const [workspaceRootUri, setWorkspaceRootUri] = useState<URI>('');
  const [chatUri, setChatUri] = useState<URI>('');
  const [chatState, setChatState] = useState<ChatState | null>(null);
  const [draft, setDraft] = useState('');
  const [queue, setQueue] = useState<QueueItem[]>(() => loadQueue());

  const [activeTab, setActiveTab] = useState<ActiveTab>('chat');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [connSheetOpen, setConnSheetOpen] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);
  const [diffSheetOpen, setDiffSheetOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState('');

  const [currentDirUri, setCurrentDirUri] = useState<URI>('');
  const [entries, setEntries] = useState<DirectoryEntry[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [openFile, setOpenFile] = useState<{
    name: string;
    text: string;
    truncated: boolean;
  } | null>(null);

  const [filesMode, setFilesMode] = useState<'diffs' | 'browse'>('diffs');
  const [diffFiles, setDiffFiles] = useState<DiffFileEntry[]>([]);
  const [diffError, setDiffError] = useState('');
  const [openDiff, setOpenDiff] = useState<{
    path: string;
    diff: string;
    truncated: boolean;
    staged?: boolean;
    untracked?: boolean;
    additions?: number;
    deletions?: number;
  } | null>(null);
  const [confirmRejectDiff, setConfirmRejectDiff] = useState<string | null>(null);
  const [diffNotice, setDiffNotice] = useState('');
  const [approvals, setApprovals] = useState<CommandApprovalItem[]>([]);
  const [tasks, setTasks] = useState<TaskPlanItem[]>([]);
  const [alerts, setAlerts] = useState<HostAlertItem[]>([]);
  const [chatActivity, setChatActivity] = useState<ChatActivityMap>({});
  const [visibleTurns, setVisibleTurns] = useState(() => getPerfProfile(resolveEffectivePerf(parsePerfMode(readStorage(PERF_MODE_KEY)))).initialVisibleTurns);
  const [showJumpLatest, setShowJumpLatest] = useState(false);
  const [alertConfig, setAlertConfig] = useState<HostAlertConfig>({
    ntfyConfigured: false,
    ntfyHost: ''
  });
  const [alertsEnabled, setAlertsEnabled] = useState(() => readStorage(ALERTS_ENABLED_KEY) === 'true');
  const [ntfyInput, setNtfyInput] = useState('');
  const [approvalNote, setApprovalNote] = useState<Record<string, string>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [forwardComments, setForwardComments] = useState(true);
  const [proposeCmd, setProposeCmd] = useState('');
  const [proposeReason, setProposeReason] = useState('');
  const [rcBusy, setRcBusy] = useState(false);

  const [terminalUri, setTerminalUri] = useState<URI>('');
  const [terminalMode, setTerminalMode] = useState<'vscode' | 'local'>('vscode');
  const [terminalState, setTerminalState] = useState<TerminalState | null>(null);
  const [terminalInput, setTerminalInput] = useState('');
  const [terminalBusy, setTerminalBusy] = useState(false);
  const [termHistory, setTermHistory] = useState<string[]>([]);

  const connRef = useRef<AhpConnection | null>(null);
  const connectAttemptRef = useRef(0);
  const selectionSeqRef = useRef(0);
  const autoConnectDoneRef = useRef(false);
  const sessionWatchRef = useRef<{ stop(): Promise<void> } | null>(null);
  const chatWatchRef = useRef<{ stop(): Promise<void> } | null>(null);
  const terminalWatchRef = useRef<{ stop(): Promise<void> } | null>(null);
  const terminalAutoInitRef = useRef(false);
  const chatWatchPendingUriRef = useRef<URI | null>(null);
  const ackTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const selectedSessionUriRef = useRef<URI>(selectedSessionUri);
  selectedSessionUriRef.current = selectedSessionUri;
  const queueRef = useRef<QueueItem[]>(queue);
  queueRef.current = queue;
  const seenAlertIdsRef = useRef<Set<string>>(new Set());
  const alertsInitializedRef = useRef(false);
  const alertsEnabledRef = useRef(alertsEnabled);
  alertsEnabledRef.current = alertsEnabled;
  const activeCredsRef = useRef<{ url: string; token: string }>({ url: '', token: '' });
  const overviewInFlightRef = useRef(false);
  const chatPaneRef = useRef<HTMLElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const forceScrollRef = useRef(false);
  const termEndRef = useRef<HTMLPreElement | null>(null);

  const updateQueue = (updater: (prev: QueueItem[]) => QueueItem[]) => {
    setQueue((prev) => {
      const next = updater(prev);
      queueRef.current = next;
      try {
        saveQueue(next);
      } catch {
        // Ignore storage quota failure.
      }
      return next;
    });
  };

  const clearAckTimer = (id: string) => {
    const timer = ackTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      ackTimersRef.current.delete(id);
    }
  };

  const stopTerminalWatch = async () => {
    const termWatch = terminalWatchRef.current;
    terminalWatchRef.current = null;
    if (termWatch) await termWatch.stop().catch(() => undefined);
  };

  const stopWatches = async () => {
    chatWatchPendingUriRef.current = null;
    const chatWatch = chatWatchRef.current;
    chatWatchRef.current = null;
    if (chatWatch) await chatWatch.stop().catch(() => undefined);
    const sessionWatch = sessionWatchRef.current;
    sessionWatchRef.current = null;
    if (sessionWatch) await sessionWatch.stop().catch(() => undefined);
  };

  const disconnect = async (nextStatus: ConnStatus = 'disconnected', msg = '') => {
    connectAttemptRef.current += 1;
    selectionSeqRef.current += 1;

    if (queueRef.current.some((item) => item.status === 'ENVIANDO')) {
      for (const item of queueRef.current) {
        if (item.status === 'ENVIANDO') clearAckTimer(item.id);
      }
      updateQueue((prev) =>
        markAllSendingUnknown(prev, tr(langRef.current, 'connClosedBeforeAck'))
      );
    }

    await stopWatches();
    await stopTerminalWatch();
    terminalAutoInitRef.current = false;
    const conn = connRef.current;
    connRef.current = null;
    if (conn) await conn.close().catch(() => undefined);
    setAgents([]);
    setSessions([]);
    setSelectedSessionUri('');
    selectedSessionUriRef.current = '';
    setWorkspaceRootUri('');
    setCurrentDirUri('');
    setEntries([]);
    setOpenFile(null);
    setDiffFiles([]);
    setOpenDiff(null);
    setDiffError('');
    setApprovals([]);
    setTasks([]);
    setAlerts([]);
    setChatActivity({});
    setShowJumpLatest(false);
    seenAlertIdsRef.current.clear();
    alertsInitializedRef.current = false;
    activeCredsRef.current = { url: '', token: '' };
    setTerminalUri('');
    setTerminalState(null);
    setTerminalBusy(false);
    setChatState(null);
    setChatUri('');
    setStatus(nextStatus);
    setConnInfo('');
    if (msg) setErrorMsg(msg);
  };

  useEffect(() => {
    return () => {
      for (const timer of ackTimersRef.current.values()) clearTimeout(timer);
      ackTimersRef.current.clear();
      void disconnect('disconnected');
    };
  }, []);

  useEffect(() => {
    setVisibleTurns(perfProfile.initialVisibleTurns);
  }, [perfProfile.initialVisibleTurns, selectedSessionUri]);

  const scrollChatToBottom = (instant: boolean) => {
    const el = chatPaneRef.current;
    if (el) {
      if (instant) {
        el.scrollTop = el.scrollHeight;
      } else {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }
      isNearBottomRef.current = true;
      setShowJumpLatest(false);
    }
  };

  useEffect(() => {
    if (activeTab !== 'chat') return;
    if (forceScrollRef.current || isNearBottomRef.current) {
      forceScrollRef.current = false;
      scrollChatToBottom(effectivePerf === 'lite');
    } else if (chatState && (chatState.turns.length > 0 || chatState.activeTurn)) {
      setShowJumpLatest(true);
    }
  }, [chatState?.turns.length, chatState?.activeTurn?.responseParts.length, activeTab, effectivePerf]);

  const openChatWatch = async (conn: AhpConnection, uri: URI, seq: number) => {
    if (chatWatchPendingUriRef.current === uri || selectionSeqRef.current !== seq) return;
    chatWatchPendingUriRef.current = uri;

    if (chatWatchRef.current) {
      await chatWatchRef.current.stop().catch(() => undefined);
      chatWatchRef.current = null;
    }
    if (selectionSeqRef.current !== seq || connRef.current !== conn) {
      if (chatWatchPendingUriRef.current === uri) chatWatchPendingUriRef.current = null;
      return;
    }

    setChatUri(uri);
    setChatState(null);
    try {
      const watch = await watchChannel<ChatState>(conn.client, uri, reduceChat, (nextState) => {
        if (selectionSeqRef.current === seq && connRef.current === conn) {
          setChatState(nextState);
        }
      });
      if (selectionSeqRef.current !== seq || connRef.current !== conn) {
        await watch.stop().catch(() => undefined);
        return;
      }
      chatWatchRef.current = watch;
    } catch (err) {
      if (chatWatchPendingUriRef.current === uri) chatWatchPendingUriRef.current = null;
      throw err;
    }
  };

  const selectSession = async (uri: URI): Promise<URI | null> => {
    const conn = connRef.current;
    if (!conn) return null;
    const seq = ++selectionSeqRef.current;
    setErrorMsg('');
    setSelectedSessionUri(uri);
    selectedSessionUriRef.current = uri;
    writeStorage(LAST_SESSION_KEY, uri);
    forceScrollRef.current = true;
    isNearBottomRef.current = true;
    setShowJumpLatest(false);
    setDrawerOpen(false);
    await stopWatches();
    if (selectionSeqRef.current !== seq || connRef.current !== conn) return null;

    setChatUri('');
    setChatState(null);

    try {
      let resolvedChat: URI | null = null;
      const watch = await watchChannel<SessionState>(
        conn.client,
        uri,
        reduceSession,
        (nextState) => {
          if (selectionSeqRef.current !== seq || connRef.current !== conn) return;
          const root = nextState.workingDirectories?.[0];
          if (root) {
            setWorkspaceRootUri((prev) => prev || root);
          }
          if (nextState.provider) {
            setSelectedProvider(nextState.provider);
            const ag = conn.agents.find((a) => a.provider === nextState.provider);
            if (ag && ag.models.length > 0) {
              setSelectedModelId((prev) =>
                ag.models.some((m) => m.id === prev) ? prev : ag.models[0].id
              );
            }
          }
          const targetChat = nextState.defaultChat || nextState.chats?.[0]?.resource;
          if (targetChat) {
            resolvedChat = targetChat;
            if (chatWatchPendingUriRef.current !== targetChat) {
              void openChatWatch(conn, targetChat, seq).catch((err) => {
                if (selectionSeqRef.current === seq) {
                  setErrorMsg(err instanceof Error ? err.message : String(err));
                }
              });
            }
          }
        }
      );
      if (selectionSeqRef.current !== seq || connRef.current !== conn) {
        await watch.stop().catch(() => undefined);
        return null;
      }
      sessionWatchRef.current = watch;
      return resolvedChat;
    } catch (err) {
      if (selectionSeqRef.current === seq) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
      return null;
    }
  };

  const refreshSessions = async (conn: AhpConnection) => {
    const list = await listHostSessions(conn.client);
    setSessions(list);
    return list;
  };

  const handleConnect = async (overrideUrl?: string, overrideToken?: string) => {
    setErrorMsg('');
    await disconnect('connecting');
    const attempt = ++connectAttemptRef.current;

    const rawUrl = overrideUrl ?? wsUrl;
    const rawToken = overrideToken ?? token;
    let cleanBaseUrl = rawUrl.trim();
    let effectiveToken = rawToken.trim();

    try {
      const split = splitWsUrlToken(rawUrl);
      cleanBaseUrl = split.baseUrl;
      if (split.extractedToken) {
        effectiveToken = effectiveToken || split.extractedToken;
        setWsUrl(cleanBaseUrl);
        setToken(effectiveToken);
      }
      writeStorage(LAST_URL_KEY, cleanBaseUrl);
      writeStorage(REMEMBER_KEY, rememberDevice ? 'true' : 'false');
    } catch (err) {
      setStatus('error');
      setErrorMsg(err instanceof Error ? err.message : tr(langRef.current, 'connInvalidUrl'));
      return;
    }

    try {
      const conn = await connectToAhpHost(cleanBaseUrl, effectiveToken);
      if (connectAttemptRef.current !== attempt) {
        await conn.close().catch(() => undefined);
        return;
      }

      if (rememberDevice && effectiveToken) {
        writeStorage(SAVED_TOKEN_KEY, effectiveToken);
      } else {
        writeStorage(SAVED_TOKEN_KEY, '');
      }

      connRef.current = conn;
      activeCredsRef.current = { url: cleanBaseUrl, token: effectiveToken };
      setAgents(conn.agents);

      const saved = readSavedModel();
      const matchedAgent =
        conn.agents.find((a) => a.provider === saved.provider) ?? conn.agents[0];
      if (matchedAgent) {
        setSelectedProvider(matchedAgent.provider);
        const matchedModel =
          matchedAgent.models.find((m) => m.id === saved.modelId) ?? matchedAgent.models[0];
        if (matchedModel) setSelectedModelId(matchedModel.id);
      }

      setStatus('connected');
      setConnInfo(formatVscVersionLabel(conn.vscodeVersion));
      setConnSheetOpen(false);

      void (async () => {
        for await (const state of conn.client.stateChanges()) {
          if (connRef.current !== conn) break;
          if (state.status === 'closed' && state.reason.type === 'transport') {
            await disconnect('error', `${tr(langRef.current, 'connLostPrefix')}${state.reason.error.message}`);
            break;
          }
        }
      })();

      void (async () => {
        for await (const evt of conn.client.events()) {
          if (connRef.current !== conn) break;
          if (evt.event.type === 'action' && evt.event.params.action.type === 'chat/turnStarted') {
            const turnId = evt.event.params.action.turnId;
            const rejectionReason = evt.event.params.rejectionReason;
            const match = queueRef.current.find((q) => q.clientRequestId === turnId);
            if (match) {
              clearAckTimer(match.id);
              if (rejectionReason) {
                updateQueue((prev) =>
                  markPending(prev, match.id, `${tr(langRef.current, 'connRejectedPrefix')}${rejectionReason}`)
                );
              } else {
                updateQueue((prev) => removeQueueItem(prev, match.id));
              }
            }
            continue;
          }
          if (evt.event.type === 'sessionAdded' || evt.event.type === 'sessionRemoved') {
            const list = await refreshSessions(conn).catch(() => []);
            if (
              evt.event.type === 'sessionRemoved' &&
              evt.event.params.session === selectedSessionUriRef.current
            ) {
              await stopWatches();
              setSelectedSessionUri('');
              selectedSessionUriRef.current = '';
              setChatUri('');
              setChatState(null);
              setErrorMsg(tr(langRef.current, 'connSessionRemoved'));
            } else if (list.length === 0) {
              setSelectedSessionUri('');
              selectedSessionUriRef.current = '';
            }
          }
        }
      })();

      const list = await refreshSessions(conn);
      if (connectAttemptRef.current !== attempt) return;
      if (list.length > 0) {
        const savedSession = readStorage(LAST_SESSION_KEY);
        const preferred =
          list.find((s) => s.resource === savedSession) ??
          list.find((s) => s.resource === selectedSessionUriRef.current) ??
          list[0];
        await selectSession(preferred.resource);
      } else if (conn.agents.some((a) => a.provider === 'vscode-chat')) {
        // Automatically attach to the single synced VS Code chat conversation.
        const vscAgent = conn.agents.find((a) => a.provider === 'vscode-chat');
        const initialVscModel =
          vscAgent?.models.find((m) => m.id === saved.modelId)?.id ?? vscAgent?.models[0]?.id;
        await handleNewSession('vscode-chat', initialVscModel, false);
      } else {
        setSelectedSessionUri('');
        selectedSessionUriRef.current = '';
      }
    } catch (err) {
      if (connectAttemptRef.current !== attempt) return;
      setStatus('error');
      setErrorMsg(
        err instanceof Error
          ? `${tr(langRef.current, 'connFailedPrefix')}${err.message}`
          : tr(langRef.current, 'connFailedGeneric')
      );
    }
  };

  // Auto-connect once on startup when the user saved their fixed key (AnyDesk-style).
  useEffect(() => {
    if (autoConnectDoneRef.current) return;
    autoConnectDoneRef.current = true;
    const savedTok = initialRemember ? readStorage(SAVED_TOKEN_KEY) : '';
    if (savedTok) {
      void handleConnect(readLastUrl(), savedTok);
    }
  }, []);

  const handleForgetKey = async () => {
    writeStorage(SAVED_TOKEN_KEY, '');
    setToken('');
    await disconnect('disconnected');
  };

  const handleNewSession = async (
    providerOverride?: string,
    modelOverride?: string,
    syncVsCodeNew = true
  ): Promise<{ uri: URI; chat: URI | null } | null> => {
    const conn = connRef.current;
    if (!conn) return null;
    const provider = providerOverride || selectedProvider || conn.providers[0];
    setErrorMsg('');
    // Tell VS Code to start a fresh chat BEFORE attaching so the host pins the new JSON file.
    if (syncVsCodeNew && provider === 'vscode-chat' && activeCredsRef.current.url) {
      await requestNewVsCodeChat(activeCredsRef.current.url, activeCredsRef.current.token).catch(
        () => undefined
      );
    }
    const uri = `ahp-session:/${makeId()}`;
    try {
      await createHostSession(conn.client, uri, provider);
      const nowIso = new Date().toISOString();
      setSelectedProvider(provider ?? '');
      if (modelOverride) setSelectedModelId(modelOverride);
      setSessions((prev) =>
        prev.some((s) => s.resource === uri)
          ? prev
          : [
            {
              resource: uri,
              provider: provider ?? 'local',
              title: tr(langRef.current, 'newConversationTitle'),
              status: 1,
              createdAt: nowIso,
              modifiedAt: nowIso
            },
            ...prev
          ]
      );
      const chat = await selectSession(uri);
      setActiveTab('chat');
      return { uri, chat };
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      return null;
    }
  };

  const handlePickModel = (provider: string, modelId: string) => {
    setSelectedProvider(provider);
    setSelectedModelId(modelId);
    writeStorage(LAST_MODEL_KEY, JSON.stringify({ provider, modelId }));
    setModelSheetOpen(false);
    setModelQuery('');

    const conn = connRef.current;
    if (status !== 'connected' || !conn) return;

    const active = sessions.find((s) => s.resource === selectedSessionUriRef.current);
    if (active && active.provider === provider && chatUri) {
      // Immediately propagate model change to the live session (and VS Code chat dropdown!).
      try {
        changeChatConfig(conn.client, chatUri, { model: modelId });
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    // Reuse an existing session for that provider instead of spawning duplicates.
    const existingForProvider = sessions.find((s) => s.provider === provider);
    if (existingForProvider) {
      void selectSession(existingForProvider.resource).then((resolvedChat) => {
        const target = resolvedChat || chatUri;
        if (target && connRef.current === conn) {
          changeChatConfig(conn.client, target, { model: modelId });
        }
      });
      return;
    }

    void handleNewSession(provider, modelId);
  };

  useEffect(() => {
    const cfg = (chatState as { config?: { values?: Record<string, unknown>; model?: unknown } } | null)?.config;
    const syncedModel = cfg?.values?.model ?? cfg?.model;
    if (typeof syncedModel === 'string' && syncedModel.trim() && syncedModel !== selectedModelId) {
      setSelectedModelId(syncedModel.trim());
    }
  }, [chatState]);

  const dispatchQueueItem = (item: QueueItem, overrideChatUri?: URI, modelIdOverride?: string) => {
    const conn = connRef.current;
    const targetChat = overrideChatUri || chatUri;
    if (!conn || status !== 'connected') {
      setErrorMsg(tx('connQueueOfflineMsg'));
      return;
    }
    if (
      !targetChat ||
      (item.sessionUri !== null && item.sessionUri !== selectedSessionUriRef.current && !overrideChatUri)
    ) {
      setErrorMsg(tx('connOpenSessionFirst'));
      return;
    }
    const transition = transitionToSending(queueRef.current, item.id);
    if (!transition.allowed) return;
    updateQueue(() => transition.items);
    setErrorMsg('');

    const timer = setTimeout(() => {
      updateQueue((prev) =>
        markUnknown(prev, item.id, tr(langRef.current, 'connNoAck'))
      );
      ackTimersRef.current.delete(item.id);
    }, 8_000);
    ackTimersRef.current.set(item.id, timer);

    try {
      sendTurn(conn.client, targetChat, item.clientRequestId, item.text, modelIdOverride ?? selectedModelId);
    } catch (err) {
      clearAckTimer(item.id);
      updateQueue((prev) =>
        markUnknown(prev, item.id, err instanceof Error ? err.message : tr(langRef.current, 'connSendFailed'))
      );
    }
  };

  const sendPromptText = async (rawText: string) => {
    const conn = connRef.current;
    if (status === 'connected' && conn && (!selectedSessionUriRef.current || !chatUri)) {
      const text = rawText.trim();
      if (!text) return;
      const created = await handleNewSession(selectedProvider, selectedModelId);
      if (!created) return;
      const queued = enqueuePrompt(queueRef.current, created.uri, text);
      if (queued.error || !queued.item) {
        setErrorMsg(localizeQueueError(langRef.current, queued.error) || tr(langRef.current, 'connInvalidPrompt'));
        return;
      }
      setDraft('');
      updateQueue(() => queued.items);
      if (created.chat) {
        dispatchQueueItem(queued.item, created.chat, selectedModelId);
      }
      return;
    }

    const result = enqueuePrompt(queueRef.current, selectedSessionUriRef.current || null, rawText);
    if (result.error || !result.item) {
      setErrorMsg(localizeQueueError(langRef.current, result.error) || tr(langRef.current, 'connInvalidPrompt'));
      return;
    }
    setDraft('');
    setErrorMsg('');
    updateQueue(() => result.items);
    if (status === 'connected' && chatUri && selectedSessionUriRef.current) {
      dispatchQueueItem(result.item, undefined, selectedModelId);
    }
  };

  const handleCancel = () => {
    const conn = connRef.current;
    const activeTurnId = chatState?.activeTurn?.id;
    if (!conn || !chatUri || !activeTurnId) return;
    try {
      cancelTurn(conn.client, chatUri, activeTurnId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const loadDirectory = async (dirUri: URI) => {
    const conn = connRef.current;
    if (!conn || !dirUri) return;
    setFilesLoading(true);
    setOpenFile(null);
    setErrorMsg('');
    try {
      const list = await listWorkspaceEntries(conn.client, dirUri);
      setCurrentDirUri(dirUri);
      setEntries(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setFilesLoading(false);
    }
  };

  const handleOpenEntry = async (entry: DirectoryEntry) => {
    const conn = connRef.current;
    if (!conn || !currentDirUri) return;
    const nextUri = joinChildUri(currentDirUri, entry.name, entry.type === 'directory');
    if (entry.type === 'directory') {
      await loadDirectory(nextUri);
      return;
    }
    setFilesLoading(true);
    setErrorMsg('');
    try {
      const file = await readWorkspaceFile(conn.client, nextUri);
      setOpenFile({ name: entry.name, text: file.text, truncated: file.truncated });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setFilesLoading(false);
    }
  };

  const attachTerminal = async (conn: AhpConnection, uri: URI) => {
    await stopTerminalWatch();
    setTerminalUri(uri);
    setTerminalState(null);
    const watch = await watchChannel<TerminalState>(conn.client, uri, reduceTerminal, (nextState) => {
      if (connRef.current === conn) {
        setTerminalState(nextState);
      }
    });
    if (connRef.current !== conn) {
      await watch.stop().catch(() => undefined);
      return;
    }
    terminalWatchRef.current = watch;
  };

  const openOrCreateTerminal = async (
    forceNew = false,
    preferredMode?: 'vscode' | 'local'
  ) => {
    const conn = connRef.current;
    if (!conn || terminalBusy) return;
    setTerminalBusy(true);
    setErrorMsg('');
    const hasVscAgent = conn.agents.some((a) => a.provider === 'vscode-chat');
    const targetMode = preferredMode ?? (hasVscAgent ? terminalMode : 'local');
    setTerminalMode(targetMode);
    try {
      if (forceNew && terminalUri) {
        await stopTerminalWatch();
        if (targetMode === 'local' || !terminalUri.startsWith('ahp-terminal:/vscode')) {
          await disposeHostTerminal(conn.client, terminalUri).catch(() => undefined);
        }
        setTerminalUri('');
        setTerminalState(null);
      }

      if (targetMode === 'vscode' && hasVscAgent) {
        const vscUri: URI = 'ahp-terminal:/vscode';
        if (!forceNew && conn.terminals.some((t) => t.resource === vscUri)) {
          await attachTerminal(conn, vscUri);
          return;
        }
        try {
          await createHostTerminal(
            conn.client,
            vscUri,
            conn.clientId,
            workspaceRootUri || undefined,
            'VS Code'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!/already exists/i.test(msg)) throw err;
        }
        await attachTerminal(conn, vscUri);
        return;
      }

      if (!forceNew && conn.terminals.length > 0) {
        const running =
          conn.terminals.find(
            (t) =>
              t.lifecycle?.status === 'running' && !t.resource.startsWith('ahp-terminal:/vscode')
          ) ?? null;
        if (running) {
          await attachTerminal(conn, running.resource);
          return;
        }
      }

      const nextUri = `ahp-terminal:/${makeId()}`;
      await createHostTerminal(
        conn.client,
        nextUri,
        conn.clientId,
        workspaceRootUri || undefined,
        'PowerShell'
      );
      await attachTerminal(conn, nextUri);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTerminalBusy(false);
    }
  };

  const runTerminalCommand = (rawCmd: string) => {
    const conn = connRef.current;
    if (!conn || !terminalUri) return;
    const cmd = rawCmd.trim();
    if (!cmd) return;
    setErrorMsg('');
    try {
      sendTerminalInput(conn.client, terminalUri, `${cmd}\r\n`);
      setTerminalInput('');
      setTermHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 6));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTerminalInterrupt = () => {
    const conn = connRef.current;
    if (!conn || !terminalUri) return;
    try {
      sendTerminalInput(conn.client, terminalUri, '\u0003');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTerminalClear = () => {
    const conn = connRef.current;
    if (!conn || !terminalUri) return;
    try {
      clearHostTerminal(conn.client, terminalUri);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (
      activeTab === 'terminal' &&
      status === 'connected' &&
      !terminalUri &&
      !terminalBusy &&
      !terminalAutoInitRef.current
    ) {
      terminalAutoInitRef.current = true;
      void openOrCreateTerminal(false);
    }
  }, [activeTab, status, terminalUri, terminalBusy]);

  useEffect(() => {
    if (activeTab === 'terminal' && termEndRef.current) {
      termEndRef.current.scrollTop = termEndRef.current.scrollHeight;
    }
  }, [terminalState?.content, activeTab]);

  const handleForwardToVsc = async (promptText: string) => {
    const conn = connRef.current;
    if (!conn || status !== 'connected') return;
    const target =
      conn.agents.find((a) => a.provider === 'vscode-chat') ??
      conn.agents.find((a) => a.provider === 'agente-vsc');
    if (!target) {
      setErrorMsg(tr(langRef.current, 'connNoVscProvider'));
      return;
    }
    const existing = sessions.find((s) => s.provider === target.provider);
    const targetModel =
      target.provider === 'vscode-chat'
        ? selectedModelId && target.models.some((m) => m.id === selectedModelId)
          ? selectedModelId
          : target.models[0]?.id
        : target.models[0]?.id;
    let targetSessionUri = existing?.resource ?? '';
    let targetChat = '';
    if (existing) {
      setActiveTab('chat');
      const resolved = await selectSession(existing.resource);
      targetChat = resolved || chatUri;
    } else {
      const created = await handleNewSession(target.provider, targetModel);
      if (!created) return;
      targetSessionUri = created.uri;
      targetChat = created.chat || '';
    }
    const queued = enqueuePrompt(queueRef.current, targetSessionUri, promptText);
    if (queued.error || !queued.item) {
      setErrorMsg(localizeQueueError(langRef.current, queued.error) || tr(langRef.current, 'connInvalidPrompt'));
      return;
    }
    updateQueue(() => queued.items);
    if (targetChat) {
      dispatchQueueItem(queued.item, targetChat, targetModel);
    }
  };

  useEffect(() => {
    if (activeTab === 'files' && status === 'connected' && workspaceRootUri && !currentDirUri) {
      void loadDirectory(workspaceRootUri);
    }
  }, [activeTab, status, workspaceRootUri, currentDirUri]);

  const refreshOverview = async (force = false) => {
    const creds = activeCredsRef.current;
    if (!creds.url || !creds.token) return;
    if (overviewInFlightRef.current && !force) return;
    overviewInFlightRef.current = true;
    try {
      const ov = await fetchRemoteOverview(creds.url, creds.token, 0);
      if (activeCredsRef.current.url !== creds.url) return;
      if (ov.diffs?.ok) {
        setDiffFiles(ov.diffs.files);
        setDiffError('');
      } else if (ov.diffs?.error) {
        setDiffError(ov.diffs.error);
      }
      setApprovals(ov.approvals || []);
      setTasks(ov.tasks || []);
      setAlerts(ov.alerts || []);
      if (ov.chatActivity) setChatActivity(ov.chatActivity);
      if (ov.alertConfig) setAlertConfig(ov.alertConfig);

      const incoming = ov.alerts || [];
      if (!alertsInitializedRef.current) {
        alertsInitializedRef.current = true;
        for (const a of incoming) seenAlertIdsRef.current.add(a.id);
      } else {
        for (const a of incoming) {
          if (seenAlertIdsRef.current.has(a.id)) continue;
          seenAlertIdsRef.current.add(a.id);
          if (alertsEnabledRef.current) {
            void showLocalAlert(a);
          }
        }
      }
    } catch {
      // Polling failures are silent while host restarts or drops briefly.
    } finally {
      overviewInFlightRef.current = false;
    }
  };

  useEffect(() => {
    if (status !== 'connected') return;
    void refreshOverview();
    const timer = setInterval(() => void refreshOverview(), perfProfile.overviewPollMs);
    return () => clearInterval(timer);
  }, [status, perfProfile.overviewPollMs]);

  const handleOpenDiffFile = async (entry: DiffFileEntry) => {
    if (entry.blocked) {
      setErrorMsg(tx('filesDiffBlockedErr', { path: entry.path }));
      return;
    }
    const creds = activeCredsRef.current;
    if (!creds.url) return;
    setFilesLoading(true);
    setConfirmRejectDiff(null);
    setDiffNotice('');
    setErrorMsg('');
    try {
      const res = await fetchFileDiff(creds.url, creds.token, entry.path);
      setOpenDiff({
        path: res.path,
        diff: res.diff,
        truncated: res.truncated,
        staged: res.staged ?? entry.staged,
        untracked: res.untracked ?? entry.untracked,
        additions: res.additions ?? entry.additions,
        deletions: res.deletions ?? entry.deletions
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setFilesLoading(false);
    }
  };

  const handleApproveDiff = async (relPath: string) => {
    const creds = activeCredsRef.current;
    if (!creds.url || rcBusy) return;
    setRcBusy(true);
    setErrorMsg('');
    setConfirmRejectDiff(null);
    try {
      const res = await approveFileDiff(creds.url, creds.token, relPath);
      setOpenDiff((prev) => (prev && prev.path === relPath ? { ...prev, staged: true, untracked: false } : prev));
      setDiffNotice(
        res.vscodeSynced
          ? tx('filesApprovedSyncedNotice', { path: relPath })
          : tx('filesApprovedNotice', { path: relPath })
      );
      await refreshOverview(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRcBusy(false);
    }
  };

  const handleRejectDiff = async (relPath: string) => {
    const creds = activeCredsRef.current;
    if (!creds.url || rcBusy) return;
    setRcBusy(true);
    setErrorMsg('');
    setConfirmRejectDiff(null);
    try {
      const res = await rejectFileDiff(creds.url, creds.token, relPath);
      setOpenDiff(null);
      setDiffNotice(
        res.untracked
          ? tx('filesUnstagedNotice', { path: relPath })
          : res.vscodeSynced
            ? tx('filesRejectedSyncedNotice', { path: relPath })
            : tx('filesRejectedNotice', { path: relPath })
      );
      await refreshOverview(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRcBusy(false);
    }
  };

  const handleAskDiffAdjustment = (relPath: string) => {
    setOpenDiff(null);
    setDiffSheetOpen(false);
    setDraft(tx('filesAskAdjustPrompt', { path: relPath }));
    setActiveTab('chat');
  };

  const handleProposeCommand = async () => {
    const creds = activeCredsRef.current;
    const cmd = proposeCmd.trim();
    if (!creds.url || !cmd || rcBusy) return;
    setRcBusy(true);
    setErrorMsg('');
    try {
      await requestCommandApproval(creds.url, creds.token, {
        command: cmd,
        reason: proposeReason.trim() || tx('agentsProposeDefaultReason'),
        source: 'mobile-proposal'
      });
      setProposeCmd('');
      setProposeReason('');
      await refreshOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRcBusy(false);
    }
  };

  const handleDecideApproval = async (id: string, approved: boolean) => {
    const creds = activeCredsRef.current;
    if (!creds.url || rcBusy) return;
    setRcBusy(true);
    setErrorMsg('');
    try {
      const comment = (approvalNote[id] || '').trim();
      await decideCommandApproval(creds.url, creds.token, id, approved, comment);
      setApprovalNote((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await refreshOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRcBusy(false);
    }
  };

  const handleCommentTask = async (taskId: string) => {
    const creds = activeCredsRef.current;
    const text = (commentDrafts[taskId] || '').trim();
    if (!creds.url || !text || rcBusy) return;
    setRcBusy(true);
    setErrorMsg('');
    try {
      const res = await addTaskComment(creds.url, creds.token, taskId, text, forwardComments);
      setCommentDrafts((prev) => ({ ...prev, [taskId]: '' }));
      if (forwardComments && !res.forwarded) {
        setErrorMsg(tr(langRef.current, 'commentNotForwarded'));
      }
      await refreshOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRcBusy(false);
    }
  };

  const handleToggleAlerts = async () => {
    if (!alertsEnabled) {
      const granted = await requestAlertPermissions();
      if (!granted) {
        setErrorMsg(tr(langRef.current, 'activityAlertsDenied'));
        return;
      }
      setAlertsEnabled(true);
      writeStorage(ALERTS_ENABLED_KEY, 'true');
    } else {
      setAlertsEnabled(false);
      writeStorage(ALERTS_ENABLED_KEY, 'false');
    }
  };

  const handleSaveNtfy = async () => {
    const creds = activeCredsRef.current;
    if (!creds.url || rcBusy) return;
    setRcBusy(true);
    setErrorMsg('');
    try {
      const res = await updateAlertConfig(creds.url, creds.token, ntfyInput.trim());
      setAlertConfig(res.config);
      setNtfyInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRcBusy(false);
    }
  };

  const handleTestAlert = async (kind: 'done' | 'needs_help') => {
    const creds = activeCredsRef.current;
    if (!creds.url || rcBusy) return;
    setRcBusy(true);
    setErrorMsg('');
    try {
      const res = await triggerTestAlert(creds.url, creds.token, kind);
      if (alertsEnabled) {
        seenAlertIdsRef.current.add(res.alert.id);
        await showLocalAlert(res.alert);
      }
      await refreshOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRcBusy(false);
    }
  };

  const pickerGroups = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    return agents
      .map((agent) => {
        const models = agent.models.filter((m) => {
          if (!q) return true;
          return (
            m.id.toLowerCase().includes(q) ||
            m.name.toLowerCase().includes(q) ||
            agent.displayName.toLowerCase().includes(q) ||
            agent.provider.toLowerCase().includes(q)
          );
        });
        return {
          agent,
          favorites: models.filter((m) => m.favorite),
          others: models.filter((m) => !m.favorite).slice(0, q ? 80 : 30)
        };
      })
      .filter((g) => g.favorites.length > 0 || g.others.length > 0);
  }, [agents, modelQuery]);

  const activeTurn = chatState?.activeTurn;
  const [liveElapsedSec, setLiveElapsedSec] = useState(0);
  useEffect(() => {
    if (!activeTurn?.startedAt) {
      setLiveElapsedSec(0);
      return;
    }
    const startMs = Date.parse(activeTurn.startedAt) || Date.now();
    const update = () => setLiveElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [activeTurn?.id, activeTurn?.startedAt]);
  const wsLiveWork = chatState?.backgroundWork?.find((w) => w.id === 'vsc-live-steps');
  const wsLiveStepsRaw = wsLiveWork?._meta?.steps;
  const wsLiveSteps: ChatActivityStep[] =
    activeTurn && wsLiveWork?._meta?.turnId === activeTurn.id && Array.isArray(wsLiveStepsRaw)
      ? (wsLiveStepsRaw as ChatActivityStep[])
      : [];
  const currentAgent = agents.find((a) => a.provider === selectedProvider);
  const currentChipLabel =
    status !== 'connected'
      ? tx('chipOffline')
      : isDirectLlmProvider(selectedProvider)
        ? `${tx('chipDirectPrefix')} · ${selectedModelId || currentAgent?.displayName || 'FreeLLMAPI'}`
        : selectedProvider === 'vscode-chat'
          ? `VSC · ${selectedModelId || 'chat'}`
          : providerShortLabel(selectedProvider, agents, lang);
  const terminalOutput = terminalState
    ? extractTerminalText(terminalState.content)
    : { text: '', truncated: false };
  const isLinkedVscTerm = terminalUri.startsWith('ahp-terminal:/vscode');
  const terminalCwd = isLinkedVscTerm && terminalState?.cwd
    ? extractTerminalCwd('', terminalState.cwd)
    : extractTerminalCwd(terminalOutput.text, terminalState?.cwd || workspaceRootUri);
  const terminalRunning = terminalState?.lifecycle?.status === 'running';
  const vscSyncAgent = agents.find((a) => a.provider === 'vscode-chat');
  const vscBridgeOnline = Boolean(vscSyncAgent?.description.includes('conectado'));
  const workspacePathLabel = extractTerminalCwd('', workspaceRootUri) || tx('activityNoFolder');
  const pendingApprovals = approvals.filter((a) => a.status === 'pending');
  const recentApprovals = approvals.filter((a) => a.status !== 'pending').slice(0, 6);
  const activeWorkingTask = tasks.find(
    (tk) => !tk.id.startsWith('appr-') && (tk.status === 'working' || tk.status === 'waiting_input')
  );
  const diffCount = diffFiles.length;
  const starterPrompts = [tx('starterPrompt1'), tx('starterPrompt2'), tx('starterPrompt3')];

  const renderDiffDetail = (item: NonNullable<typeof openDiff>) => (
    <div class="stack" style={{ gap: '10px' }}>
      <div class="row-between">
        <button
          class="btn"
          onClick={() => {
            setConfirmRejectDiff(null);
            setOpenDiff(null);
          }}
        >
          <IconChevronLeft size={16} />
          <span>{tx('filesBack')}</span>
        </button>
        <button class="btn primary" onClick={() => handleAskDiffAdjustment(item.path)}>
          {tx('filesAskAdjust')}
        </button>
      </div>
      <div class="row-between" style={{ gap: '6px' }}>
        <span class="mono muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>
          {item.path}
        </span>
        <span class="row" style={{ gap: '5px', flexShrink: 0 }}>
          {item.staged && (
            <span class="sync-badge synced">{tx('filesStagedTag')}</span>
          )}
          {(item.additions ?? 0) > 0 && (
            <span class="diff-stat-add">+{item.additions}</span>
          )}
          {(item.deletions ?? 0) > 0 && (
            <span class="diff-stat-del">-{item.deletions}</span>
          )}
        </span>
      </div>
      {diffNotice && <div class="banner-ok">{diffNotice}</div>}
      {item.truncated && (
        <div class="banner-warn">{tx('filesDiffTruncated')}</div>
      )}
      <div class="diff-box" style={{ maxHeight: '42vh', overflowY: 'auto' }}>
        {localizeHostText(lang, item.diff).split(/\r?\n/).map((line, i) => {
          const cls = line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')
            ? 'meta'
            : line.startsWith('@@')
              ? 'hunk'
              : line.startsWith('+')
                ? 'add'
                : line.startsWith('-')
                  ? 'del'
                  : '';
          return (
            <div key={i} class={`diff-line ${cls}`}>
              {line || ' '}
            </div>
          );
        })}
      </div>
      {confirmRejectDiff === item.path ? (
        <div class="card" style={{ borderColor: 'rgba(229, 72, 77, 0.5)', gap: '8px' }}>
          <span style={{ fontSize: '12.5px', color: 'var(--text)' }}>
            {tx('filesRejectConfirm')}
          </span>
          <div class="row">
            <button
              class="btn danger"
              style={{ flex: 1 }}
              disabled={rcBusy}
              onClick={() => void handleRejectDiff(item.path)}
            >
              {tx('filesRejectYes')}
            </button>
            <button
              class="btn"
              style={{ flex: 1 }}
              disabled={rcBusy}
              onClick={() => setConfirmRejectDiff(null)}
            >
              {tx('filesCancel')}
            </button>
          </div>
        </div>
      ) : (
        <div class="row">
          <button
            class="btn approve"
            style={{ flex: 1 }}
            disabled={rcBusy || Boolean(item.staged && !item.untracked)}
            onClick={() => void handleApproveDiff(item.path)}
          >
            {item.staged ? `✓ ${tx('filesStagedTag')}` : tx('filesApprove')}
          </button>
          <button
            class="btn danger"
            style={{ flex: 1 }}
            disabled={rcBusy}
            onClick={() => setConfirmRejectDiff(item.path)}
          >
            {tx('filesReject')}
          </button>
        </div>
      )}
    </div>
  );

  const renderDiffList = () =>
    diffError ? (
      <div class="card">
        <p class="muted">{diffError}</p>
      </div>
    ) : diffFiles.length === 0 ? (
      <div class="stack">
        {diffNotice && <div class="banner-ok">{diffNotice}</div>}
        <div class="card">
          <p class="muted">{tx('filesCleanGit')}</p>
        </div>
      </div>
    ) : (
      <div class="stack" style={{ gap: '6px' }}>
        {diffNotice && <div class="banner-ok">{diffNotice}</div>}
        {diffFiles.map((entry) => (
          <button
            key={entry.path}
            class="list-row"
            disabled={entry.blocked}
            style={{ opacity: entry.blocked ? 0.55 : 1 }}
            onClick={() => void handleOpenDiffFile(entry)}
          >
            <span class="list-row-main">
              <span class="mono muted" style={{ width: '20px', flexShrink: 0, fontSize: '11px' }}>
                {entry.status}
              </span>
              <span class="list-row-label mono" style={{ fontSize: '12.5px' }}>
                {entry.path}
              </span>
            </span>
            {entry.blocked ? (
              <span class="risk-pill high">{tx('filesBlockedTag')}</span>
            ) : (
              <span class="row" style={{ gap: '5px', flexShrink: 0 }}>
                {entry.staged && <span class="sync-badge synced">{tx('filesStagedTag')}</span>}
                {entry.additions > 0 && <span class="diff-stat-add">+{entry.additions}</span>}
                {entry.deletions > 0 && <span class="diff-stat-del">-{entry.deletions}</span>}
                {entry.untracked && (
                  <span class="mono muted" style={{ fontSize: '10.5px' }}>
                    {tx('filesUntrackedTag')}
                  </span>
                )}
              </span>
            )}
          </button>
        ))}
      </div>
    );
  const approvalStatusLabel = (st: CommandApprovalItem['status']): string => {
    if (st === 'running') return tx('approvalStatusRunning');
    if (st === 'completed') return tx('approvalStatusCompleted');
    if (st === 'failed') return tx('approvalStatusFailed');
    if (st === 'rejected') return tx('approvalStatusRejected');
    if (st === 'expired') return tx('approvalStatusExpired');
    return tx('approvalStatusPending');
  };
  const queueStatusLabel = (st: QueueItem['status']): string => {
    if (st === 'ENVIANDO') return tx('queueStatusSending');
    if (st === 'ESTADO_DESCONOCIDO') return tx('queueStatusUnknown');
    return tx('queueStatusPending');
  };

  const statusText =
    status === 'connected'
      ? connInfo || tx('statusConnected')
      : status === 'connecting'
        ? tx('statusConnecting')
        : status === 'error'
          ? tx('statusError')
          : tx('statusConnectPc');

  const renderConnectForm = () => (
    <div class="stack">
      <div class="row-between">
        <span class="muted" style={{ fontSize: '12.5px' }}>{tx('langLabel')}</span>
        {renderLangToggle()}
      </div>
      <label class="field">
        {tx('connUrlLabel')}
        <input
          type="url"
          value={wsUrl}
          onInput={(e) => setWsUrl((e.currentTarget as HTMLInputElement).value)}
          placeholder="ws://127.0.0.1:8765"
        />
      </label>
      <label class="field">
        {tx('connKeyLabel')}
        <input
          type="password"
          value={token}
          onInput={(e) => setToken((e.currentTarget as HTMLInputElement).value)}
          placeholder={tx('connKeyPlaceholder')}
          autoComplete="off"
        />
      </label>
      <label class="check-row">
        <input
          type="checkbox"
          checked={rememberDevice}
          onChange={(e) => {
            const next = (e.currentTarget as HTMLInputElement).checked;
            setRememberDevice(next);
            writeStorage(REMEMBER_KEY, next ? 'true' : 'false');
            if (!next) writeStorage(SAVED_TOKEN_KEY, '');
          }}
        />
        <span>{tx('connRemember')}</span>
      </label>
      <div class="row">
        <button
          class="btn primary"
          style={{ flex: 1 }}
          disabled={status === 'connecting'}
          onClick={() => void handleConnect()}
        >
          {status === 'connecting' ? tx('statusConnecting') : tx('connConnect')}
        </button>
        {status === 'connected' && (
          <button class="btn danger" onClick={() => void disconnect('disconnected')}>
            {tx('connDisconnect')}
          </button>
        )}
      </div>
      {readStorage(SAVED_TOKEN_KEY) && (
        <button class="btn danger" onClick={() => void handleForgetKey()}>
          {tx('connForgetKey')}
        </button>
      )}
    </div>
  );

  return (
    <div class="app-shell" data-perf={effectivePerf}>
      <header class="topbar">
        <button
          class="icon-btn"
          aria-label={tx('ariaOpenChats')}
          onClick={() => setDrawerOpen(true)}
        >
          <IconMenu />
        </button>

        <button
          class="env-pill"
          aria-label={tx('ariaConnStatus')}
          onClick={() => setConnSheetOpen(true)}
        >
          <span class={`status-dot ${status}`} />
          <span class="env-pill-text">{statusText}</span>
        </button>

        <button
          class="icon-btn"
          aria-label={tx('ariaNewChat')}
          disabled={status !== 'connected'}
          onClick={() => void handleNewSession(selectedProvider, selectedModelId)}
        >
          <IconPlus />
        </button>
      </header>

      {errorMsg && (
        <div class="banner-err">
          <span>{errorMsg}</span>
          <button class="icon-btn" aria-label={tx('ariaCloseAlert')} onClick={() => setErrorMsg('')}>
            <IconClose size={15} />
          </button>
        </div>
      )}

      {status === 'connected' && activeTab !== 'agents' && activeTab !== 'chat' && pendingApprovals.length > 0 && (
        <button class="banner-action" onClick={() => setActiveTab('chat')}>
          <span>
            ⚠️{' '}
            {tx(pendingApprovals.length === 1 ? 'bannerPendingOne' : 'bannerPendingMany', {
              n: pendingApprovals.length
            })}
          </span>
          <strong class="mono" style={{ fontSize: '11.5px' }}>
            {tx('bannerReview')}
          </strong>
        </button>
      )}

      {activeTab === 'chat' && (
        <main
          ref={chatPaneRef}
          class="pane chat-pane"
          onScroll={(e) => {
            const el = e.currentTarget;
            const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
            isNearBottomRef.current = nearBottom;
            if (nearBottom) setShowJumpLatest(false);
          }}
        >
          {status !== 'connected' ? (
            <div class="empty-center">
              <h1 class="empty-title">VSC Mobile</h1>
              <p class="empty-sub">
                {tx('connEmptySubPrefix')}
                <code class="mono">adb reverse</code>
                {tx('connEmptySubSuffix')}
              </p>
              <div class="card">{renderConnectForm()}</div>
            </div>
          ) : !chatState || (chatState.turns.length === 0 && !activeTurn) ? (
            <div class="empty-center">
              <h1 class="empty-title">
                {isDirectLlmProvider(selectedProvider)
                  ? tx('chatEmptyDirectTitle')
                  : selectedProvider === 'vscode-chat'
                    ? tx('chatEmptyVscTitle')
                    : tx('chatEmptyQueueTitle')}
              </h1>
              <p class="empty-sub">
                {tx('chatActiveLabel')}: <span class="mono">{currentChipLabel}</span>.{' '}
                {isDirectLlmProvider(selectedProvider)
                  ? tx('chatEmptyDirectDesc')
                  : selectedProvider === 'vscode-chat'
                    ? tx('chatEmptyVscDesc')
                    : tx('chatEmptyQueueDesc')}
              </p>
              <div class="chip-list">
                {starterPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    class="prompt-chip"
                    onClick={() => void sendPromptText(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {chatState.turns.length > visibleTurns && (
                <button
                  type="button"
                  class="load-older-btn"
                  onClick={() => setVisibleTurns((n) => n + perfProfile.initialVisibleTurns)}
                >
                  {tx('chatLoadOlder', { n: chatState.turns.length - visibleTurns })}
                </button>
              )}
              {chatState.turns.slice(-visibleTurns).map((turn) => {
                const sync = extractSyncMeta(turn.responseParts as readonly { _meta?: Record<string, unknown> }[]);
                const steps: ChatActivityStep[] = chatActivity[turn.id]?.steps ?? [];
                const badgeLabel = sync.syncedVsCode
                  ? sync.origin === 'pc'
                    ? tx('badgeFromPc')
                    : tx('badgeSynced')
                  : sync.origin === 'direct'
                    ? tx('badgeDirect')
                    : '';
                return (
                  <div key={turn.id} class="turn-group">
                    <div class="user-bubble">{turn.message.text}</div>
                    <div class="agent-turn">
                      <div class="agent-meta">
                        <span>{sync.modelId || turn.message.model?.id || currentChipLabel}</span>
                        {badgeLabel && (
                          <span class={`sync-badge ${sync.syncedVsCode ? 'synced' : ''}`}>
                            {badgeLabel}
                          </span>
                        )}
                        {turn.state === 'cancelled' && (
                          <span style={{ color: 'var(--warn)' }}>{tx('turnCancelled')}</span>
                        )}
                      </div>
                      {steps.length > 0 && (
                        <details class="activity-box">
                          <summary class="activity-summary">
                            <span>{tx('agentActivityTitle', { n: steps.length })}</span>
                            <span class="mono muted">{tx('agentActivityDone')}</span>
                          </summary>
                          <div class="activity-steps">
                            {steps.map((st, idx) => (
                              <div key={idx} class={`activity-step ${st.kind}`}>
                                <span class="mono" style={{ fontSize: '10.5px' }}>
                                  {st.done ? '✓' : '▸'}
                                </span>
                                <span>{st.label}</span>
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                      <RichText text={extractTurnText(turn.responseParts)} />
                      {!sync.syncedVsCode &&
                        isDirectLlmProvider(selectedProvider) &&
                        agents.some((a) => a.provider === 'vscode-chat' || a.provider === 'agente-vsc') && (
                          <div class="turn-actions">
                            <button
                              class="turn-action-btn"
                              onClick={() => void handleForwardToVsc(turn.message.text)}
                            >
                              {tx('turnSendToVsc')}
                            </button>
                          </div>
                        )}
                    </div>
                  </div>
                );
              })}
              {activeTurn && (() => {
                const liveSteps: ChatActivityStep[] =
                  wsLiveSteps.length > 0 ? wsLiveSteps : (chatActivity[activeTurn.id]?.steps ?? []);
                const liveText = extractTurnText(activeTurn.responseParts);
                const liveLabel =
                  chatState?.activity ||
                  liveSteps[liveSteps.length - 1]?.label ||
                  tx('turnResponding');
                const showFlushHint =
                  selectedProvider === 'vscode-chat' &&
                  liveText === '—' &&
                  liveElapsedSec >= 8;
                return (
                  <div class="turn-group">
                    <div class="user-bubble">{activeTurn.message.text}</div>
                    <div class="agent-turn">
                      <div class="streaming-bar">
                        <span class="status-dot connecting" />
                        <span>
                          {activeTurn.message.model?.id || currentChipLabel} · {liveLabel}
                          {liveElapsedSec >= 2 ? ` (${liveElapsedSec}s)` : ''}
                        </span>
                      </div>
                      {liveSteps.length > 0 && (
                        <details class="activity-box live" open={perfProfile.expandLiveSteps}>
                          <summary class="activity-summary">
                            <span>{tx('agentActivityTitle', { n: liveSteps.length })}</span>
                            <span class="mono" style={{ color: 'var(--accent)' }}>
                              {tx('agentActivityLive')}
                            </span>
                          </summary>
                          <div class="activity-steps">
                            {liveSteps.map((st, idx) => (
                              <div key={idx} class={`activity-step ${st.kind}`}>
                                <span class="mono" style={{ fontSize: '10.5px' }}>
                                  {st.done ? '✓' : '▸'}
                                </span>
                                <span>{st.label}</span>
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                      <RichText
                        text={liveText === '—' ? tx('turnStarting') : liveText}
                      />
                      {showFlushHint && (
                        <div class="muted" style={{ fontSize: '12px', lineHeight: 1.4 }}>
                          {tx('turnWaitingVsCode', { s: liveElapsedSec })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
              <div ref={chatEndRef} />
            </>
          )}
          {showJumpLatest && (
            <button
              type="button"
              class="jump-latest-btn"
              onClick={() => scrollChatToBottom(effectivePerf === 'lite')}
            >
              ↓ {tx('chatScrollLatest')}
            </button>
          )}
        </main>
      )}

      {activeTab === 'files' && (
        <main class="pane stack">
          <div class="row-between">
            <div class="seg-row" role="tablist" aria-label={tx('ariaFilesView')}>
              <button
                class={`seg-btn ${filesMode === 'diffs' ? 'active' : ''}`}
                onClick={() => {
                  setFilesMode('diffs');
                  setOpenFile(null);
                }}
              >
                {tx('filesTabDiffs', { n: diffCount })}
              </button>
              <button
                class={`seg-btn ${filesMode === 'browse' ? 'active' : ''}`}
                onClick={() => {
                  setFilesMode('browse');
                  setOpenDiff(null);
                }}
              >
                {tx('filesTabBrowse')}
              </button>
            </div>
            {status === 'connected' && (
              <button
                class="btn"
                aria-label={tx('ariaRefresh')}
                style={{ height: '32px', padding: '0 10px' }}
                onClick={() => {
                  if (filesMode === 'diffs') void refreshOverview();
                  else if (currentDirUri) void loadDirectory(currentDirUri);
                }}
              >
                <IconRefresh size={14} />
              </button>
            )}
          </div>

          {status !== 'connected' ? (
            <div class="card">
              <p class="muted">{tx('filesConnectHint')}</p>
            </div>
          ) : filesMode === 'diffs' ? (
            openDiff ? renderDiffDetail(openDiff) : renderDiffList()
          ) : !workspaceRootUri ? (
            <div class="card">
              <p class="muted">{tx('filesOpenSessionHint')}</p>
              <button
                class="btn primary"
                onClick={() => void handleNewSession(selectedProvider, selectedModelId)}
              >
                {tx('filesOpenSessionBtn')}
              </button>
            </div>
          ) : openFile ? (
            <div class="stack">
              <div class="row-between">
                <button class="btn" onClick={() => setOpenFile(null)}>
                  <IconChevronLeft size={16} />
                  <span>{tx('filesBack')}</span>
                </button>
                <span class="mono muted">{openFile.name}</span>
              </div>
              {openFile.truncated && (
                <div class="banner-warn">{tx('filesViewTruncated')}</div>
              )}
              <pre class="code-view">{openFile.text}</pre>
            </div>
          ) : (
            <div class="stack">
              <div class="row-between">
                <span class="mono muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {decodeURIComponent(currentDirUri.replace(workspaceRootUri, '/')) || '/'}
                </span>
                {parentDirectoryUri(currentDirUri, workspaceRootUri) && (
                  <button
                    class="btn"
                    style={{ height: '30px', padding: '0 10px' }}
                    onClick={() => {
                      const parent = parentDirectoryUri(currentDirUri, workspaceRootUri);
                      if (parent) void loadDirectory(parent);
                    }}
                  >
                    {tx('filesUp')}
                  </button>
                )}
              </div>
              {filesLoading ? (
                <p class="muted">{tx('filesLoading')}</p>
              ) : entries.length === 0 ? (
                <p class="muted">{tx('filesEmptyDir')}</p>
              ) : (
                <div class="stack" style={{ gap: '4px' }}>
                  {entries.map((entry) => (
                    <button
                      key={entry.name}
                      class="list-row"
                      onClick={() => void handleOpenEntry(entry)}
                    >
                      <span class="list-row-main">
                        {entry.type === 'directory' ? (
                          <IconFolder size={16} />
                        ) : (
                          <IconFile size={16} />
                        )}
                        <span class="list-row-label">{entry.name}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      )}

      {activeTab === 'terminal' && (
        <main class="pane term-pane">
          <div class="row-between">
            <div class="row" style={{ gap: '6px', minWidth: 0 }}>
              <p class="section-label" style={{ whiteSpace: 'nowrap' }}>
                {isLinkedVscTerm ? tx('termVscTitle') : tx('termLocalTitle')}
              </p>
              {isLinkedVscTerm && <span class="sync-badge synced">{tx('termLinkedBadge')}</span>}
              {terminalState && (
                <span
                  class={`status-dot ${terminalRunning ? 'connected' : 'disconnected'}`}
                  title={terminalRunning ? tx('termRunning') : tx('termClosed')}
                />
              )}
            </div>
            {status === 'connected' && (
              <div class="row" style={{ gap: '6px', flexShrink: 0 }}>
                <button
                  class="btn"
                  style={{ height: '30px', padding: '0 9px', fontSize: '11.5px' }}
                  disabled={!terminalUri || !terminalRunning}
                  onClick={handleTerminalInterrupt}
                >
                  Ctrl+C
                </button>
                <button
                  class="btn"
                  style={{ height: '30px', padding: '0 9px', fontSize: '11.5px' }}
                  disabled={!terminalUri}
                  onClick={handleTerminalClear}
                >
                  {tx('termClear')}
                </button>
                <button
                  class="btn"
                  aria-label={tx('ariaReconnectTerminal')}
                  style={{ height: '30px', padding: '0 8px' }}
                  disabled={terminalBusy}
                  onClick={() => void openOrCreateTerminal(!isLinkedVscTerm, terminalMode)}
                >
                  <IconRefresh size={14} />
                </button>
              </div>
            )}
          </div>

          {status !== 'connected' ? (
            <div class="card">
              <p class="muted">{tx('termConnectHint')}</p>
            </div>
          ) : (
            <>
              <div class="row-between" style={{ gap: '8px' }}>
                <div class="stack" style={{ gap: '2px', minWidth: 0, flex: 1 }}>
                  <span class="term-cwd" title={terminalCwd || tx('termCwdTitle')}>
                    {terminalCwd || tx('termResolvingCwd')}
                  </span>
                  <span class="mono muted" style={{ fontSize: '11px' }}>
                    {terminalBusy
                      ? tx('termConnecting')
                      : terminalState
                        ? `${terminalState.title || 'PowerShell'} · ${terminalRunning ? tx('termActive') : tx('termExited', { code: terminalState.lifecycle.status === 'exited' ? (terminalState.lifecycle.exitCode ?? 0) : '' })}`
                        : tx('termNone')}
                  </span>
                </div>
                {vscSyncAgent && (
                  <button
                    class="term-chip"
                    style={{ flexShrink: 0 }}
                    disabled={terminalBusy}
                    onClick={() =>
                      void openOrCreateTerminal(true, isLinkedVscTerm ? 'local' : 'vscode')
                    }
                  >
                    {isLinkedVscTerm ? tx('termUseLocal') : tx('termLinkVsc')}
                  </button>
                )}
              </div>
              {terminalOutput.truncated && (
                <div class="banner-warn">{tx('termTruncated')}</div>
              )}
              <pre ref={termEndRef} class="term-screen">
                {localizeHostText(lang, terminalOutput.text) ||
                  (terminalBusy ? tx('termStarting') : tx('termReadyHint'))}
              </pre>
              <div class="term-quick-row">
                {(termHistory.length > 0 ? termHistory : QUICK_TERM_COMMANDS).map((cmd) => (
                  <button
                    key={cmd}
                    class="term-chip"
                    disabled={!terminalUri || !terminalRunning}
                    onClick={() => runTerminalCommand(cmd)}
                  >
                    {cmd}
                  </button>
                ))}
              </div>
              <form
                class="term-cmd-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  runTerminalCommand(terminalInput);
                }}
              >
                <input
                  class="term-input"
                  type="text"
                  value={terminalInput}
                  enterKeyHint="send"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellcheck={false}
                  disabled={!terminalUri || !terminalRunning}
                  placeholder={terminalRunning ? tx('termCmdPlaceholder') : tx('termCmdDisabled')}
                  onInput={(e) => setTerminalInput((e.currentTarget as HTMLInputElement).value)}
                />
                <button
                  type="submit"
                  class="send-circle"
                  aria-label={tx('ariaRunCommand')}
                  disabled={!terminalUri || !terminalRunning || !terminalInput.trim()}
                >
                  <IconArrowUp size={18} />
                </button>
              </form>
            </>
          )}
        </main>
      )}

      {activeTab === 'agents' && (
        <main class="pane stack">
          <div class="row-between">
            <p class="section-label">{tx('agentsApprovalsSection', { n: pendingApprovals.length })}</p>
            {status === 'connected' && (
              <button
                class="btn"
                aria-label={tx('ariaRefreshAgents')}
                style={{ height: '30px', padding: '0 10px' }}
                onClick={() => void refreshOverview()}
              >
                <IconRefresh size={14} />
              </button>
            )}
          </div>

          {status !== 'connected' ? (
            <div class="card">
              <p class="muted">{tx('agentsConnectHint')}</p>
              <button class="btn primary" onClick={() => setConnSheetOpen(true)}>
                {tx('agentsConfigureConn')}
              </button>
            </div>
          ) : (
            <>
              {pendingApprovals.length === 0 ? (
                <div class="card">
                  <p class="muted">{tx('agentsNoApprovals')}</p>
                </div>
              ) : (
                pendingApprovals.map((item) => (
                  <div key={item.id} class="card" style={{ borderColor: 'rgba(229, 160, 75, 0.45)' }}>
                    <div class="row-between">
                      <strong style={{ fontSize: '13.5px' }}>{tx('agentsWantsToRun')}</strong>
                      <span class={`risk-pill ${item.riskLevel}`}>
                        {item.riskLevel === 'high'
                          ? tx('riskHigh')
                          : item.riskLevel === 'medium'
                            ? tx('riskMedium')
                            : tx('riskLow')}
                      </span>
                    </div>
                    <pre class="approval-cmd">{item.command}</pre>
                    <span class="mono muted" style={{ fontSize: '11px', wordBreak: 'break-all' }}>
                      {item.cwd}
                    </span>
                    {item.reason && <p class="muted">{item.reason}</p>}
                    <label class="field">
                      <input
                        type="text"
                        value={approvalNote[item.id] || ''}
                        placeholder={tx('agentsNotePlaceholder')}
                        onInput={(e) =>
                          setApprovalNote((prev) => ({
                            ...prev,
                            [item.id]: (e.currentTarget as HTMLInputElement).value
                          }))
                        }
                      />
                    </label>
                    <div class="row">
                      <button
                        class="btn approve"
                        style={{ flex: 1 }}
                        disabled={rcBusy}
                        onClick={() => void handleDecideApproval(item.id, true)}
                      >
                        {tx('agentsApprove')}
                      </button>
                      <button
                        class="btn danger"
                        style={{ flex: 1 }}
                        disabled={rcBusy}
                        onClick={() => void handleDecideApproval(item.id, false)}
                      >
                        {tx('agentsReject')}
                      </button>
                    </div>
                  </div>
                ))
              )}

              <div class="card">
                <span class="section-label">{tx('agentsProposeSection')}</span>
                <label class="field">
                  <input
                    type="text"
                    value={proposeCmd}
                    placeholder={tx('agentsProposeCmdPlaceholder')}
                    autoCapitalize="none"
                    autoCorrect="off"
                    onInput={(e) => setProposeCmd((e.currentTarget as HTMLInputElement).value)}
                  />
                </label>
                <div class="row">
                  <input
                    class="term-input"
                    type="text"
                    value={proposeReason}
                    placeholder={tx('agentsProposeReasonPlaceholder')}
                    onInput={(e) => setProposeReason((e.currentTarget as HTMLInputElement).value)}
                  />
                  <button
                    class="btn primary"
                    disabled={rcBusy || !proposeCmd.trim()}
                    onClick={() => void handleProposeCommand()}
                  >
                    {tx('agentsProposeBtn')}
                  </button>
                </div>
              </div>

              {recentApprovals.length > 0 && (
                <>
                  <p class="section-label">{tx('agentsHistorySection')}</p>
                  {recentApprovals.map((item) => (
                    <div key={item.id} class="card" style={{ gap: '6px' }}>
                      <div class="row-between">
                        <span class="mono muted" style={{ fontSize: '11px' }}>
                          {approvalStatusLabel(item.status)}
                          {item.exitCode !== null ? ` · exit ${item.exitCode}` : ''}
                        </span>
                        <span class={`risk-pill ${item.riskLevel}`}>{item.riskLevel}</span>
                      </div>
                      <pre class="approval-cmd" style={{ fontSize: '11.5px', padding: '7px 10px' }}>
                        {item.command}
                      </pre>
                      {item.comment && (
                        <p class="muted">
                          {tx('agentsNotePrefix')}
                          {item.comment}
                        </p>
                      )}
                      {item.output && (
                        <pre class="code-view" style={{ maxHeight: '140px', overflow: 'auto', fontSize: '11px' }}>
                          {item.output}
                        </pre>
                      )}
                    </div>
                  ))}
                </>
              )}

              <p class="section-label">{tx('agentsPlansSection', { n: tasks.length })}</p>
              {tasks.length === 0 ? (
                <div class="card">
                  <p class="muted">{tx('agentsNoTasks')}</p>
                </div>
              ) : (
                tasks.map((task) => {
                  const statusLabel =
                    task.status === 'working'
                      ? tx('taskWorking')
                      : task.status === 'waiting_approval'
                        ? tx('taskWaitingApproval')
                        : task.status === 'waiting_input'
                          ? tx('taskWaitingInput')
                          : task.status === 'done'
                            ? tx('taskDone')
                            : tx('taskError');
                  const barClass =
                    task.status === 'done'
                      ? 'done'
                      : task.status === 'error'
                        ? 'error'
                        : task.status === 'waiting_approval' || task.status === 'waiting_input'
                          ? 'waiting'
                          : '';
                  return (
                    <div key={task.id} class="card">
                      <div class="row-between">
                        <strong style={{ fontSize: '13.5px' }}>{localizeHostText(lang, task.title)}</strong>
                        <span class={`sync-badge ${task.status === 'done' || task.status === 'working' ? 'synced' : ''}`}>
                          {statusLabel}
                        </span>
                      </div>
                      <div class="progress-track">
                        <div
                          class={`progress-fill ${barClass}`}
                          style={{ width: `${Math.max(4, task.progress)}%` }}
                        />
                      </div>
                      {task.detail && <p class="muted">{localizeHostText(lang, task.detail)}</p>}
                      {task.steps.length > 0 && (
                        <div class="step-list">
                          {task.steps.map((s, idx) => (
                            <div key={s.id} class={`step-row ${s.status}`}>
                              <span class="mono" style={{ fontSize: '11px' }}>
                                {s.status === 'done'
                                  ? '✓'
                                  : s.status === 'error'
                                    ? '✕'
                                    : s.status === 'active'
                                      ? '▸'
                                      : `${idx + 1})`}
                              </span>
                              <span>{localizeHostText(lang, s.label)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {task.comments.length > 0 && (
                        <div class="stack" style={{ gap: '4px' }}>
                          {task.comments.map((c) => (
                            <div key={c.id} class="comment-bubble">
                              <strong style={{ color: 'var(--text)' }}>
                                {c.author === 'mobile' ? tx('commentAuthorMobile') : tx('commentAuthorHost')}
                              </strong>
                              {c.text}
                            </div>
                          ))}
                        </div>
                      )}
                      <div class="row">
                        <input
                          class="term-input"
                          type="text"
                          style={{ height: '34px', fontSize: '12.5px' }}
                          value={commentDrafts[task.id] || ''}
                          placeholder={tx('commentPlaceholder')}
                          onInput={(e) =>
                            setCommentDrafts((prev) => ({
                              ...prev,
                              [task.id]: (e.currentTarget as HTMLInputElement).value
                            }))
                          }
                        />
                        <button
                          class="btn"
                          style={{ height: '34px', padding: '0 10px', fontSize: '12px' }}
                          disabled={rcBusy || !(commentDrafts[task.id] || '').trim()}
                          onClick={() => void handleCommentTask(task.id)}
                        >
                          {tx('commentSend')}
                        </button>
                      </div>
                      <label class="check-row" style={{ fontSize: '11.5px' }}>
                        <input
                          type="checkbox"
                          checked={forwardComments}
                          onChange={(e) =>
                            setForwardComments((e.currentTarget as HTMLInputElement).checked)
                          }
                        />
                        <span>{tx('commentForwardCheck')}</span>
                      </label>
                    </div>
                  );
                })
              )}

              <p class="section-label">{tx('agentsConnectedSection', { n: agents.length })}</p>
              {agents.map((agent) => (
                <div key={agent.provider} class="card">
                  <div class="row-between">
                    <strong>{localizeHostText(lang, agent.displayName)}</strong>
                    <span class="mono muted" style={{ fontSize: '11px' }}>
                      {providerBadge(agent.provider, lang)}
                    </span>
                  </div>
                  {agent.description && <p class="muted">{localizeHostText(lang, agent.description)}</p>}
                  <div class="row-between">
                    <span class="mono muted" style={{ fontSize: '11.5px' }}>
                      {agent.models.length}{' '}
                      {agent.models.length === 1 ? tx('modelCountOne') : tx('modelCountMany')}
                    </span>
                    <button
                      class="btn primary"
                      onClick={() => {
                        const defaultModel = agent.models[0]?.id ?? '';
                        setSelectedProvider(agent.provider);
                        setSelectedModelId(defaultModel);
                        void handleNewSession(agent.provider, defaultModel);
                      }}
                    >
                      {tx('agentsStartChat')}
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}
        </main>
      )}

      {activeTab === 'activity' && (
        <main class="pane stack">
          <p class="section-label">{tx('activityPcSection')}</p>
          <div class="card">
            <div class="row-between">
              <div class="row">
                <span class={`status-dot ${status}`} />
                <strong>{statusText}</strong>
              </div>
              <button class="btn" onClick={() => setConnSheetOpen(true)}>
                <IconPlug size={15} />
                <span>{tx('activityAdjust')}</span>
              </button>
            </div>
            <div class="stack" style={{ gap: '6px', fontSize: '13px' }}>
              <div class="row-between">
                <span class="muted">{tx('activityFolder')}</span>
                <span
                  class="mono"
                  style={{ maxWidth: '62%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {workspacePathLabel}
                </span>
              </div>
              <div class="row-between">
                <span class="muted">{tx('activityBridge')}</span>
                <span style={{ color: vscBridgeOnline ? 'var(--ok)' : 'var(--warn)', fontSize: '12px' }}>
                  {status !== 'connected'
                    ? tx('activityOffline')
                    : vscBridgeOnline
                      ? tx('activityBridgeLive')
                      : tx('activityBridgeReload')}
                </span>
              </div>
              <div class="row-between">
                <span class="muted">{tx('activityCurrentModel')}</span>
                <span
                  class="mono"
                  style={{ maxWidth: '62%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {selectedModelId || '—'}
                </span>
              </div>
              <div class="row-between">
                <span class="muted">{tx('langLabel')}</span>
                {renderLangToggle()}
              </div>
              <div class="row-between" style={{ gap: '8px' }}>
                <span class="muted">{tx('perfLabel')}</span>
                <div class="lang-toggle" role="group" aria-label={tx('perfLabel')}>
                  {(['auto', 'lite', 'full'] as PerfMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      class={`lang-btn ${perfMode === mode ? 'active' : ''}`}
                      aria-pressed={perfMode === mode}
                      onClick={() => handleSetPerfMode(mode)}
                    >
                      {mode === 'auto' ? tx('perfAuto') : mode === 'lite' ? tx('perfLite') : tx('perfFull')}
                    </button>
                  ))}
                </div>
              </div>
              <span class="muted" style={{ fontSize: '11.5px', lineHeight: 1.35 }}>
                {effectivePerf === 'lite' ? tx('perfHintLite') : tx('perfHintFull')}
              </span>
            </div>
          </div>

          {agents.length > 0 && (
            <>
              <p class="section-label">{tx('activityModesSection')}</p>
              <div class="card" style={{ gap: '6px' }}>
                {agents.map((a) => (
                  <div key={a.provider} class="list-row" style={{ cursor: 'default', padding: '6px 8px' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '13.5px', fontWeight: 500 }}>
                        {localizeHostText(lang, a.displayName)} ({a.models.length})
                      </div>
                      <div class="muted" style={{ fontSize: '12px' }}>
                        {localizeHostText(lang, a.description)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          <p class="section-label">{tx('activityAlertsSection')}</p>
          <div class="card">
            <label class="check-row">
              <input
                type="checkbox"
                checked={alertsEnabled}
                onChange={() => void handleToggleAlerts()}
              />
              <span>{tx('activityAlertsToggle')}</span>
            </label>
            <div class="row">
              <button
                class="btn"
                style={{ flex: 1, fontSize: '12px' }}
                disabled={status !== 'connected' || rcBusy}
                onClick={() => void handleTestAlert('done')}
              >
                {tx('activityTestDone')}
              </button>
              <button
                class="btn"
                style={{ flex: 1, fontSize: '12px' }}
                disabled={status !== 'connected' || rcBusy}
                onClick={() => void handleTestAlert('needs_help')}
              >
                {tx('activityTestHelp')}
              </button>
            </div>
            <div class="stack" style={{ gap: '6px' }}>
              <span class="muted" style={{ fontSize: '12px' }}>
                {tx('activityNtfyHint')}
                {alertConfig.ntfyConfigured
                  ? tx('activityNtfyActive', { host: alertConfig.ntfyHost })
                  : tx('activityNtfyOff')}
                .
              </span>
              <div class="row">
                <input
                  class="term-input"
                  type="url"
                  style={{ height: '34px', fontSize: '12px' }}
                  value={ntfyInput}
                  placeholder={tx('activityNtfyPlaceholder')}
                  onInput={(e) => setNtfyInput((e.currentTarget as HTMLInputElement).value)}
                />
                <button
                  class="btn"
                  style={{ height: '34px', padding: '0 10px', fontSize: '12px' }}
                  disabled={status !== 'connected' || rcBusy}
                  onClick={() => void handleSaveNtfy()}
                >
                  {ntfyInput.trim() ? tx('activitySave') : tx('activityClear')}
                </button>
              </div>
            </div>
            {alerts.length > 0 && (
              <div class="stack" style={{ gap: '4px', marginTop: '4px' }}>
                {alerts.slice(-5).reverse().map((a) => (
                  <div key={a.id} class="comment-bubble">
                    <strong style={{ color: 'var(--text)' }}>{localizeHostText(lang, a.title)}</strong>
                    <div>{localizeHostText(lang, a.body)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <p class="section-label">{tx('activityQueueSection', { n: queue.length })}</p>
          {queue.length === 0 ? (
            <div class="card">
              <p class="muted">{tx('activityQueueEmpty')}</p>
            </div>
          ) : (
            queue.map((item) => (
              <div key={item.id} class="card">
                <div class="row-between">
                  <span
                    class="mono"
                    style={{
                      color: item.status === 'ESTADO_DESCONOCIDO' ? 'var(--warn)' : 'var(--text-2)'
                    }}
                  >
                    {queueStatusLabel(item.status)}
                  </span>
                  <span class="mono muted">
                    {item.sessionUri ? tx('queueSessionLinked') : tx('queueSessionAny')}
                  </span>
                </div>
                <div style={{ fontSize: '14px', lineHeight: 1.4 }}>{item.text}</div>
                {item.error && <div class="banner-warn">{localizeQueueError(lang, item.error)}</div>}
                <div class="row">
                  {item.status === 'PENDIENTE' && (
                    <button
                      class="btn primary"
                      disabled={status !== 'connected'}
                      onClick={() => {
                        if (!chatUri) {
                          void handleNewSession(selectedProvider, selectedModelId).then((created) => {
                            if (created?.chat) dispatchQueueItem(item, created.chat, selectedModelId);
                          });
                          return;
                        }
                        dispatchQueueItem(item, undefined, selectedModelId);
                      }}
                    >
                      {tx('queueSendNow')}
                    </button>
                  )}
                  {item.status === 'ESTADO_DESCONOCIDO' && (
                    <button
                      class="btn"
                      onClick={() =>
                        updateQueue((prev) =>
                          markPending(prev, item.id, tr(langRef.current, 'queueReviewedReady'))
                        )
                      }
                    >
                      {tx('queueMarkPending')}
                    </button>
                  )}
                  <button
                    class="btn danger"
                    onClick={() => {
                      clearAckTimer(item.id);
                      updateQueue((prev) => removeQueueItem(prev, item.id));
                    }}
                  >
                    {tx('queueDiscard')}
                  </button>
                </div>
              </div>
            ))
          )}
        </main>
      )}

      {activeTab === 'chat' && (
        <div class="composer-wrap">
          {status === 'connected' && pendingApprovals.length > 0 && (() => {
            const first = pendingApprovals[0];
            return (
              <div class="chat-dock inline-approval">
                <div class="row-between" style={{ gap: '6px' }}>
                  <span class={`risk-pill ${first.riskLevel}`}>
                    {first.riskLevel === 'high'
                      ? tx('riskHigh')
                      : first.riskLevel === 'medium'
                        ? tx('riskMedium')
                        : tx('riskLow')}
                  </span>
                  <span class="mono muted" style={{ fontSize: '11px', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {first.command}
                  </span>
                  {pendingApprovals.length > 1 && (
                    <button
                      type="button"
                      class="queue-pill"
                      style={{ height: '24px', fontSize: '11px' }}
                      onClick={() => setActiveTab('agents')}
                    >
                      {tx('chatMoreApprovals', { n: pendingApprovals.length - 1 })}
                    </button>
                  )}
                </div>
                <div class="row" style={{ gap: '6px' }}>
                  <button
                    type="button"
                    class="btn approve"
                    style={{ flex: 1, height: '32px', fontSize: '12.5px' }}
                    disabled={rcBusy}
                    onClick={() => void handleDecideApproval(first.id, true)}
                  >
                    {tx('agentsApprove')}
                  </button>
                  <button
                    type="button"
                    class="btn danger"
                    style={{ flex: 1, height: '32px', fontSize: '12.5px' }}
                    disabled={rcBusy}
                    onClick={() => void handleDecideApproval(first.id, false)}
                  >
                    {tx('agentsReject')}
                  </button>
                </div>
              </div>
            );
          })()}
          {status === 'connected' && pendingApprovals.length === 0 && activeWorkingTask && (
            <button
              type="button"
              class="chat-dock inline-progress"
              onClick={() => setActiveTab('agents')}
            >
              <div class="row-between" style={{ width: '100%' }}>
                <span class="inline-progress-title">
                  {localizeHostText(lang, activeWorkingTask.title)}
                </span>
                <span class="mono muted" style={{ fontSize: '11px', flexShrink: 0 }}>
                  {activeWorkingTask.progress}%
                </span>
              </div>
              <div class="progress-track" style={{ height: '4px' }}>
                <div
                  class={`progress-fill ${activeWorkingTask.status === 'waiting_input' ? 'waiting' : ''}`}
                  style={{ width: `${Math.max(5, activeWorkingTask.progress)}%` }}
                />
              </div>
            </button>
          )}
          <div class="composer">
            <textarea
              rows={2}
              value={draft}
              onInput={(e) => setDraft((e.currentTarget as HTMLTextAreaElement).value)}
              placeholder={
                status === 'connected'
                  ? tx('composerConnectedPlaceholder', { label: currentChipLabel })
                  : tx('composerOfflinePlaceholder')
              }
            />
            <div class="composer-foot">
              <div class="composer-left">
                <button
                  class="provider-select"
                  aria-label={tx('ariaPickModel')}
                  disabled={agents.length === 0}
                  onClick={() => setModelSheetOpen(true)}
                >
                  <span class="provider-select-label">{currentChipLabel}</span>
                  {agents.length > 0 && <IconChevronDown size={13} />}
                </button>
                {status === 'connected' && diffCount > 0 && (
                  <button
                    type="button"
                    class="diff-chip"
                    onClick={() => {
                      setConfirmRejectDiff(null);
                      setDiffSheetOpen(true);
                      void refreshOverview();
                    }}
                  >
                    {tx('chatDiffsChip', { n: diffCount })}
                  </button>
                )}
                {queue.length > 0 && (
                  <button class="queue-pill" onClick={() => setActiveTab('activity')}>
                    {tx('composerQueuePill', { n: queue.length })}
                  </button>
                )}
              </div>

              {activeTurn ? (
                <button class="send-circle stop" aria-label={tx('ariaCancelTask')} onClick={handleCancel}>
                  <IconStop />
                </button>
              ) : (
                <button
                  class="send-circle"
                  aria-label={status === 'connected' ? tx('ariaSendPrompt') : tx('ariaSaveQueue')}
                  disabled={!draft.trim()}
                  onClick={() => void sendPromptText(draft)}
                >
                  <IconArrowUp size={18} />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <nav class="tabbar" aria-label={tx('ariaMainNav')}>
        <button
          class={`tab-btn ${activeTab === 'chat' ? 'active' : ''}`}
          onClick={() => setActiveTab('chat')}
        >
          <IconChat size={19} />
          <span>{tx('tabChat')}</span>
        </button>
        <button
          class={`tab-btn ${activeTab === 'files' ? 'active' : ''}`}
          onClick={() => setActiveTab('files')}
        >
          <IconFolder size={19} />
          <span>{tx('tabFiles')}</span>
        </button>
        <button
          class={`tab-btn ${activeTab === 'terminal' ? 'active' : ''}`}
          onClick={() => setActiveTab('terminal')}
        >
          <IconTerminal size={19} />
          <span>{tx('tabTerminal')}</span>
        </button>
        <button
          class={`tab-btn ${activeTab === 'activity' ? 'active' : ''}`}
          onClick={() => setActiveTab('activity')}
        >
          <IconActivity size={19} />
          <span>{tx('tabActivity')}</span>
          {queue.length > 0 && <span class="tab-badge">{queue.length}</span>}
        </button>
        <button
          class={`tab-btn ${activeTab === 'agents' ? 'active' : ''}`}
          onClick={() => setActiveTab('agents')}
        >
          <IconAgent size={19} />
          <span>{tx('tabAgents')}</span>
          {pendingApprovals.length > 0 && (
            <span class="tab-badge">{pendingApprovals.length}</span>
          )}
        </button>
      </nav>

      {drawerOpen && (
        <div class="backdrop" onClick={() => setDrawerOpen(false)}>
          <aside class="drawer" onClick={(e) => e.stopPropagation()}>
            <div class="row-between">
              <strong>{tx('drawerTitle')}</strong>
              <button class="icon-btn" aria-label={tx('ariaCloseMenu')} onClick={() => setDrawerOpen(false)}>
                <IconClose />
              </button>
            </div>
            <button
              class="btn primary"
              disabled={status !== 'connected'}
              onClick={() => void handleNewSession(selectedProvider, selectedModelId)}
            >
              <IconPlus size={16} />
              <span>{tx('newConversationTitle')}</span>
            </button>
            <div class="drawer-list">
              {sessions.length === 0 ? (
                <p class="muted" style={{ padding: '8px' }}>
                  {status === 'connected' ? tx('drawerEmptyConnected') : tx('drawerEmptyOffline')}
                </p>
              ) : (
                sessions.map((s) => (
                  <button
                    key={s.resource}
                    class={`list-row ${s.resource === selectedSessionUri ? 'active' : ''}`}
                    onClick={() => {
                      setActiveTab('chat');
                      void selectSession(s.resource);
                    }}
                  >
                    <span class="list-row-main">
                      <IconChat size={15} />
                      <span class="list-row-label">{s.title || tx('conversationFallback')}</span>
                    </span>
                    <span class="mono muted" style={{ fontSize: '10.5px' }}>
                      {providerBadge(s.provider, lang)}
                    </span>
                  </button>
                ))
              )}
            </div>
            <div class="row-between" style={{ padding: '0 2px' }}>
              <span class="muted" style={{ fontSize: '12px' }}>{tx('langLabel')}</span>
              {renderLangToggle()}
            </div>
            <button
              class="btn"
              onClick={() => {
                setDrawerOpen(false);
                setConnSheetOpen(true);
              }}
            >
              <IconPlug size={15} />
              <span>
                {tx('drawerConnLabel', {
                  state: status === 'connected' ? tx('drawerConnActive') : tx('drawerConnOffline')
                })}
              </span>
            </button>
          </aside>
        </div>
      )}

      {modelSheetOpen && (
        <div class="backdrop sheet-wrap" onClick={() => setModelSheetOpen(false)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <div class="row-between">
              <strong>{tx('pickerTitle')}</strong>
              <button class="icon-btn" aria-label={tx('ariaClosePicker')} onClick={() => setModelSheetOpen(false)}>
                <IconClose />
              </button>
            </div>
            <label class="field">
              <input
                type="search"
                value={modelQuery}
                onInput={(e) => setModelQuery((e.currentTarget as HTMLInputElement).value)}
                placeholder={tx('pickerSearchPlaceholder')}
              />
            </label>
            <div class="picker-list">
              {pickerGroups.length === 0 ? (
                <p class="muted" style={{ padding: '8px' }}>
                  {tx('pickerNoMatches', { q: modelQuery })}
                </p>
              ) : (
                pickerGroups.map(({ agent, favorites, others }) => (
                  <div key={agent.provider} class="stack" style={{ gap: '4px', marginBottom: '8px' }}>
                    <p class="section-label" style={{ padding: '4px 6px 0' }}>
                      {localizeHostText(lang, agent.displayName).toUpperCase()} ({agent.models.length}) ·{' '}
                      {providerSectionTag(agent.provider, lang)}
                    </p>
                    {favorites.map((m) => {
                      const active =
                        selectedProvider === agent.provider && selectedModelId === m.id;
                      return (
                        <button
                          key={`${agent.provider}:${m.id}`}
                          class={`list-row ${active ? 'active' : ''}`}
                          onClick={() => handlePickModel(agent.provider, m.id)}
                        >
                          <span class="list-row-label">{m.name}</span>
                          <span class="mono muted" style={{ fontSize: '10.5px' }}>
                            {active ? tx('pickerActive') : tx('pickerFav')}
                          </span>
                        </button>
                      );
                    })}
                    {others.map((m) => {
                      const active =
                        selectedProvider === agent.provider && selectedModelId === m.id;
                      return (
                        <button
                          key={`${agent.provider}:${m.id}`}
                          class={`list-row ${active ? 'active' : ''}`}
                          onClick={() => handlePickModel(agent.provider, m.id)}
                        >
                          <span class="list-row-label">{m.name}</span>
                          {active && (
                            <span class="mono muted" style={{ fontSize: '10.5px' }}>
                              {tx('pickerActive')}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {diffSheetOpen && (
        <div class="backdrop sheet-wrap" onClick={() => setDiffSheetOpen(false)}>
          <div class="sheet" style={{ maxHeight: '82vh', display: 'flex', flexDirection: 'column', gap: '10px' }} onClick={(e) => e.stopPropagation()}>
            <div class="row-between">
              <strong>{tx('chatDiffSheetTitle', { n: diffCount })}</strong>
              <div class="row" style={{ gap: '6px' }}>
                <button
                  type="button"
                  class="btn"
                  style={{ height: '30px', padding: '0 9px', fontSize: '12px' }}
                  onClick={() => {
                    setDiffSheetOpen(false);
                    setFilesMode('browse');
                    setActiveTab('files');
                  }}
                >
                  {tx('chatAllFilesLink')}
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  aria-label={tx('chatClose')}
                  onClick={() => setDiffSheetOpen(false)}
                >
                  <IconClose />
                </button>
              </div>
            </div>
            <div style={{ overflowY: 'auto' }}>
              {openDiff ? renderDiffDetail(openDiff) : renderDiffList()}
            </div>
          </div>
        </div>
      )}

      {connSheetOpen && (
        <div class="backdrop sheet-wrap" onClick={() => setConnSheetOpen(false)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <div class="row-between">
              <strong>{tx('connSheetTitle')}</strong>
              <button class="icon-btn" aria-label={tx('ariaCloseConn')} onClick={() => setConnSheetOpen(false)}>
                <IconClose />
              </button>
            </div>
            {renderConnectForm()}
            <p class="muted">
              {tx('connSheetHintPrefix')}
              <span class="mono">.vsc-bridge/host-auth.json</span>
              {tx('connSheetHintMid')}
              <span class="mono">npm run host -- --rotate-key</span>.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
