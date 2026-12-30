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
  requestCommandApproval,
  sendTerminalInput,
  sendTurn,
  splitWsUrlToken,
  triggerTestAlert,
  updateAlertConfig,
  watchChannel,
  type AhpConnection,
  type CommandApprovalItem,
  type DiffFileEntry,
  type HostAgentInfo,
  type HostAlertConfig,
  type HostAlertItem,
  type TaskPlanItem
} from './client.js';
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
const ALERTS_ENABLED_KEY = 'vsc-mobile-ahp.alerts-enabled.v1';
const QUICK_TERM_COMMANDS = ['pwd', 'dir', 'git status', 'cd ..'];

const STARTER_PROMPTS = [
  'Revisa el estado general del proyecto y dime qué archivos conviene mejorar.',
  'Explica brevemente qué hace este repositorio y cómo arrancarlo.',
  'Busca posibles errores o riesgos en el código actual.'
];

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
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={`${keyPrefix}-${idx}`}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={`${keyPrefix}-${idx}`}>{part.slice(1, -1)}</code>;
    }
    return part;
  });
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
        return lines.map((line, lIdx) => {
          const trimmed = line.trim();
          if (!trimmed) return null;
          if (trimmed.startsWith('> ')) {
            return (
              <blockquote key={`q-${sIdx}-${lIdx}`}>
                {renderInline(trimmed.slice(2), `q-${sIdx}-${lIdx}`)}
              </blockquote>
            );
          }
          const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
          if (headingMatch) {
            return (
              <h4 key={`h-${sIdx}-${lIdx}`} class="md-h">
                {renderInline(headingMatch[1], `h-${sIdx}-${lIdx}`)}
              </h4>
            );
          }
          if (trimmed.startsWith('- ')) {
            return (
              <div key={`li-${sIdx}-${lIdx}`} class="md-li">
                · {renderInline(trimmed.slice(2), `li-${sIdx}-${lIdx}`)}
              </div>
            );
          }
          return <p key={`p-${sIdx}-${lIdx}`}>{renderInline(line, `p-${sIdx}-${lIdx}`)}</p>;
        });
      })}
    </div>
  );
}

function providerShortLabel(provider: string, agents: HostAgentInfo[]): string {
  if (provider === 'vscode-chat') return 'VS Code';
  if (provider === 'agente-vsc') return 'VSC · Cola';
  if (provider === 'freellmapi') return 'FreeLLMAPI (directo)';
  if (provider === 'local-echo') return 'Eco local';
  const found = agents.find((a) => a.provider === provider);
  return found ? found.displayName : provider;
}

function providerSectionTag(provider: string): string {
  if (provider === 'vscode-chat') return 'SINCRONIZADO · MISMO CHAT';
  if (provider === 'agente-vsc') return 'COLA DE TAREAS VSC';
  if (provider === 'freellmapi' || provider === 'openai-compatible') return 'SOLO MÓVIL · SIN VS CODE';
  return 'DEV';
}

function isDirectLlmProvider(provider: string): boolean {
  return provider === 'freellmapi' || provider === 'openai-compatible';
}

function providerBadge(provider: string): string {
  if (provider === 'freellmapi' || provider === 'openai-compatible') return 'LLM';
  if (provider === 'agente-vsc') return 'COLA';
  if (provider === 'vscode-chat') return 'VSC';
  return 'DEV';
}

export function App() {
  const initialRemember = readStorage(REMEMBER_KEY) !== 'false';
  const initialModel = readSavedModel();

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
  } | null>(null);
  const [approvals, setApprovals] = useState<CommandApprovalItem[]>([]);
  const [tasks, setTasks] = useState<TaskPlanItem[]>([]);
  const [alerts, setAlerts] = useState<HostAlertItem[]>([]);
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
  const chatEndRef = useRef<HTMLDivElement | null>(null);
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
        markAllSendingUnknown(prev, 'Conexión cerrada antes de confirmar el envío.')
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
    if (activeTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [chatState?.turns.length, chatState?.activeTurn?.responseParts.length, activeTab]);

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
      setErrorMsg(err instanceof Error ? err.message : 'URL WebSocket inválida.');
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
      setConnInfo(formatVscVersionLabel(conn.vscodeVersion, conn.protocolVersion));
      setConnSheetOpen(false);

      void (async () => {
        for await (const state of conn.client.stateChanges()) {
          if (connRef.current !== conn) break;
          if (state.status === 'closed' && state.reason.type === 'transport') {
            await disconnect('error', `Conexión perdida: ${state.reason.error.message}`);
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
                  markPending(prev, match.id, `Rechazado por el host: ${rejectionReason}`)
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
              setErrorMsg('La sesión activa fue eliminada en el host.');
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
        await selectSession(list[0].resource);
      } else if (conn.agents.some((a) => a.provider === 'vscode-chat')) {
        // Automatically attach to the single synced VS Code chat conversation.
        const vscAgent = conn.agents.find((a) => a.provider === 'vscode-chat');
        const initialVscModel =
          vscAgent?.models.find((m) => m.id === saved.modelId)?.id ?? vscAgent?.models[0]?.id;
        await handleNewSession('vscode-chat', initialVscModel);
      } else {
        setSelectedSessionUri('');
        selectedSessionUriRef.current = '';
      }
    } catch (err) {
      if (connectAttemptRef.current !== attempt) return;
      setStatus('error');
      setErrorMsg(
        err instanceof Error
          ? `No se pudo conectar: ${err.message}`
          : 'No se pudo conectar al host AHP.'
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
    modelOverride?: string
  ): Promise<{ uri: URI; chat: URI | null } | null> => {
    const conn = connRef.current;
    if (!conn) return null;
    const provider = providerOverride || selectedProvider || conn.providers[0];
    setErrorMsg('');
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
              title: 'Nueva conversación',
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
      setErrorMsg('Sin conexión: el prompt queda en cola PENDIENTE.');
      return;
    }
    if (
      !targetChat ||
      (item.sessionUri !== null && item.sessionUri !== selectedSessionUriRef.current && !overrideChatUri)
    ) {
      setErrorMsg('Abre la sesión correspondiente antes de enviar este prompt en cola.');
      return;
    }
    const transition = transitionToSending(queueRef.current, item.id);
    if (!transition.allowed) return;
    updateQueue(() => transition.items);
    setErrorMsg('');

    const timer = setTimeout(() => {
      updateQueue((prev) =>
        markUnknown(prev, item.id, 'Sin ACK del host en 8 s. Revisa el chat antes de reenviar.')
      );
      ackTimersRef.current.delete(item.id);
    }, 8_000);
    ackTimersRef.current.set(item.id, timer);

    try {
      sendTurn(conn.client, targetChat, item.clientRequestId, item.text, modelIdOverride ?? selectedModelId);
    } catch (err) {
      clearAckTimer(item.id);
      updateQueue((prev) =>
        markUnknown(prev, item.id, err instanceof Error ? err.message : 'Fallo al enviar.')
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
        setErrorMsg(queued.error || 'Prompt inválido.');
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
      setErrorMsg(result.error || 'Prompt inválido.');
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
      setErrorMsg('No hay proveedor de VS Code activo en el host.');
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
      setErrorMsg(queued.error || 'Prompt inválido.');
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

  const refreshOverview = async () => {
    const creds = activeCredsRef.current;
    if (!creds.url || !creds.token) return;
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
    }
  };

  useEffect(() => {
    if (status !== 'connected') return;
    void refreshOverview();
    const timer = setInterval(() => void refreshOverview(), 3_500);
    return () => clearInterval(timer);
  }, [status]);

  const handleOpenDiffFile = async (entry: DiffFileEntry) => {
    if (entry.blocked) {
      setErrorMsg(`Diff bloqueado por seguridad: ${entry.path}`);
      return;
    }
    const creds = activeCredsRef.current;
    if (!creds.url) return;
    setFilesLoading(true);
    setErrorMsg('');
    try {
      const res = await fetchFileDiff(creds.url, creds.token, entry.path);
      setOpenDiff({ path: res.path, diff: res.diff, truncated: res.truncated });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setFilesLoading(false);
    }
  };

  const handleAskDiffAdjustment = (relPath: string) => {
    setOpenDiff(null);
    setDraft(`Revisa los cambios en ${relPath} y dime si conviene ajustar algo o si está listo.`);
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
        reason: proposeReason.trim() || 'Propuesto desde el móvil para aprobación manual',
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
        setErrorMsg('Comentario guardado en el plan (el puente VS Code no respondió para reenviarlo).');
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
        setErrorMsg('Permiso de notificaciones denegado. Actívalo en Ajustes de Android.');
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
  const currentAgent = agents.find((a) => a.provider === selectedProvider);
  const currentChipLabel =
    status !== 'connected'
      ? 'Offline'
      : isDirectLlmProvider(selectedProvider)
        ? `Solo móvil · ${selectedModelId || currentAgent?.displayName || 'FreeLLMAPI'}`
        : selectedProvider === 'vscode-chat'
          ? `VSC · ${selectedModelId || 'chat'}`
          : providerShortLabel(selectedProvider, agents);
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
  const workspacePathLabel = extractTerminalCwd('', workspaceRootUri) || 'Sin carpeta';
  const pendingApprovals = approvals.filter((a) => a.status === 'pending');
  const recentApprovals = approvals.filter((a) => a.status !== 'pending').slice(0, 6);
  const diffCount = diffFiles.length;

  const statusText =
    status === 'connected'
      ? connInfo || 'Conectado'
      : status === 'connecting'
        ? 'Conectando…'
        : status === 'error'
          ? 'Error'
          : 'Conectar PC';

  const renderConnectForm = () => (
    <div class="stack">
      <label class="field">
        URL del host (USB adb reverse)
        <input
          type="url"
          value={wsUrl}
          onInput={(e) => setWsUrl((e.currentTarget as HTMLInputElement).value)}
          placeholder="ws://127.0.0.1:8765"
        />
      </label>
      <label class="field">
        Clave fija del PC (como AnyDesk)
        <input
          type="password"
          value={token}
          onInput={(e) => setToken((e.currentTarget as HTMLInputElement).value)}
          placeholder="Pega tu clave fija"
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
        <span>Recordar este dispositivo (auto-conectar al abrir)</span>
      </label>
      <div class="row">
        <button
          class="btn primary"
          style={{ flex: 1 }}
          disabled={status === 'connecting'}
          onClick={() => void handleConnect()}
        >
          {status === 'connecting' ? 'Conectando…' : 'Conectar'}
        </button>
        {status === 'connected' && (
          <button class="btn danger" onClick={() => void disconnect('disconnected')}>
            Desconectar
          </button>
        )}
      </div>
      {readStorage(SAVED_TOKEN_KEY) && (
        <button class="btn danger" onClick={() => void handleForgetKey()}>
          Olvidar clave guardada
        </button>
      )}
    </div>
  );

  return (
    <div class="app-shell">
      <header class="topbar">
        <button
          class="icon-btn"
          aria-label="Abrir conversaciones"
          onClick={() => setDrawerOpen(true)}
        >
          <IconMenu />
        </button>

        <button
          class="env-pill"
          aria-label="Estado de conexión"
          onClick={() => setConnSheetOpen(true)}
        >
          <span class={`status-dot ${status}`} />
          <span class="env-pill-text">{statusText}</span>
        </button>

        <button
          class="icon-btn"
          aria-label="Nueva conversación"
          disabled={status !== 'connected'}
          onClick={() => void handleNewSession(selectedProvider, selectedModelId)}
        >
          <IconPlus />
        </button>
      </header>

      {errorMsg && (
        <div class="banner-err">
          <span>{errorMsg}</span>
          <button class="icon-btn" aria-label="Cerrar aviso" onClick={() => setErrorMsg('')}>
            <IconClose size={15} />
          </button>
        </div>
      )}

      {status === 'connected' && activeTab !== 'agents' && pendingApprovals.length > 0 && (
        <button class="banner-action" onClick={() => setActiveTab('agents')}>
          <span>
            ⚠️ {pendingApprovals.length}{' '}
            {pendingApprovals.length === 1 ? 'comando esperando aprobación' : 'comandos esperando aprobación'}
          </span>
          <strong class="mono" style={{ fontSize: '11.5px' }}>
            Revisar →
          </strong>
        </button>
      )}

      {activeTab === 'chat' && (
        <main class="pane chat-pane">
          {status !== 'connected' ? (
            <div class="empty-center">
              <h1 class="empty-title">VSC Mobile</h1>
              <p class="empty-sub">
                Conecta tu teléfono con tu PC por USB (<code class="mono">adb reverse</code>) con
                tu clave fija. Una vez guardada, entrará directo al abrir la app.
              </p>
              <div class="card">{renderConnectForm()}</div>
            </div>
          ) : !chatState || (chatState.turns.length === 0 && !activeTurn) ? (
            <div class="empty-center">
              <h1 class="empty-title">
                {isDirectLlmProvider(selectedProvider)
                  ? 'Solo móvil (sin VS Code)'
                  : selectedProvider === 'vscode-chat'
                    ? 'Chat sincronizado con VS Code'
                    : 'Cola de tareas para VS Code'}
              </h1>
              <p class="empty-sub">
                Activo: <span class="mono">{currentChipLabel}</span>.{' '}
                {isDirectLlmProvider(selectedProvider)
                  ? 'Responde FreeLLMAPI solo en el teléfono. Cambia a VS Code abajo para compartir el mismo chat.'
                  : selectedProvider === 'vscode-chat'
                    ? 'Todos los mensajes siguen en la misma conversación de VS Code y el modelo se sincroniza en ambos lados.'
                    : 'Envía tareas a la cola global de VS Code (hermes.agente-vsc) y devuelve el resultado.'}
              </p>
              <div class="chip-list">
                {STARTER_PROMPTS.map((prompt) => (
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
              {chatState.turns.map((turn) => {
                const sync = extractSyncMeta(turn.responseParts as readonly { _meta?: Record<string, unknown> }[]);
                const badgeLabel = sync.syncedVsCode
                  ? sync.origin === 'pc'
                    ? 'Desde VS Code (PC)'
                    : 'En ambos · VS Code'
                  : sync.origin === 'direct'
                    ? 'Solo móvil'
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
                          <span style={{ color: 'var(--warn)' }}>· Cancelado</span>
                        )}
                      </div>
                      <RichText text={extractTurnText(turn.responseParts)} />
                      {!sync.syncedVsCode &&
                        isDirectLlmProvider(selectedProvider) &&
                        agents.some((a) => a.provider === 'vscode-chat' || a.provider === 'agente-vsc') && (
                          <div class="turn-actions">
                            <button
                              class="turn-action-btn"
                              onClick={() => void handleForwardToVsc(turn.message.text)}
                            >
                              Enviar a VS Code
                            </button>
                          </div>
                        )}
                    </div>
                  </div>
                );
              })}
              {activeTurn && (
                <div class="turn-group">
                  <div class="user-bubble">{activeTurn.message.text}</div>
                  <div class="agent-turn">
                    <div class="streaming-bar">
                      <span class="status-dot connecting" />
                      <span>{activeTurn.message.model?.id || currentChipLabel} · respondiendo</span>
                    </div>
                    <RichText
                      text={
                        extractTurnText(activeTurn.responseParts) === '—'
                          ? 'Iniciando…'
                          : extractTurnText(activeTurn.responseParts)
                      }
                    />
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </>
          )}
        </main>
      )}

      {activeTab === 'files' && (
        <main class="pane stack">
          <div class="row-between">
            <div class="seg-row" role="tablist" aria-label="Vista de archivos">
              <button
                class={`seg-btn ${filesMode === 'diffs' ? 'active' : ''}`}
                onClick={() => {
                  setFilesMode('diffs');
                  setOpenFile(null);
                }}
              >
                Cambios ({diffCount})
              </button>
              <button
                class={`seg-btn ${filesMode === 'browse' ? 'active' : ''}`}
                onClick={() => {
                  setFilesMode('browse');
                  setOpenDiff(null);
                }}
              >
                Explorar
              </button>
            </div>
            {status === 'connected' && (
              <button
                class="btn"
                aria-label="Refrescar"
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
              <p class="muted">Conéctate a tu PC para revisar cambios (diffs) y explorar el repositorio.</p>
            </div>
          ) : filesMode === 'diffs' ? (
            openDiff ? (
              <div class="stack">
                <div class="row-between">
                  <button class="btn" onClick={() => setOpenDiff(null)}>
                    <IconChevronLeft size={16} />
                    <span>Volver</span>
                  </button>
                  <button class="btn primary" onClick={() => handleAskDiffAdjustment(openDiff.path)}>
                    Pedir ajuste
                  </button>
                </div>
                <span class="mono muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {openDiff.path}
                </span>
                {openDiff.truncated && (
                  <div class="banner-warn">Diff truncado a 64 KB para ahorrar memoria móvil.</div>
                )}
                <div class="diff-box">
                  {openDiff.diff.split(/\r?\n/).map((line, i) => {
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
              </div>
            ) : diffError ? (
              <div class="card">
                <p class="muted">{diffError}</p>
              </div>
            ) : diffFiles.length === 0 ? (
              <div class="card">
                <p class="muted">Sin cambios pendientes en Git. El árbol de trabajo está limpio.</p>
              </div>
            ) : (
              <div class="stack" style={{ gap: '6px' }}>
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
                      <span class="risk-pill high">BLOQ</span>
                    ) : (
                      <span class="row" style={{ gap: '5px', flexShrink: 0 }}>
                        {entry.additions > 0 && <span class="diff-stat-add">+{entry.additions}</span>}
                        {entry.deletions > 0 && <span class="diff-stat-del">-{entry.deletions}</span>}
                        {entry.untracked && <span class="mono muted" style={{ fontSize: '10.5px' }}>nuevo</span>}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )
          ) : !workspaceRootUri ? (
            <div class="card">
              <p class="muted">
                Abre o crea una conversación para enlazar el directorio de trabajo.
              </p>
              <button
                class="btn primary"
                onClick={() => void handleNewSession(selectedProvider, selectedModelId)}
              >
                Abrir conversación
              </button>
            </div>
          ) : openFile ? (
            <div class="stack">
              <div class="row-between">
                <button class="btn" onClick={() => setOpenFile(null)}>
                  <IconChevronLeft size={16} />
                  <span>Volver</span>
                </button>
                <span class="mono muted">{openFile.name}</span>
              </div>
              {openFile.truncated && (
                <div class="banner-warn">Vista truncada a 64 KB para ahorrar memoria móvil.</div>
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
                    Subir
                  </button>
                )}
              </div>
              {filesLoading ? (
                <p class="muted">Cargando…</p>
              ) : entries.length === 0 ? (
                <p class="muted">Carpeta vacía.</p>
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
                {isLinkedVscTerm ? 'TERMINAL VSC' : 'TERMINAL LOCAL'}
              </p>
              {isLinkedVscTerm && <span class="sync-badge synced">Enlazada</span>}
              {terminalState && (
                <span
                  class={`status-dot ${terminalRunning ? 'connected' : 'disconnected'}`}
                  title={terminalRunning ? 'Ejecutando' : 'Cerrada'}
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
                  Limpiar
                </button>
                <button
                  class="btn"
                  aria-label="Reconectar o reiniciar terminal"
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
              <p class="muted">Conéctate a tu PC para abrir una terminal real (enlazada con VS Code o PowerShell local).</p>
            </div>
          ) : (
            <>
              <div class="row-between" style={{ gap: '8px' }}>
                <div class="stack" style={{ gap: '2px', minWidth: 0, flex: 1 }}>
                  <span class="term-cwd" title={terminalCwd || 'Carpeta actual'}>
                    {terminalCwd || 'Resolviendo carpeta…'}
                  </span>
                  <span class="mono muted" style={{ fontSize: '11px' }}>
                    {terminalBusy
                      ? 'Conectando terminal…'
                      : terminalState
                        ? `${terminalState.title || 'PowerShell'} · ${terminalRunning ? 'activa' : `salió (${terminalState.lifecycle.status === 'exited' ? (terminalState.lifecycle.exitCode ?? 0) : ''})`}`
                        : 'Sin terminal activa'}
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
                    {isLinkedVscTerm ? 'Usar Local' : 'Enlazar VSC'}
                  </button>
                )}
              </div>
              {terminalOutput.truncated && (
                <div class="banner-warn">Mostrando los últimos 60 KB de salida.</div>
              )}
              <pre ref={termEndRef} class="term-screen">
                {terminalOutput.text ||
                  (terminalBusy
                    ? 'Iniciando terminal…'
                    : 'Terminal lista. Escribe un comando abajo (ej. pwd, dir, git status).')}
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
                  placeholder={terminalRunning ? 'Comando PowerShell…' : 'Reinicia la terminal para escribir'}
                  onInput={(e) => setTerminalInput((e.currentTarget as HTMLInputElement).value)}
                />
                <button
                  type="submit"
                  class="send-circle"
                  aria-label="Ejecutar comando"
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
            <p class="section-label">APROBACIONES ({pendingApprovals.length})</p>
            {status === 'connected' && (
              <button
                class="btn"
                aria-label="Refrescar agentes"
                style={{ height: '30px', padding: '0 10px' }}
                onClick={() => void refreshOverview()}
              >
                <IconRefresh size={14} />
              </button>
            )}
          </div>

          {status !== 'connected' ? (
            <div class="card">
              <p class="muted">
                Conéctate a tu PC para aprobar comandos, comentar planes y seguir el avance en vivo.
              </p>
              <button class="btn primary" onClick={() => setConnSheetOpen(true)}>
                Configurar conexión
              </button>
            </div>
          ) : (
            <>
              {pendingApprovals.length === 0 ? (
                <div class="card">
                  <p class="muted">
                    El agente propone, tú apruebas. No hay comandos pendientes ahora.
                  </p>
                </div>
              ) : (
                pendingApprovals.map((item) => (
                  <div key={item.id} class="card" style={{ borderColor: 'rgba(229, 160, 75, 0.45)' }}>
                    <div class="row-between">
                      <strong style={{ fontSize: '13.5px' }}>Quiere ejecutar</strong>
                      <span class={`risk-pill ${item.riskLevel}`}>
                        {item.riskLevel === 'high'
                          ? 'RIESGO ALTO'
                          : item.riskLevel === 'medium'
                            ? 'RIESGO MEDIO'
                            : 'RIESGO BAJO'}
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
                        placeholder="Nota opcional (ej. primero las pruebas)…"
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
                        ✓ Aprobar
                      </button>
                      <button
                        class="btn danger"
                        style={{ flex: 1 }}
                        disabled={rcBusy}
                        onClick={() => void handleDecideApproval(item.id, false)}
                      >
                        Rechazar
                      </button>
                    </div>
                  </div>
                ))
              )}

              <div class="card">
                <span class="section-label">PROPONER COMANDO CON APROBACIÓN</span>
                <label class="field">
                  <input
                    type="text"
                    value={proposeCmd}
                    placeholder="ej. git status  o  npm run typecheck"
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
                    placeholder="Motivo (opcional)"
                    onInput={(e) => setProposeReason((e.currentTarget as HTMLInputElement).value)}
                  />
                  <button
                    class="btn primary"
                    disabled={rcBusy || !proposeCmd.trim()}
                    onClick={() => void handleProposeCommand()}
                  >
                    Proponer
                  </button>
                </div>
              </div>

              {recentApprovals.length > 0 && (
                <>
                  <p class="section-label">HISTORIAL DE APROBACIONES</p>
                  {recentApprovals.map((item) => (
                    <div key={item.id} class="card" style={{ gap: '6px' }}>
                      <div class="row-between">
                        <span class="mono muted" style={{ fontSize: '11px' }}>
                          {item.status.toUpperCase()}
                          {item.exitCode !== null ? ` · exit ${item.exitCode}` : ''}
                        </span>
                        <span class={`risk-pill ${item.riskLevel}`}>{item.riskLevel}</span>
                      </div>
                      <pre class="approval-cmd" style={{ fontSize: '11.5px', padding: '7px 10px' }}>
                        {item.command}
                      </pre>
                      {item.comment && <p class="muted">Nota: {item.comment}</p>}
                      {item.output && (
                        <pre class="code-view" style={{ maxHeight: '140px', overflow: 'auto', fontSize: '11px' }}>
                          {item.output}
                        </pre>
                      )}
                    </div>
                  ))}
                </>
              )}

              <p class="section-label">AVANCE EN VIVO Y PLANES ({tasks.length})</p>
              {tasks.length === 0 ? (
                <div class="card">
                  <p class="muted">
                    Aquí verás en vivo cada tarea, barra de progreso y plan de pasos para comentar.
                  </p>
                </div>
              ) : (
                tasks.map((task) => {
                  const statusLabel =
                    task.status === 'working'
                      ? 'EN VIVO'
                      : task.status === 'waiting_approval'
                        ? 'ESPERANDO APROBACIÓN'
                        : task.status === 'waiting_input'
                          ? 'REVISAR PLAN'
                          : task.status === 'done'
                            ? 'TERMINADO'
                            : 'ERROR';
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
                        <strong style={{ fontSize: '13.5px' }}>{task.title}</strong>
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
                      {task.detail && <p class="muted">{task.detail}</p>}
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
                              <span>{s.label}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {task.comments.length > 0 && (
                        <div class="stack" style={{ gap: '4px' }}>
                          {task.comments.map((c) => (
                            <div key={c.id} class="comment-bubble">
                              <strong style={{ color: 'var(--text)' }}>
                                {c.author === 'mobile' ? 'Yo: ' : 'PC: '}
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
                          placeholder='Comentar plan (ej. "primero las pruebas")'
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
                          Enviar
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
                        <span>Enviar comentario también al chat de VS Code</span>
                      </label>
                    </div>
                  );
                })
              )}

              <p class="section-label">AGENTES CONECTADOS ({agents.length})</p>
              {agents.map((agent) => (
                <div key={agent.provider} class="card">
                  <div class="row-between">
                    <strong>{agent.displayName}</strong>
                    <span class="mono muted" style={{ fontSize: '11px' }}>
                      {providerBadge(agent.provider)}
                    </span>
                  </div>
                  {agent.description && <p class="muted">{agent.description}</p>}
                  <div class="row-between">
                    <span class="mono muted" style={{ fontSize: '11.5px' }}>
                      {agent.models.length} {agent.models.length === 1 ? 'modelo' : 'modelos'}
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
                      Iniciar chat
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
          <p class="section-label">ESTADO DEL EQUIPO</p>
          <div class="card">
            <div class="row-between">
              <div class="row">
                <span class={`status-dot ${status}`} />
                <strong>{statusText}</strong>
              </div>
              <button class="btn" onClick={() => setConnSheetOpen(true)}>
                <IconPlug size={15} />
                <span>Ajustar</span>
              </button>
            </div>
            <div class="stack" style={{ gap: '6px', fontSize: '13px' }}>
              <div class="row-between">
                <span class="muted">Carpeta activa</span>
                <span
                  class="mono"
                  style={{ maxWidth: '62%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {workspacePathLabel}
                </span>
              </div>
              <div class="row-between">
                <span class="muted">Puente VS Code</span>
                <span style={{ color: vscBridgeOnline ? 'var(--ok)' : 'var(--warn)', fontSize: '12px' }}>
                  {status !== 'connected'
                    ? 'Sin conexión'
                    : vscBridgeOnline
                      ? 'En vivo (2 vías)'
                      : 'Recarga VS Code'}
                </span>
              </div>
              <div class="row-between">
                <span class="muted">Modelo actual</span>
                <span
                  class="mono"
                  style={{ maxWidth: '62%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {selectedModelId || '—'}
                </span>
              </div>
            </div>
          </div>

          {agents.length > 0 && (
            <>
              <p class="section-label">MODOS DE CONEXIÓN</p>
              <div class="card" style={{ gap: '6px' }}>
                {agents.map((a) => (
                  <div key={a.provider} class="list-row" style={{ cursor: 'default', padding: '6px 8px' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '13.5px', fontWeight: 500 }}>
                        {a.displayName} ({a.models.length})
                      </div>
                      <div class="muted" style={{ fontSize: '12px' }}>
                        {a.description}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          <p class="section-label">ALERTAS (SOLO CUANDO IMPORTA)</p>
          <div class="card">
            <label class="check-row">
              <input
                type="checkbox"
                checked={alertsEnabled}
                onChange={() => void handleToggleAlerts()}
              />
              <span>Avisar cuando una tarea termina o necesita mi ayuda</span>
            </label>
            <div class="row">
              <button
                class="btn"
                style={{ flex: 1, fontSize: '12px' }}
                disabled={status !== 'connected' || rcBusy}
                onClick={() => void handleTestAlert('done')}
              >
                Probar: Terminada
              </button>
              <button
                class="btn"
                style={{ flex: 1, fontSize: '12px' }}
                disabled={status !== 'connected' || rcBusy}
                onClick={() => void handleTestAlert('needs_help')}
              >
                Probar: Ayuda
              </button>
            </div>
            <div class="stack" style={{ gap: '6px' }}>
              <span class="muted" style={{ fontSize: '12px' }}>
                Push opcional con pantalla apagada vía <span class="mono">ntfy</span> ($0, sin Firebase):{' '}
                {alertConfig.ntfyConfigured ? `activo (${alertConfig.ntfyHost})` : 'desactivado'}.
              </span>
              <div class="row">
                <input
                  class="term-input"
                  type="url"
                  style={{ height: '34px', fontSize: '12px' }}
                  value={ntfyInput}
                  placeholder="https://ntfy.sh/tu-topic-privado"
                  onInput={(e) => setNtfyInput((e.currentTarget as HTMLInputElement).value)}
                />
                <button
                  class="btn"
                  style={{ height: '34px', padding: '0 10px', fontSize: '12px' }}
                  disabled={status !== 'connected' || rcBusy}
                  onClick={() => void handleSaveNtfy()}
                >
                  {ntfyInput.trim() ? 'Guardar' : 'Limpiar'}
                </button>
              </div>
            </div>
            {alerts.length > 0 && (
              <div class="stack" style={{ gap: '4px', marginTop: '4px' }}>
                {alerts.slice(-5).reverse().map((a) => (
                  <div key={a.id} class="comment-bubble">
                    <strong style={{ color: 'var(--text)' }}>{a.title}</strong>
                    <div>{a.body}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <p class="section-label">COLA SIN CONEXIÓN ({queue.length})</p>
          {queue.length === 0 ? (
            <div class="card">
              <p class="muted">
                Aquí solo aparecen los mensajes que escribas cuando se corte la conexión con tu PC,
                para que los envíes manualmente al reconectar sin perderlos ni duplicarlos.
              </p>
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
                    {item.status}
                  </span>
                  <span class="mono muted">
                    {item.sessionUri ? 'Sesión vinculada' : 'Cualquier sesión'}
                  </span>
                </div>
                <div style={{ fontSize: '14px', lineHeight: 1.4 }}>{item.text}</div>
                {item.error && <div class="banner-warn">{item.error}</div>}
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
                      Enviar ahora
                    </button>
                  )}
                  {item.status === 'ESTADO_DESCONOCIDO' && (
                    <button
                      class="btn"
                      onClick={() =>
                        updateQueue((prev) =>
                          markPending(prev, item.id, 'Revisado. Listo para reenviar.')
                        )
                      }
                    >
                      Marcar pendiente
                    </button>
                  )}
                  <button
                    class="btn danger"
                    onClick={() => {
                      clearAckTimer(item.id);
                      updateQueue((prev) => removeQueueItem(prev, item.id));
                    }}
                  >
                    Descartar
                  </button>
                </div>
              </div>
            ))
          )}
        </main>
      )}

      {activeTab === 'chat' && (
        <div class="composer-wrap">
          <div class="composer">
            <textarea
              rows={2}
              value={draft}
              onInput={(e) => setDraft((e.currentTarget as HTMLTextAreaElement).value)}
              placeholder={
                status === 'connected'
                  ? `Mensaje para ${currentChipLabel}…`
                  : 'Sin conexión: se guardará en cola PENDIENTE…'
              }
            />
            <div class="composer-foot">
              <div class="composer-left">
                <button
                  class="provider-select"
                  aria-label="Elegir modelo o agente"
                  disabled={agents.length === 0}
                  onClick={() => setModelSheetOpen(true)}
                >
                  <span class="provider-select-label">{currentChipLabel}</span>
                  {agents.length > 0 && <IconChevronDown size={13} />}
                </button>
                {queue.length > 0 && (
                  <button class="queue-pill" onClick={() => setActiveTab('activity')}>
                    Cola {queue.length}
                  </button>
                )}
              </div>

              {activeTurn ? (
                <button class="send-circle stop" aria-label="Cancelar tarea" onClick={handleCancel}>
                  <IconStop />
                </button>
              ) : (
                <button
                  class="send-circle"
                  aria-label={status === 'connected' ? 'Enviar prompt' : 'Guardar en cola'}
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

      <nav class="tabbar" aria-label="Navegación principal">
        <button
          class={`tab-btn ${activeTab === 'chat' ? 'active' : ''}`}
          onClick={() => setActiveTab('chat')}
        >
          <IconChat size={19} />
          <span>Chat</span>
        </button>
        <button
          class={`tab-btn ${activeTab === 'files' ? 'active' : ''}`}
          onClick={() => setActiveTab('files')}
        >
          <IconFolder size={19} />
          <span>Archivos</span>
        </button>
        <button
          class={`tab-btn ${activeTab === 'terminal' ? 'active' : ''}`}
          onClick={() => setActiveTab('terminal')}
        >
          <IconTerminal size={19} />
          <span>Terminal</span>
        </button>
        <button
          class={`tab-btn ${activeTab === 'activity' ? 'active' : ''}`}
          onClick={() => setActiveTab('activity')}
        >
          <IconActivity size={19} />
          <span>Actividad</span>
          {queue.length > 0 && <span class="tab-badge">{queue.length}</span>}
        </button>
        <button
          class={`tab-btn ${activeTab === 'agents' ? 'active' : ''}`}
          onClick={() => setActiveTab('agents')}
        >
          <IconAgent size={19} />
          <span>Agentes</span>
          {pendingApprovals.length > 0 && (
            <span class="tab-badge">{pendingApprovals.length}</span>
          )}
        </button>
      </nav>

      {drawerOpen && (
        <div class="backdrop" onClick={() => setDrawerOpen(false)}>
          <aside class="drawer" onClick={(e) => e.stopPropagation()}>
            <div class="row-between">
              <strong>Conversaciones</strong>
              <button class="icon-btn" aria-label="Cerrar menú" onClick={() => setDrawerOpen(false)}>
                <IconClose />
              </button>
            </div>
            <button
              class="btn primary"
              disabled={status !== 'connected'}
              onClick={() => void handleNewSession(selectedProvider, selectedModelId)}
            >
              <IconPlus size={16} />
              <span>Nueva conversación</span>
            </button>
            <div class="drawer-list">
              {sessions.length === 0 ? (
                <p class="muted" style={{ padding: '8px' }}>
                  {status === 'connected'
                    ? 'Aún no hay conversaciones.'
                    : 'Conéctate a tu PC primero.'}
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
                      <span class="list-row-label">{s.title || 'Conversación'}</span>
                    </span>
                    <span class="mono muted" style={{ fontSize: '10.5px' }}>
                      {providerBadge(s.provider)}
                    </span>
                  </button>
                ))
              )}
            </div>
            <button
              class="btn"
              onClick={() => {
                setDrawerOpen(false);
                setConnSheetOpen(true);
              }}
            >
              <IconPlug size={15} />
              <span>Conexión ({status === 'connected' ? 'activa' : 'offline'})</span>
            </button>
          </aside>
        </div>
      )}

      {modelSheetOpen && (
        <div class="backdrop sheet-wrap" onClick={() => setModelSheetOpen(false)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <div class="row-between">
              <strong>Elegir agente o modelo</strong>
              <button class="icon-btn" aria-label="Cerrar selector" onClick={() => setModelSheetOpen(false)}>
                <IconClose />
              </button>
            </div>
            <label class="field">
              <input
                type="search"
                value={modelQuery}
                onInput={(e) => setModelQuery((e.currentTarget as HTMLInputElement).value)}
                placeholder="Buscar modelo o agente…"
              />
            </label>
            <div class="picker-list">
              {pickerGroups.length === 0 ? (
                <p class="muted" style={{ padding: '8px' }}>
                  Sin coincidencias para "{modelQuery}".
                </p>
              ) : (
                pickerGroups.map(({ agent, favorites, others }) => (
                  <div key={agent.provider} class="stack" style={{ gap: '4px', marginBottom: '8px' }}>
                    <p class="section-label" style={{ padding: '4px 6px 0' }}>
                      {agent.displayName.toUpperCase()} ({agent.models.length}) ·{' '}
                      {providerSectionTag(agent.provider)}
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
                            {active ? 'ACTIVO' : 'FAV'}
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
                              ACTIVO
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

      {connSheetOpen && (
        <div class="backdrop sheet-wrap" onClick={() => setConnSheetOpen(false)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <div class="row-between">
              <strong>Conexión con tu PC</strong>
              <button class="icon-btn" aria-label="Cerrar conexión" onClick={() => setConnSheetOpen(false)}>
                <IconClose />
              </button>
            </div>
            {renderConnectForm()}
            <p class="muted">
              Tu clave fija vive en <span class="mono">.vsc-bridge/host-auth.json</span>. Para
              cambiarla ejecuta <span class="mono">npm run host -- --rotate-key</span>.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
