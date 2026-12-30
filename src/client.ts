import {
  chatReducer,
  sessionReducer,
  SUPPORTED_PROTOCOL_VERSIONS,
  terminalReducer,
  type ActionEnvelope,
  type ChatState,
  type ContentEncoding,
  type DirectoryEntry,
  type SessionState,
  type SessionSummary,
  type StateAction,
  type TerminalClaimKind,
  type TerminalContentPart,
  type TerminalInfo,
  type TerminalState,
  type URI
} from '@microsoft/agent-host-protocol';
import { AhpClient, type Subscription } from '@microsoft/agent-host-protocol/client';
import { WebSocketTransport } from '@microsoft/agent-host-protocol/ws';

export interface HostModelOption {
  id: string;
  name: string;
  favorite?: boolean;
}

export interface HostAgentInfo {
  provider: string;
  displayName: string;
  description: string;
  models: HostModelOption[];
}

export interface AhpConnection {
  client: AhpClient;
  protocolVersion: string;
  vscodeVersion?: string;
  providers: string[];
  agents: HostAgentInfo[];
  terminals: TerminalInfo[];
  clientId: string;
  close(): Promise<void>;
}

const DEFAULT_APP_VERSION = '0.4.1';
export const APP_VERSION =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : DEFAULT_APP_VERSION;

export function formatVscVersionLabel(vscodeVersion?: string, appVersion = APP_VERSION): string {
  const cleanVsc = typeof vscodeVersion === 'string' ? vscodeVersion.trim() : '';
  const cleanApp = typeof appVersion === 'string' && appVersion.trim() ? appVersion.trim() : APP_VERSION;
  return cleanVsc ? `VSC v${cleanApp} (${cleanVsc})` : `VSC v${cleanApp}`;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function isPrivateLanHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(h) || h.endsWith('.local')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (m.slice(1).some((part) => Number(part) > 255)) return false;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}
const MAX_PREVIEW_BYTES = 65_536;
const MAX_TERMINAL_CHARS = 60_000;
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

export function splitWsUrlToken(rawUrl: string): { baseUrl: string; extractedToken: string } {
  let trimmed = rawUrl.trim();
  if (/^https:\/\//i.test(trimmed)) trimmed = `wss://${trimmed.slice(8)}`;
  else if (/^http:\/\//i.test(trimmed)) trimmed = `ws://${trimmed.slice(7)}`;

  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    throw new Error('La URL debe empezar con ws:// o wss://.');
  }
  const extractedToken = parsed.searchParams.get('tkn')?.trim() ?? '';
  parsed.searchParams.delete('tkn');
  if (parsed.pathname.length > 1) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  }
  return { baseUrl: parsed.toString(), extractedToken };
}

export function buildWsUrl(baseUrl: string, token: string): string {
  const { baseUrl: cleanBase, extractedToken } = splitWsUrlToken(baseUrl);
  const parsed = new URL(cleanBase);
  if (parsed.protocol === 'ws:' && !isPrivateLanHost(parsed.hostname)) {
    throw new Error('Solo se permite ws:// en loopback o red local privada (127.0.0.1 / 192.168.x.x / 172.16-31.x.x / 10.x.x.x). Usa wss:// para hosts públicos.');
  }
  const cleanToken = token.trim() || extractedToken;
  if (cleanToken) {
    // WebView WebSocket API cannot set Authorization headers; @ahpd/sdk accepts ?tkn=<token>.
    parsed.searchParams.set('tkn', cleanToken);
  }
  return parsed.toString();
}

export async function connectToAhpHost(
  baseUrl: string,
  token: string,
  clientId = 'vsc-mobile-ahp'
): Promise<AhpConnection> {
  const url = buildWsUrl(baseUrl, token);
  const transport = await WebSocketTransport.connect(url);
  const client = new AhpClient(transport, { requestTimeoutMs: 15_000 });
  client.connect();

  try {
    const init = await client.initialize({
      clientId,
      protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
      initialSubscriptions: ['ahp-root://']
    });
    const rootSnap = init.snapshots?.find((s) => s.resource === 'ahp-root://');
    const rawAgents =
      (rootSnap?.state as { agents?: Array<Record<string, unknown>> } | undefined)?.agents ?? [];
    const agents: HostAgentInfo[] = rawAgents
      .filter((a) => typeof a.provider === 'string')
      .map((a) => {
        const rawModels = Array.isArray(a.models) ? a.models : [];
        const models: HostModelOption[] = rawModels
          .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object' && typeof (m as Record<string, unknown>).id === 'string'))
          .map((m) => ({
            id: m.id as string,
            name: typeof m.name === 'string' ? m.name : (m.id as string),
            favorite: Boolean((m._meta as { favorite?: unknown } | undefined)?.favorite)
          }));
        return {
          provider: a.provider as string,
          displayName: typeof a.displayName === 'string' ? a.displayName : (a.provider as string),
          description: typeof a.description === 'string' ? a.description : '',
          models
        };
      });
    const rawTerminals =
      (rootSnap?.state as { terminals?: TerminalInfo[] } | undefined)?.terminals ?? [];
    const rootMetaVsc = (
      rootSnap?.state as { _meta?: { vscodeVersion?: unknown } } | undefined
    )?._meta?.vscodeVersion;
    const vscDesc = agents.find((a) => a.provider === 'vscode-chat')?.description ?? '';
    const descMatch = vscDesc.match(/VS Code\s+(\d+\.\d+\.\d+(?:-[\w.]+)?)/i);
    const vscodeVersion =
      typeof rootMetaVsc === 'string' && rootMetaVsc.trim()
        ? rootMetaVsc.trim()
        : descMatch?.[1];
    return {
      client,
      protocolVersion: init.protocolVersion,
      vscodeVersion,
      providers: agents.map((a) => a.provider),
      agents,
      terminals: Array.isArray(rawTerminals) ? rawTerminals : [],
      clientId,
      close: () => client.shutdown()
    };
  } catch (err) {
    await client.shutdown();
    throw err;
  }
}

export async function listHostSessions(client: AhpClient): Promise<SessionSummary[]> {
  const result = await client.request('listSessions', { channel: 'ahp-root://', limit: 50 });
  return result.items;
}

export async function createHostSession(
  client: AhpClient,
  sessionUri: URI,
  provider?: string
): Promise<void> {
  await client.request('createSession', {
    channel: sessionUri,
    ...(provider ? { provider } : {})
  });
}

export async function listWorkspaceEntries(
  client: AhpClient,
  dirUri: URI
): Promise<DirectoryEntry[]> {
  const result = await client.resourceList({ uri: dirUri });
  return [...result.entries].sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export async function readWorkspaceFile(
  client: AhpClient,
  fileUri: URI
): Promise<{ text: string; truncated: boolean }> {
  const result = await client.resourceRead({
    uri: fileUri,
    encoding: 'utf8' as ContentEncoding,
    position: 0,
    length: MAX_PREVIEW_BYTES
  });
  const total = typeof result.size === 'number' ? result.size : result.data.length;
  return { text: result.data, truncated: total > MAX_PREVIEW_BYTES };
}

export async function watchChannel<S>(
  client: AhpClient,
  uri: URI,
  reduce: (state: S, action: StateAction) => S,
  onState: (state: S) => void
): Promise<{ stop(): Promise<void> }> {
  const { result, subscription } = await client.subscribe(uri);
  let state = result.snapshot?.state as S | undefined;
  if (state) onState(state);

  let stopped = false;
  void pumpSubscription(subscription, () => stopped, (envelope) => {
    if (!state || envelope.rejectionReason) return;
    state = reduce(state, envelope.action);
    onState(state);
  });

  return {
    async stop() {
      stopped = true;
      await subscription.close();
      await client.unsubscribe(uri);
    }
  };
}

async function pumpSubscription(
  subscription: Subscription,
  isStopped: () => boolean,
  onAction: (envelope: ActionEnvelope) => void
): Promise<void> {
  for await (const event of subscription) {
    if (isStopped()) break;
    if (event.type === 'action') {
      onAction(event.params);
    }
  }
}

export function reduceSession(state: SessionState, action: StateAction): SessionState {
  return sessionReducer(state, action as Parameters<typeof sessionReducer>[1]);
}

export function reduceChat(state: ChatState, action: StateAction): ChatState {
  return chatReducer(state, action as Parameters<typeof chatReducer>[1]);
}

export function reduceTerminal(state: TerminalState, action: StateAction): TerminalState {
  return terminalReducer(state, action as Parameters<typeof terminalReducer>[1]);
}

export async function createHostTerminal(
  client: AhpClient,
  terminalUri: URI,
  clientId: string,
  cwdUri?: URI,
  name = 'PowerShell'
): Promise<void> {
  await client.request('createTerminal', {
    channel: terminalUri,
    claim: { kind: 'client' as TerminalClaimKind.Client, clientId },
    name,
    ...(cwdUri ? { cwd: cwdUri } : {})
  });
}

export async function disposeHostTerminal(client: AhpClient, terminalUri: URI): Promise<void> {
  await client.request('disposeTerminal', { channel: terminalUri });
}

export function sendTerminalInput(client: AhpClient, terminalUri: URI, data: string): void {
  client.dispatch(terminalUri, {
    type: 'terminal/input',
    data
  } as unknown as StateAction);
}

export function clearHostTerminal(client: AhpClient, terminalUri: URI): void {
  client.dispatch(terminalUri, {
    type: 'terminal/cleared'
  } as unknown as StateAction);
}

export function extractTerminalText(parts: readonly TerminalContentPart[]): {
  text: string;
  truncated: boolean;
} {
  const raw = parts
    .map((part) => (part.type === 'command' ? part.output : part.value))
    .join('')
    .replace(ANSI_ESCAPE_RE, '');
  if (raw.length <= MAX_TERMINAL_CHARS) return { text: raw, truncated: false };
  return { text: raw.slice(-MAX_TERMINAL_CHARS), truncated: true };
}

export function sendTurn(
  client: AhpClient,
  chatUri: URI,
  turnId: string,
  text: string,
  modelId?: string
): void {
  const action = {
    type: 'chat/turnStarted',
    turnId,
    startedAt: new Date().toISOString(),
    message: {
      text,
      origin: { kind: 'user' },
      ...(modelId ? { model: { id: modelId } } : {})
    }
  };
  client.dispatch(chatUri, action as unknown as StateAction);
}

export function cancelTurn(client: AhpClient, chatUri: URI, turnId: string): void {
  const action = {
    type: 'chat/turnCancelled',
    turnId,
    duration: 0
  };
  client.dispatch(chatUri, action as unknown as StateAction);
}

export function changeChatConfig(
  client: AhpClient,
  chatUri: URI,
  config: Record<string, unknown>
): void {
  client.dispatch(chatUri, {
    type: 'chat/configChanged',
    config
  } as unknown as StateAction);
}

export interface SyncMetaInfo {
  syncedVsCode: boolean;
  origin?: 'mobile' | 'pc' | 'direct';
  modelId?: string;
}

export function extractSyncMeta(
  parts: readonly { _meta?: Record<string, unknown> }[]
): SyncMetaInfo {
  for (const p of parts) {
    const meta = p?._meta;
    if (meta && typeof meta === 'object') {
      const originRaw = meta.origin;
      const origin =
        originRaw === 'mobile' || originRaw === 'pc' || originRaw === 'direct'
          ? originRaw
          : undefined;
      if (meta.syncedVsCode === true) {
        return {
          syncedVsCode: true,
          origin,
          modelId: typeof meta.modelId === 'string' ? meta.modelId : undefined
        };
      }
      if (origin === 'direct') {
        return { syncedVsCode: false, origin: 'direct' };
      }
    }
  }
  return { syncedVsCode: false };
}

export function extractTerminalCwd(text: string, fallbackUri = ''): string {
  const promptRe = /^PS\s+([A-Za-z]:\\[^>]*?)>\s*/gm;
  let last = '';
  let match: RegExpExecArray | null;
  while ((match = promptRe.exec(text)) !== null) {
    last = match[1].trim();
  }
  if (last) return last;
  if (fallbackUri.startsWith('file:')) {
    try {
      const u = new URL(fallbackUri);
      let p = decodeURIComponent(u.pathname);
      if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
      return p.replace(/\//g, '\\').replace(/\\+$/, '');
    } catch {
      return fallbackUri;
    }
  }
  return '';
}

export function extractMarkdown(parts: readonly { kind: string; content?: unknown }[]): string {
  return parts
    .filter((p) => p.kind === 'markdown' && typeof p.content === 'string')
    .map((p) => p.content as string)
    .join('');
}

export function extractTurnText(
  parts: readonly { kind: string; content?: unknown; error?: { message?: string } }[]
): string {
  const md = extractMarkdown(parts);
  if (md) return md;
  const errPart = parts.find((p) => p.kind === 'error');
  return errPart?.error?.message ?? '—';
}

export function joinChildUri(parentUri: string, name: string, isDir: boolean): string {
  const base = parentUri.endsWith('/') ? parentUri : `${parentUri}/`;
  const encoded = encodeURIComponent(name);
  return isDir ? `${base}${encoded}/` : `${base}${encoded}`;
}

export function parentDirectoryUri(uri: string, rootUri: string): string | null {
  const clean = uri.replace(/\/+$/, '');
  const cleanRoot = rootUri.replace(/\/+$/, '');
  if (!clean || clean === cleanRoot || !clean.startsWith(cleanRoot)) return null;
  const idx = clean.lastIndexOf('/');
  if (idx <= 'file:///'.length) return `${cleanRoot}/`;
  const next = clean.slice(0, idx);
  return next.length < cleanRoot.length ? `${cleanRoot}/` : `${next}/`;
}

export interface DiffFileEntry {
  path: string;
  status: string;
  untracked: boolean;
  staged: boolean;
  blocked: boolean;
  additions: number;
  deletions: number;
}

export interface WorkspaceDiffsResponse {
  ok: boolean;
  isGitRepo: boolean;
  error?: string;
  files: DiffFileEntry[];
}

export interface FileDiffResponse {
  ok: boolean;
  path: string;
  status: string;
  staged?: boolean;
  untracked?: boolean;
  additions?: number;
  deletions?: number;
  diff: string;
  truncated: boolean;
  error?: string;
}

export interface CommandApprovalItem {
  id: string;
  command: string;
  cwd: string;
  reason: string;
  source: string;
  riskLevel: 'low' | 'medium' | 'high';
  status: 'pending' | 'running' | 'completed' | 'failed' | 'rejected' | 'expired';
  createdAt: number;
  expiresAt: number;
  decidedAt: number | null;
  comment: string;
  exitCode: number | null;
  output: string;
}

export interface TaskPlanStep {
  id: string;
  label: string;
  status: 'pending' | 'active' | 'done' | 'error';
}

export interface TaskPlanComment {
  id: string;
  author: 'mobile' | 'host';
  text: string;
  createdAt: number;
}

export interface TaskPlanItem {
  id: string;
  title: string;
  source: string;
  status: 'working' | 'waiting_approval' | 'waiting_input' | 'done' | 'error';
  progress: number;
  detail: string;
  steps: TaskPlanStep[];
  comments: TaskPlanComment[];
  createdAt: number;
  updatedAt: number;
}

export interface HostAlertItem {
  id: string;
  kind: 'done' | 'needs_help';
  title: string;
  body: string;
  refType: string;
  refId: string;
  createdAt: number;
}

export interface HostAlertConfig {
  ntfyConfigured: boolean;
  ntfyHost: string;
}

export interface ChatActivityStep {
  kind: 'tool' | 'edit' | 'progress' | 'thinking' | 'warning';
  label: string;
  done: boolean;
}

export type ChatActivityMap = Record<string, { steps: ChatActivityStep[]; updatedAt: number }>;

export interface RemoteOverview {
  ok: boolean;
  diffs: WorkspaceDiffsResponse;
  approvals: CommandApprovalItem[];
  tasks: TaskPlanItem[];
  alerts: HostAlertItem[];
  alertConfig: HostAlertConfig;
  chatActivity?: ChatActivityMap;
}

export function buildHostHttpBase(wsBaseUrl: string): string {
  const { baseUrl } = splitWsUrlToken(wsBaseUrl);
  const parsed = new URL(baseUrl);
  parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString().replace(/\/+$/, '');
}

async function hostApiRequest<T>(
  wsBaseUrl: string,
  token: string,
  route: string,
  init: RequestInit = {}
): Promise<T> {
  const base = buildHostHttpBase(wsBaseUrl);
  const headers: Record<string, string> = {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(init.body ? { 'Content-Type': 'application/json' } : {})
  };
  const res = await fetch(`${base}${route}`, {
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) }
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

export function fetchRemoteOverview(
  wsBaseUrl: string,
  token: string,
  sinceMs = 0
): Promise<RemoteOverview> {
  return hostApiRequest<RemoteOverview>(
    wsBaseUrl,
    token,
    `/api/overview?since=${encodeURIComponent(String(sinceMs))}`
  );
}

export function fetchFileDiff(
  wsBaseUrl: string,
  token: string,
  relPath: string
): Promise<FileDiffResponse> {
  return hostApiRequest<FileDiffResponse>(
    wsBaseUrl,
    token,
    `/api/diffs/file?path=${encodeURIComponent(relPath)}`
  );
}

export function approveFileDiff(
  wsBaseUrl: string,
  token: string,
  relPath: string
): Promise<{ ok: boolean; path: string; staged: boolean; vscodeSynced?: boolean }> {
  return hostApiRequest(wsBaseUrl, token, '/api/diffs/approve', {
    method: 'POST',
    body: JSON.stringify({ path: relPath })
  });
}

export function rejectFileDiff(
  wsBaseUrl: string,
  token: string,
  relPath: string
): Promise<{ ok: boolean; path: string; discarded: boolean; removed: boolean; untracked?: boolean; vscodeSynced?: boolean }> {
  return hostApiRequest(wsBaseUrl, token, '/api/diffs/reject', {
    method: 'POST',
    body: JSON.stringify({ path: relPath })
  });
}

export function requestCommandApproval(
  wsBaseUrl: string,
  token: string,
  payload: { command: string; reason?: string; source?: string }
): Promise<{ ok: boolean; item: CommandApprovalItem }> {
  return hostApiRequest(wsBaseUrl, token, '/api/approvals/request', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function decideCommandApproval(
  wsBaseUrl: string,
  token: string,
  id: string,
  approved: boolean,
  comment = ''
): Promise<{ ok: boolean; item: CommandApprovalItem }> {
  return hostApiRequest(wsBaseUrl, token, `/api/approvals/${encodeURIComponent(id)}/decide`, {
    method: 'POST',
    body: JSON.stringify({ approved, comment })
  });
}

export function addTaskComment(
  wsBaseUrl: string,
  token: string,
  taskId: string,
  text: string,
  forwardToVsCode = false
): Promise<{ ok: boolean; task: TaskPlanItem; comment: TaskPlanComment; forwarded: boolean }> {
  return hostApiRequest(wsBaseUrl, token, `/api/tasks/${encodeURIComponent(taskId)}/comment`, {
    method: 'POST',
    body: JSON.stringify({ text, forwardToVsCode })
  });
}

export function createTaskPlan(
  wsBaseUrl: string,
  token: string,
  payload: {
    id?: string;
    title: string;
    source?: string;
    status?: TaskPlanItem['status'];
    detail?: string;
    steps?: Array<{ id?: string; label: string; status: TaskPlanStep['status'] }>;
  }
): Promise<{ ok: boolean; item: TaskPlanItem }> {
  return hostApiRequest(wsBaseUrl, token, '/api/tasks', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function updateAlertConfig(
  wsBaseUrl: string,
  token: string,
  ntfyUrl: string
): Promise<{ ok: boolean; config: HostAlertConfig }> {
  return hostApiRequest(wsBaseUrl, token, '/api/alerts/config', {
    method: 'POST',
    body: JSON.stringify({ ntfyUrl })
  });
}

export function triggerTestAlert(
  wsBaseUrl: string,
  token: string,
  kind: 'done' | 'needs_help'
): Promise<{ ok: boolean; alert: HostAlertItem }> {
  return hostApiRequest(wsBaseUrl, token, '/api/alerts/test', {
    method: 'POST',
    body: JSON.stringify({ kind })
  });
}

export function requestNewVsCodeChat(
  wsBaseUrl: string,
  token: string
): Promise<{ ok: boolean; bridgeOpened: boolean }> {
  return hostApiRequest(wsBaseUrl, token, '/api/chat/new', {
    method: 'POST'
  });
}
