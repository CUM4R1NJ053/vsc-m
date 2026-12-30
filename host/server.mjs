import { createHost, fileResources, listen, memorySessions, shellTerminals } from '@ahpd/sdk';
import { chatReducer } from '@microsoft/agent-host-protocol';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, watch as watchFs } from 'node:fs';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createAlertStore,
  createApprovalStore,
  createTaskPlanStore,
  handleRemoteApi
} from './remote-control.mjs';

const DEFAULT_ORIGINS = [
  'http://localhost',
  'http://127.0.0.1',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://localhost',
  'capacitor://localhost'
];

const STATUS_IDLE = 1;
const STATUS_ERROR = 2;
const STATUS_IN_PROGRESS = 8;
const MAX_HISTORY_TURNS = 12;

const DEFAULT_QUEUE_DIR =
  process.env.AGENTE_VSC_COLA?.trim() ||
  path.join(process.env.USERPROFILE || homedir(), '.agents', 'agente-vsc', 'cola');

const DEFAULT_AUTH_FILE =
  process.env.AHP_AUTH_FILE?.trim() ||
  path.join(process.cwd(), '.vsc-bridge', 'host-auth.json');

const DEFAULT_VSC_BRIDGE_DIR = path.join(
  process.env.LOCALAPPDATA || path.join(homedir(), '.vsc-mobile-bridge'),
  'vsc-mobile-bridge'
);
const DEFAULT_VSC_STORAGE_ROOT = process.env.APPDATA
  ? path.join(process.env.APPDATA, 'Code', 'User', 'workspaceStorage')
  : '';
const DEFAULT_VSC_EXE = 'C:\\Program Files\\Microsoft VS Code\\Code.exe';
const DEFAULT_VSC_CLI = 'C:\\Program Files\\Microsoft VS Code\\resources\\app\\out\\cli.js';
const BLOCKED_READ_NAMES = /^(\.env(\..+)?|.*\.(jks|keystore|pem|p12|pfx)|id_rsa.*)$/i;

function readInstalledVsCodeVersion() {
  const candidates = [
    path.join(path.dirname(DEFAULT_VSC_EXE), 'resources', 'app', 'package.json'),
    '/Applications/Visual Studio Code.app/Contents/Resources/app/package.json',
    '/usr/share/code/resources/app/package.json'
  ];
  for (const pkgPath of candidates) {
    if (!existsSync(pkgPath)) continue;
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (typeof pkg?.version === 'string' && pkg.version.trim()) {
        return pkg.version.trim();
      }
    } catch {
      // Ignore unreadable package manifests.
    }
  }
  return '';
}

function createLinkedVsCodeTerminal({ asked, workspaceDir, vscBridgeDir, pollMs = 700 }) {
  const uri = asked.uri;
  let title = asked.name || 'VS Code Terminal';
  let claim = asked.claim;
  let currentCwd = asked.cwd || workspaceDir;
  let hasShellIntegration = false;
  let content = [];
  let lastOffset = 0;
  let lastClearSeq = -1;
  let closed = false;
  let exitCode;
  let offlineWarned = false;
  let settleExit = null;
  const gone = new Promise((resolve) => {
    settleExit = resolve;
  });

  const appendData = (chunk) => {
    if (!chunk || closed) return;
    if (content.length === 0) {
      content = [{ type: 'unclassified', value: chunk }];
    } else {
      const last = content[content.length - 1];
      if (last.type === 'unclassified') {
        const merged = last.value + chunk;
        last.value = merged.length > 60_000 ? merged.slice(-60_000) : merged;
      } else {
        content = [...content, { type: 'unclassified', value: chunk }];
      }
    }
    asked.emit(uri, { type: 'terminal/data', data: chunk });
  };

  let polling = false;
  const poll = async () => {
    if (closed || polling) return;
    polling = true;
    try {
      const res = await callVsCodeBridge(workspaceDir, 'GET', '/terminal/state', undefined, {
        bridgeDir: vscBridgeDir,
        timeoutMs: 2500
      });
      if (closed) return;
      if (!res.ok) {
        if (!offlineWarned) {
          offlineWarned = true;
          appendData(
            `[Puente VS Code no disponible: ${res.error}]\nRecarga VS Code o cambia a "PowerShell local".\n`
          );
        }
        return;
      }
      offlineWarned = false;
      hasShellIntegration = Boolean(res.hasShellIntegration);

      if (res.cwd && typeof res.cwd === 'string' && res.cwd !== currentCwd) {
        currentCwd = res.cwd;
        asked.emit(uri, { type: 'terminal/cwdChanged', cwd: pathToFileURL(currentCwd).href });
      }

      const nextTitle = res.activeTerminal ? `VS Code · ${res.activeTerminal}` : 'VS Code Terminal';
      if (nextTitle !== title) {
        title = nextTitle;
        asked.emit(uri, { type: 'terminal/titleChanged', title });
      }

      const clearSeq = typeof res.clearSeq === 'number' ? res.clearSeq : 0;
      const baseOffset = typeof res.baseOffset === 'number' ? res.baseOffset : 0;
      const text = typeof res.text === 'string' ? res.text : '';
      const totalOffset = typeof res.totalOffset === 'number' ? res.totalOffset : baseOffset + text.length;

      if (lastClearSeq === -1) {
        lastClearSeq = clearSeq;
        lastOffset = totalOffset;
        if (text) {
          appendData(text);
        } else {
          appendData(
            `[Enlazado a la terminal de VS Code${res.activeTerminal ? ` · ${res.activeTerminal}` : ''}]\n`
          );
        }
        return;
      }

      if (clearSeq !== lastClearSeq) {
        lastClearSeq = clearSeq;
        lastOffset = baseOffset;
        content = [];
        asked.emit(uri, { type: 'terminal/cleared' });
      }

      if (totalOffset > lastOffset) {
        const startIdx = Math.max(0, lastOffset - baseOffset);
        const delta = text.slice(startIdx);
        lastOffset = totalOffset;
        if (delta) appendData(delta);
      }
    } finally {
      polling = false;
    }
  };

  void poll();
  const timer = setInterval(() => void poll(), pollMs);

  const closeInternal = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    exitCode = 0;
    asked.emit(uri, { type: 'terminal/exited', exitCode });
    settleExit?.({ exitCode });
  };

  return {
    uri,
    title: () => title,
    claim: () => claim,
    exitCode: () => exitCode,
    lifecycle: () =>
      closed ? { status: 'exited', exitCode: exitCode ?? 0 } : { status: 'running' },
    state: () => ({
      title,
      cwd: pathToFileURL(currentCwd).href,
      cols: asked.cols,
      rows: asked.rows,
      content: [...content],
      claim,
      supportsCommandDetection: hasShellIntegration,
      isPty: false,
      lifecycle: closed ? { status: 'exited', exitCode: exitCode ?? 0 } : { status: 'running' },
      ...(closed ? { exitCode: exitCode ?? 0 } : {})
    }),
    write(data) {
      if (closed || typeof data !== 'string' || !data) return;
      const isCtrlC = data.includes('\u0003');
      const command = isCtrlC ? '\u0003' : data.replace(/\r?\n$/, '');
      if (!command) return;
      void callVsCodeBridge(
        workspaceDir,
        'POST',
        '/terminal/send',
        { command, addNewLine: !isCtrlC },
        { bridgeDir: vscBridgeDir, timeoutMs: 4000 }
      ).then((res) => {
        if (!res.ok) appendData(`\n[Error enviando a VS Code: ${res.error}]\n`);
        else setTimeout(() => void poll(), 120);
      });
    },
    resize() {
      // VS Code owns the integrated PTY dimensions.
    },
    clear() {
      content = [];
      asked.emit(uri, { type: 'terminal/cleared' });
      void callVsCodeBridge(
        workspaceDir,
        'POST',
        '/terminal/clear',
        { clearVsCode: true },
        { bridgeDir: vscBridgeDir, timeoutMs: 3000 }
      ).then((res) => {
        if (res.ok && typeof res.clearSeq === 'number') {
          lastClearSeq = res.clearSeq;
          lastOffset = 0;
        }
      });
    },
    setTitle(nextTitle) {
      if (typeof nextTitle === 'string' && nextTitle.trim()) title = nextTitle.trim();
    },
    setClaim(nextClaim) {
      claim = nextClaim;
    },
    close: closeInternal,
    end: closeInternal,
    waitForExit: () => gone,
    isInAltBuffer: () => false,
    isBracketedPasteMode: () => false,
    hasShellIntegration: () => hasShellIntegration,
    whenAltBuffer: () => Promise.resolve(),
    whenScreenSettled: () => Promise.resolve()
  };
}

function normalizeWorkspacePath(dir) {
  return path.resolve(dir).replace(/[\\/]+$/, '').toLowerCase();
}

function getBridgeStateFile(workspaceDir, bridgeDir = DEFAULT_VSC_BRIDGE_DIR) {
  const hash = createHash('sha1').update(normalizeWorkspacePath(workspaceDir)).digest('hex').slice(0, 16);
  return path.join(bridgeDir, `bridge-${hash}.json`);
}

async function readBridgeInfo(workspaceDir, bridgeDir = DEFAULT_VSC_BRIDGE_DIR) {
  const filePath = getBridgeStateFile(workspaceDir, bridgeDir);
  if (!existsSync(filePath)) return null;
  try {
    const info = JSON.parse(await readFile(filePath, 'utf8'));
    if (!info || typeof info.port !== 'number' || typeof info.token !== 'string') return null;
    return info;
  } catch {
    return null;
  }
}

async function callVsCodeBridge(workspaceDir, method, route, body, { bridgeDir = DEFAULT_VSC_BRIDGE_DIR, timeoutMs = 4000 } = {}) {
  const info = await readBridgeInfo(workspaceDir, bridgeDir);
  if (!info) return { ok: false, offline: true, error: 'Puente VS Code no detectado. Recarga VS Code (Ctrl+Shift+P → Developer: Reload Window).' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}${route}`, {
      method,
      headers: {
        Authorization: `Bearer ${info.token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      return { ok: false, status: res.status, error: data.error || `Puente VS Code respondió HTTP ${res.status}` };
    }
    return { ...data, ok: true };
  } catch (err) {
    return {
      ok: false,
      offline: true,
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    clearTimeout(timer);
  }
}

function decodeWorkspaceFolderUri(folderUri) {
  if (typeof folderUri !== 'string' || !folderUri.startsWith('file:')) return '';
  try {
    const u = new URL(folderUri);
    let p = decodeURIComponent(u.pathname);
    if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
    return normalizeWorkspacePath(p);
  } catch {
    return '';
  }
}

async function findWorkspaceChatDir(workspaceDir, storageRoot = DEFAULT_VSC_STORAGE_ROOT) {
  if (!storageRoot || !existsSync(storageRoot)) return null;
  const target = normalizeWorkspacePath(workspaceDir);
  try {
    const dirs = await readdir(storageRoot);
    for (const d of dirs) {
      const wsJson = path.join(storageRoot, d, 'workspace.json');
      if (!existsSync(wsJson)) continue;
      const meta = JSON.parse(await readFile(wsJson, 'utf8'));
      if (decodeWorkspaceFolderUri(meta?.folder) === target) {
        const csDir = path.join(storageRoot, d, 'chatSessions');
        return existsSync(csDir) ? csDir : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function cleanStepText(raw, maxLen = 120) {
  let str = '';
  if (typeof raw === 'string') str = raw;
  else if (raw && typeof raw === 'object' && typeof raw.value === 'string') str = raw.value;
  if (!str) return '';
  const cleaned = str
    .replace(/\$\([^)]+\)\s*/g, '')
    .replace(/\[([^\]]*)\]\(([^)]+)\)/g, (_all, label, target) => {
      const cleanLabel = String(label || '').trim();
      if (cleanLabel) return cleanLabel;
      const rawUrl = String(target || '').split('#')[0].replace(/\/+$/, '');
      const last = rawUrl.slice(rawUrl.lastIndexOf('/') + 1);
      try {
        return decodeURIComponent(last);
      } catch {
        return last;
      }
    })
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function uriBasename(uri) {
  if (!uri) return '';
  const raw = typeof uri === 'string'
    ? uri
    : (typeof uri.fsPath === 'string' ? uri.fsPath : (typeof uri.path === 'string' ? uri.path : ''));
  if (!raw) return '';
  const norm = raw.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

function extractActivitySteps(parts, completed) {
  const steps = [];
  for (const p of parts) {
    if (!p || typeof p !== 'object') continue;
    const k = p.kind;
    if (k === 'toolInvocationSerialized') {
      const done = Boolean(p.isComplete || completed);
      const label =
        cleanStepText(done ? p.pastTenseMessage : p.invocationMessage) ||
        cleanStepText(p.invocationMessage) ||
        cleanStepText(p.toolId);
      if (label) steps.push({ kind: 'tool', label, done });
    } else if (k === 'prepareToolInvocation') {
      const label = cleanStepText(p.toolName);
      if (label) steps.push({ kind: 'tool', label: `${label}…`, done: Boolean(completed) });
    } else if (k === 'textEditGroup' || k === 'notebookEditGroup') {
      const name = uriBasename(p.uri);
      if (name) steps.push({ kind: 'edit', label: name, done: Boolean(p.done || completed) });
    } else if (k === 'progressMessage' || k === 'progressTaskSerialized') {
      const label = cleanStepText(p.content);
      if (label) steps.push({ kind: 'progress', label, done: Boolean(completed) });
    } else if (k === 'thinking') {
      const firstLine = typeof p.value === 'string' ? p.value.split(/\r?\n/).find((l) => l.trim()) || '' : '';
      const label = cleanStepText(firstLine, 90);
      if (label) steps.push({ kind: 'thinking', label, done: Boolean(completed) });
    } else if (k === 'warning') {
      const label = cleanStepText(p.content);
      if (label) steps.push({ kind: 'warning', label, done: true });
    } else if (k === 'mcpServersStarting' && Array.isArray(p.didStartServerIds) && p.didStartServerIds.length > 0) {
      steps.push({ kind: 'progress', label: `MCP: ${p.didStartServerIds.join(', ')}`.slice(0, 120), done: true });
    }
  }
  const deduped = [];
  for (const step of steps) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.kind === step.kind && prev.label === step.label) {
      prev.done = prev.done && step.done;
      continue;
    }
    deduped.push(step);
  }
  return deduped.slice(-16);
}

function extractResponseMarkdown(parts) {
  let out = '';
  for (const p of parts) {
    if (!p || typeof p !== 'object') continue;
    if (!p.kind && typeof p.value === 'string') {
      out += p.value;
    } else if (p.kind === 'inlineReference') {
      const refName =
        (typeof p.name === 'string' && p.name.trim()) ||
        uriBasename(p.inlineReference);
      if (refName) out += `\`${refName}\``;
    }
  }
  return out;
}

export function extractVsCodeRequest(req, { historical = false } = {}) {
  const parts = Array.isArray(req?.response) ? req.response : [];
  // Exclude structured non-markdown parts (e.g. kind: 'thinking') that also carry a string `value`,
  // while preserving inline file references as inline code so sentences do not show "(, , )".
  const responseText = extractResponseMarkdown(parts);
  const stateVal = req?.modelState?.value;
  const errorMsg = req?.result?.errorDetails?.message || '';
  const hasFinalResult = Boolean(req?.result?.timings || req?.result?.errorDetails);
  // VS Code 1.108 serializes in-flight requests (Pending=0 / NeedsInput=4) as
  // { value: 2, completedAt: Date.now() } on disk! Do NOT treat value=2 without a final
  // result as finished/cancelled during live tracking, or we prematurely close the turn empty.
  const cancelled = stateVal === 2 && (historical || hasFinalResult || req?.isCanceled === true);
  const completed =
    stateVal === 1 ||
    stateVal === 3 ||
    cancelled ||
    Boolean(errorMsg) ||
    (stateVal !== 0 && stateVal !== 2 && stateVal !== 4 && Boolean(req?.modelState?.completedAt));
  const activitySteps = extractActivitySteps(parts, completed);
  return {
    requestId: String(req?.requestId || ''),
    text: String(req?.message?.text || ''),
    modelId: typeof req?.modelId === 'string' ? req.modelId : '',
    timestamp: typeof req?.timestamp === 'number' ? req.timestamp : Date.now(),
    responseText,
    activitySteps,
    activitySig: JSON.stringify(activitySteps),
    completed,
    cancelled,
    stateVal: typeof stateVal === 'number' ? stateVal : null,
    errorMsg: errorMsg || (stateVal === 3 ? 'Error en la respuesta de VS Code.' : '')
  };
}

export async function listVsCodeChatSessionIds(workspaceDir, storageRoot = DEFAULT_VSC_STORAGE_ROOT) {
  const csDir = await findWorkspaceChatDir(workspaceDir, storageRoot);
  if (!csDir) return [];
  try {
    const files = (await readdir(csDir)).filter((f) => f.endsWith('.json'));
    const ids = [];
    for (const f of files.slice(0, 40)) {
      try {
        const data = JSON.parse(await readFile(path.join(csDir, f), 'utf8'));
        ids.push(String(data?.sessionId || f));
      } catch {
        ids.push(f);
      }
    }
    return ids;
  } catch {
    return [];
  }
}

const vscSessionFileCache = new Map();
const vscParsedSessionCache = new Map();

async function parseChatSessionCached(full, statInfo) {
  const prev = vscParsedSessionCache.get(full);
  if (prev && prev.mtimeMs === statInfo.mtimeMs && prev.size === statInfo.size) {
    return prev.snap;
  }
  const data = JSON.parse(await readFile(full, 'utf8'));
  const reqs = Array.isArray(data?.requests) ? data.requests : [];
  const lastReqTs = reqs.length > 0 && typeof reqs[reqs.length - 1]?.timestamp === 'number'
    ? reqs[reqs.length - 1].timestamp
    : 0;
  const lastMsgDate = typeof data?.lastMessageDate === 'number' ? data.lastMessageDate : 0;
  const snap = {
    file: full,
    mtimeMs: statInfo.mtimeMs,
    size: statInfo.size,
    lastActivityMs: Math.max(lastMsgDate, lastReqTs),
    sessionId: String(data?.sessionId || path.basename(full)),
    selectedModel: data?.inputState?.selectedModel?.identifier || '',
    requests: reqs.map(extractVsCodeRequest)
  };
  vscParsedSessionCache.set(full, { mtimeMs: statInfo.mtimeMs, size: statInfo.size, snap });
  if (vscParsedSessionCache.size > 48) {
    const oldest = vscParsedSessionCache.keys().next().value;
    if (oldest !== undefined) vscParsedSessionCache.delete(oldest);
  }
  return snap;
}

export async function readLatestVsCodeChatSession(
  workspaceDir,
  storageRoot = DEFAULT_VSC_STORAGE_ROOT,
  { preferredSessionId = null, excludeSessionIds = null } = {}
) {
  const csDir = await findWorkspaceChatDir(workspaceDir, storageRoot);
  if (!csDir) return null;
  try {
    const { stat } = await import('node:fs/promises');
    const pinKey = preferredSessionId ? `${csDir}::${preferredSessionId}` : '';

    // Fast path: stat() ONLY the pinned session file (avoids re-parsing 3-6 MB sibling logs every poll).
    if (pinKey && vscSessionFileCache.has(pinKey)) {
      const cachedPath = vscSessionFileCache.get(pinKey);
      try {
        const s = await stat(cachedPath);
        const snap = await parseChatSessionCached(cachedPath, s);
        if (snap.sessionId === preferredSessionId) return snap;
      } catch {
        vscSessionFileCache.delete(pinKey);
      }
    }

    const files = (await readdir(csDir)).filter((f) => f.endsWith('.json'));
    if (files.length === 0) return null;
    const stats = await Promise.all(
      files.map(async (f) => {
        const full = path.join(csDir, f);
        const s = await stat(full);
        return { f, full, mtimeMs: s.mtimeMs, size: s.size };
      })
    );
    stats.sort((a, b) => b.mtimeMs - a.mtimeMs);

    // Always stick to the pinned session when it exists so other tabs never hijack mobile chat.
    if (preferredSessionId) {
      for (const candidate of stats) {
        try {
          const snap = await parseChatSessionCached(candidate.full, candidate);
          if (snap.sessionId === preferredSessionId) {
            vscSessionFileCache.set(pinKey, candidate.full);
            return snap;
          }
        } catch {
          // Skip partially written JSON files during VS Code flush.
        }
      }
    }

    let bestEmpty = null;
    let bestActive = null;
    for (const candidate of stats.slice(0, 8)) {
      let snap;
      try {
        snap = await parseChatSessionCached(candidate.full, candidate);
      } catch {
        continue;
      }
      if (excludeSessionIds && excludeSessionIds.has(snap.sessionId)) continue;
      if (!bestEmpty) bestEmpty = snap;
      if (snap.requests.length > 0) {
        // VS Code flushes all open chat tabs together on onWillSaveState, so mtimeMs alone
        // can pick an older tab that finished writing a few ms later. Prefer the newest message timestamp.
        if (
          !bestActive ||
          snap.lastActivityMs > bestActive.lastActivityMs ||
          (snap.lastActivityMs === bestActive.lastActivityMs && snap.mtimeMs > bestActive.mtimeMs)
        ) {
          bestActive = snap;
        }
      }
    }
    const chosen = bestActive || bestEmpty;
    if (chosen) {
      vscSessionFileCache.set(`${csDir}::${chosen.sessionId}`, chosen.file);
    }
    return chosen;
  } catch {
    return null;
  }
}

function readVsCodeChatFallbackModels() {
  const vs = readVsCodeFreeLlmSettings();
  const base = (vs?.models || []).map((id) => ({
    id: id.includes('/') ? id : `freellmapi/${id}`,
    name: id.includes('/') ? id : `freellmapi/${id}`,
    _meta: { favorite: true, vendor: 'freellmapi' }
  }));
  return base;
}

function resolvePort(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 8765;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Puerto inválido: ${raw}`);
  }
  return parsed;
}

function generateHostId() {
  const digits = String(parseInt(randomBytes(4).toString('hex'), 16) % 900_000_000 + 100_000_000);
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 9)}`;
}

function generateFixedKey() {
  return String(randomInt(0, 100_000_000)).padStart(8, '0');
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BASE_BAN_MS = 60_000; // 1 minuto base
const DEFAULT_MAX_BAN_MS = 64 * 60_000; // 64 minutos máximo
const DEFAULT_MAX_TRACKED_IPS = 10_000;
const MIN_ENV_TOKEN_LENGTH = 16;

export function createRateLimiter({
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  baseBanMs = DEFAULT_BASE_BAN_MS,
  maxBanMs = DEFAULT_MAX_BAN_MS,
  maxEntries = DEFAULT_MAX_TRACKED_IPS,
  now = () => Date.now()
} = {}) {
  const attemptsMap = new Map();

  function prune(ts) {
    const idleLimit = maxBanMs * 2;
    for (const [ip, info] of attemptsMap) {
      if (ts - info.lastAttempt >= idleLimit) {
        attemptsMap.delete(ip);
      }
    }
    while (attemptsMap.size > maxEntries) {
      const oldestKey = attemptsMap.keys().next().value;
      if (oldestKey === undefined) break;
      attemptsMap.delete(oldestKey);
    }
  }

  function statusFor(info, ts) {
    if (!info || info.attempts < maxAttempts) {
      return { banned: false, retryAfterMs: 0, attempts: info?.attempts ?? 0 };
    }
    const power = Math.min(info.attempts - maxAttempts, 6);
    const banDuration = Math.min(baseBanMs * Math.pow(2, power), maxBanMs);
    const elapsed = ts - info.lastAttempt;
    if (elapsed >= banDuration) {
      return { banned: false, retryAfterMs: 0, attempts: info.attempts };
    }
    return { banned: true, retryAfterMs: banDuration - elapsed, attempts: info.attempts };
  }

  return {
    isBanned(ip) {
      const ts = now();
      const info = attemptsMap.get(ip);
      if (info && ts - info.lastAttempt >= maxBanMs * 2) {
        attemptsMap.delete(ip);
        return { banned: false, retryAfterMs: 0, attempts: 0 };
      }
      return statusFor(info, ts);
    },
    recordFailure(ip) {
      const ts = now();
      const prev = attemptsMap.get(ip);
      const isStale = prev && ts - prev.lastAttempt >= maxBanMs * 2;
      const info = {
        attempts: !prev || isStale ? 1 : prev.attempts + 1,
        lastAttempt: ts
      };
      attemptsMap.delete(ip);
      attemptsMap.set(ip, info);
      if (attemptsMap.size > maxEntries) prune(ts);
      return statusFor(info, ts);
    },
    clear(ip) {
      attemptsMap.delete(ip);
    },
    size() {
      return attemptsMap.size;
    },
    prune() {
      prune(now());
    }
  };
}

export function secureCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  // Hash both inputs so comparison time reveals neither value nor length.
  const digestA = createHash('sha256').update(a).digest();
  const digestB = createHash('sha256').update(b).digest();
  return timingSafeEqual(digestA, digestB);
}

function extractPresentedToken(rawUrl, authHeader) {
  try {
    const parsed = new URL(rawUrl || '/', 'http://127.0.0.1');
    if (parsed.searchParams.has('tkn')) {
      return parsed.searchParams.get('tkn') ?? '';
    }
  } catch {
    return '';
  }
  const bearer = /^Bearer\s+(.+)$/i.exec(String(authHeader || ''));
  return bearer ? bearer[1].trim() : '';
}

function maskToken(token) {
  if (!token || typeof token !== 'string') return 'none';
  if (token.length <= 3) return '***';
  return `${token.slice(0, 2)}***${token.slice(-1)}`;
}

function logSecurityEvent(event, ip, token, detail = '') {
  const stamp = new Date().toISOString();
  const suffix = detail ? ` | ${detail}` : '';
  console.warn(`[SECURITY][${stamp}] ${event} | IP: ${ip} | Token: ${maskToken(token)}${suffix}`);
}

export async function loadOrCreateHostAuth({
  authFile = DEFAULT_AUTH_FILE,
  envToken,
  rotateKey = false,
  minEnvTokenLength = MIN_ENV_TOKEN_LENGTH
} = {}) {
  const cleanEnv = typeof envToken === 'string' ? envToken.trim() : '';
  if (cleanEnv.length > 0) {
    if (cleanEnv.length < minEnvTokenLength) {
      throw new Error(
        `AHP_HOST_TOKEN debe tener al menos ${minEnvTokenLength} caracteres para proteger el acceso remoto.`
      );
    }
    return { hostId: 'ENV-CUSTOM', token: cleanEnv, source: 'env', authFile: null };
  }

  if (!rotateKey && existsSync(authFile)) {
    try {
      const saved = JSON.parse(await readFile(authFile, 'utf8'));
      if (typeof saved?.token === 'string' && /^\d{8}$/.test(saved.token.trim())) {
        return {
          hostId: typeof saved.hostId === 'string' ? saved.hostId : generateHostId(),
          token: saved.token.trim(),
          source: 'file',
          authFile
        };
      }
    } catch {
      // Regenerate below if the auth file is unreadable/corrupt.
    }
  }

  const created = {
    hostId: generateHostId(),
    token: generateFixedKey(),
    createdAt: new Date().toISOString()
  };
  await mkdir(path.dirname(authFile), { recursive: true });
  const tmp = `${authFile}.tmp`;
  await writeFile(tmp, JSON.stringify(created, null, 2), { encoding: 'utf8', mode: 0o600 });
  await rename(tmp, authFile);
  return { ...created, source: rotateKey ? 'rotated' : 'created', authFile };
}

function stripJsonComments(text) {
  return text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (match, str) =>
    str ? match : ''
  );
}

function readVsCodeFreeLlmSettings() {
  const appData = process.env.APPDATA;
  if (!appData) return null;
  const settingsPath = path.join(appData, 'Code', 'User', 'settings.json');
  if (!existsSync(settingsPath)) return null;
  try {
    const raw = readFileSync(settingsPath, 'utf8');
    const cfg = JSON.parse(stripJsonComments(raw));
    const baseUrl = typeof cfg['freellmapi.baseUrl'] === 'string' ? cfg['freellmapi.baseUrl'].trim() : '';
    const apiKey = typeof cfg['freellmapi.apiKey'] === 'string' ? cfg['freellmapi.apiKey'].trim() : '';
    const models = Array.isArray(cfg['freellmapi.models'])
      ? cfg['freellmapi.models'].filter((m) => typeof m === 'string' && m.trim().length > 0)
      : [];
    if (!baseUrl) return null;
    return { baseUrl, apiKey, models, source: 'vscode-settings' };
  } catch {
    return null;
  }
}

async function fetchOpenAiModels(baseUrl, apiKey) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const headers = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/models`, {
      headers,
      signal: controller.signal
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data?.data)) return [];
    return data.data
      .map((item) => (typeof item?.id === 'string' ? item.id.trim() : ''))
      .filter((id) => id.length > 0);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function mergeModelList(preferred, live, fallbackModel) {
  const seen = new Set();
  const out = [];
  const push = (id, favorite) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push({
      id,
      name: id,
      ...(favorite ? { _meta: { favorite: true } } : {})
    });
  };
  for (const id of preferred) push(id, true);
  for (const id of live) push(id, false);
  if (out.length === 0 && fallbackModel) push(fallbackModel, true);
  return out;
}

async function resolveOpenAiBackend(options) {
  const explicitUrl = options.openAiBaseUrl ?? process.env.OPENAI_BASE_URL;
  if (explicitUrl) {
    const apiKey = options.openAiApiKey ?? process.env.OPENAI_API_KEY ?? '';
    const defaultModel = options.openAiModel ?? process.env.OPENAI_MODEL ?? 'auto';
    const configuredModels = Array.isArray(options.openAiModels)
      ? options.openAiModels
      : [defaultModel];
    const liveModels = options.skipModelFetch ? [] : await fetchOpenAiModels(explicitUrl, apiKey);
    return {
      provider: 'openai-compatible',
      displayName: 'OpenAI-compatible',
      description: 'Streaming directo contra OPENAI_BASE_URL configurado por entorno.',
      baseUrl: explicitUrl,
      apiKey,
      models: mergeModelList(configuredModels, liveModels, defaultModel)
    };
  }

  if (options.autoDetectFreeLlm === false) return null;
  const vsSettings = readVsCodeFreeLlmSettings();
  if (!vsSettings) return null;

  const liveModels = await fetchOpenAiModels(vsSettings.baseUrl, vsSettings.apiKey);
  if (liveModels.length === 0 && vsSettings.models.length === 0) return null;
  return {
    provider: 'freellmapi',
    displayName: 'FreeLLMAPI',
    description: `Router local de modelos (${liveModels.length || vsSettings.models.length} disponibles desde tu config de VS Code).`,
    baseUrl: vsSettings.baseUrl,
    apiKey: vsSettings.apiKey,
    models: mergeModelList(vsSettings.models, liveModels, 'auto')
  };
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function makeTaskId() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `t-${stamp}-${randomBytes(3).toString('hex')}`;
}

function titleFromPrompt(text) {
  const single = text.replace(/\s+/g, ' ').trim();
  if (!single) return 'Nueva sesión';
  return single.length > 44 ? `${single.slice(0, 44)}…` : single;
}

function createSafeResources() {
  const base = fileResources();
  return {
    ...base,
    async read(uri, wanted) {
      const fileName = path.basename(decodeURIComponent(uri.split('?')[0]));
      if (BLOCKED_READ_NAMES.test(fileName)) {
        throw new Error(`Lectura bloqueada por seguridad: ${fileName}`);
      }
      return base.read(uri, wanted);
    }
  };
}

function buildOpenAiMessages(pastTurns, currentText) {
  const messages = [
    {
      role: 'system',
      content:
        'Eres un asistente de desarrollo conciso y práctico. Cuando cierres una tarea o propuesta importante, resume qué cambió, por qué y cómo verificarlo.'
    }
  ];
  for (const turn of pastTurns.slice(-MAX_HISTORY_TURNS)) {
    if (turn?.message?.text) {
      messages.push({ role: 'user', content: String(turn.message.text) });
    }
    const assistantText = Array.isArray(turn?.responseParts)
      ? turn.responseParts
        .filter((p) => p?.kind === 'markdown' && typeof p.content === 'string')
        .map((p) => p.content)
        .join('')
      : '';
    if (assistantText) {
      messages.push({ role: 'assistant', content: assistantText });
    }
  }
  messages.push({ role: 'user', content: currentText });
  return messages;
}

async function streamOpenAiCompatible(baseUrl, apiKey, model, messages, onChunk, signal) {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model: model || 'auto',
      stream: true,
      messages
    })
  });
  if (!res.ok || !res.body) {
    throw new Error(`Backend de modelos respondió HTTP ${res.status} (${model || 'auto'})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const processLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return false;
    const payload = trimmed.slice(5).trim();
    if (payload === '[DONE]') return true;
    try {
      const json = JSON.parse(payload);
      const delta = json.choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        onChunk(delta);
      }
    } catch {
      // Ignore non-JSON keepalive lines from proxies.
    }
    return false;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer.trim()) processLine(buffer);
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (processLine(line)) {
          await reader.cancel().catch(() => undefined);
          return;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function findQueueTask(queueDir, taskId) {
  for (const folder of ['pendientes', 'en_curso', 'completadas', 'fallidas']) {
    const filePath = path.join(queueDir, folder, `${taskId}.json`);
    if (existsSync(filePath)) {
      const raw = await readFile(filePath, 'utf8');
      return { folder, filePath, task: JSON.parse(raw) };
    }
  }
  return null;
}

async function enqueueVscTask(queueDir, workspaceDir, promptText, requestedModel) {
  const dirs = ['pendientes', 'en_curso', 'completadas', 'fallidas', 'wake'];
  await Promise.all(dirs.map((d) => mkdir(path.join(queueDir, d), { recursive: true })));

  const cleanModel =
    typeof requestedModel === 'string' && requestedModel.trim() && requestedModel !== 'copilot-worker'
      ? requestedModel.trim()
      : null;
  const trimmedPrompt = promptText.trim();
  const descripcion = cleanModel
    ? `[Modelo solicitado: ${cleanModel}]\n\n${trimmedPrompt}`
    : trimmedPrompt;

  const id = makeTaskId();
  const nowIso = new Date().toISOString();
  const task = {
    id,
    titulo: titleFromPrompt(trimmedPrompt),
    descripcion,
    skill: null,
    origen: 'vsc-mobile-ahp',
    meta: {
      workspace: workspaceDir,
      ...(cleanModel ? { model: cleanModel } : {})
    },
    worker: null,
    creada: nowIso,
    tomada_en: null,
    resultado: null,
    finalizada: null
  };

  const pendingPath = path.join(queueDir, 'pendientes', `${id}.json`);
  const tmpPath = `${pendingPath}.tmp`;
  await writeFile(tmpPath, JSON.stringify(task, null, 2), 'utf8');
  await rename(tmpPath, pendingPath);

  const wakeSignal = {
    destino: '_all',
    tarea_id: id,
    skill: null,
    origen: 'vsc-mobile-ahp',
    timestamp: nowIso
  };
  const wakePath = path.join(queueDir, 'wake', '_all.json');
  await writeFile(wakePath, JSON.stringify(wakeSignal, null, 2), 'utf8').catch(() => undefined);

  return { id, pendingPath, task };
}

function launchVscChat(vscExe, vscCli, promptText, workspaceDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(vscExe, [vscCli, 'chat', '-m', 'agent', '-r', promptText], {
      cwd: workspaceDir,
      shell: false,
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', VSCODE_DEV: '' }
    });
    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ code });
      else reject(new Error(stderr.trim() || `VS Code CLI salió con código ${code}`));
    });
  });
}

function buildAgent({
  provider,
  displayName,
  description,
  modelList,
  loadModels,
  schemaSpec,
  workspaceDir,
  runTurn,
  onAbortTask,
  onConfigChanged,
  onSessionAttach
}) {
  let cachedModels = modelList;
  let firstProbe = true;
  const resolveModels = async () => {
    if (firstProbe && cachedModels.length > 0) {
      firstProbe = false;
      return cachedModels;
    }
    firstProbe = false;
    if (loadModels) {
      const fresh = await loadModels().catch(() => []);
      if (Array.isArray(fresh) && fresh.length > 0) cachedModels = fresh;
    }
    return cachedModels;
  };

  return {
    provider,
    displayName,
    description,
    directories: () => [workspaceDir],
    schema: () => schemaSpec ?? { type: 'object', properties: {} },
    defaults: () => (schemaSpec?.properties?.model ? { model: cachedModels[0]?.id ?? 'default' } : {}),
    async probe() {
      const models = await resolveModels();
      return {
        models,
        customizations: [],
        commands: []
      };
    },
    create(start) {
      let currentModel = cachedModels[0]?.id ?? 'default';
      let activeAbort = null;
      let activeTurnId = null;
      let activeStartedAtMs = 0;
      let activeTaskMeta = null;
      let title = 'Nueva conversación';
      let modifiedAt = new Date().toISOString();
      const baseDir = start.cwd ?? workspaceDir;
      const workingDirs = [baseDir, ...(start.additional ?? [])].filter(
        (d) => typeof d === 'string' && d.length > 0
      );
      const uri = start.uri;
      const chatUri = start.chatUri;

      let chat = {
        resource: chatUri,
        title,
        status: STATUS_IDLE,
        modifiedAt,
        turns: Array.isArray(start.seed) ? [...start.seed] : [],
        config: schemaSpec?.properties?.model ? { values: { model: currentModel } } : undefined
      };

      const applyLocal = (action) => {
        modifiedAt = new Date().toISOString();
        chat = chatReducer(chat, action);
        chat.modifiedAt = modifiedAt;
      };

      const applyAndEmit = (action) => {
        applyLocal(action);
        start.emit('chat', action);
      };

      const setLocalModel = (nextModel, emitConfig = false) => {
        if (!nextModel || typeof nextModel !== 'string' || !nextModel.trim()) return;
        const clean = nextModel.trim();
        if (clean === currentModel) return;
        currentModel = clean;
        if (emitConfig && schemaSpec?.properties?.model) {
          applyAndEmit({ type: 'chat/configChanged', config: { model: clean } });
        }
      };

      const cancelActiveLocally = () => {
        if (!activeAbort) return;
        const turnId = activeTurnId;
        const meta = activeTaskMeta;
        const duration = activeStartedAtMs ? Date.now() - activeStartedAtMs : 0;
        activeAbort.abort();
        activeAbort = null;
        activeTurnId = null;
        activeStartedAtMs = 0;
        activeTaskMeta = null;
        if (meta && onAbortTask) {
          void onAbortTask(meta).catch(() => undefined);
        }
        if (turnId) {
          applyLocal({ type: 'chat/turnCancelled', turnId, duration });
        }
        chat = { ...chat, status: STATUS_IDLE };
      };

      const detachAttach = onSessionAttach
        ? onSessionAttach({
          workspaceDir: baseDir,
          chatUri,
          applyAndEmit,
          setTitleLocal(nextTitle) {
            if (!nextTitle) return;
            title = nextTitle;
            chat = { ...chat, title };
            start.emit('session', { type: 'session/titleChanged', title });
          },
          setModelFromHost(nextModel) {
            setLocalModel(nextModel, true);
          },
          getActiveModel: () => currentModel,
          getTurns: () => chat.turns
        })
        : null;

      return {
        uri,
        chatUri,
        models: () => cachedModels,
        agentId: () => uri,
        customizations: () => [],
        allTurns: () => chat.turns,
        status: () => chat.status,
        activity: () => chat.activity,
        title: () => title,
        setTitle(nextTitle) {
          title = nextTitle;
          chat = { ...chat, title };
        },
        modifiedAt: () => modifiedAt,
        workingDirectories: () => workingDirs,
        settings: () => ({ ...(start.settings ?? {}), ...(chat.config?.values ?? {}) }),
        sessionState: () => ({
          lifecycle: 'ready',
          provider,
          title,
          status: chat.status,
          activeClients: [],
          workingDirectories: workingDirs.map((dir) => pathToFileURL(dir).href),
          chats: [
            {
              resource: chatUri,
              title,
              status: chat.status,
              modifiedAt
            }
          ],
          defaultChat: chatUri
        }),
        chatState: () => chat,
        async setConfig(key, value) {
          if (key === 'model' && typeof value === 'string' && value.trim()) {
            const clean = value.trim();
            currentModel = clean;
            chat = {
              ...chat,
              config: { ...(chat.config ?? {}), values: { ...(chat.config?.values ?? {}), model: clean } }
            };
            if (onConfigChanged) {
              await onConfigChanged(key, clean, baseDir);
            }
            return true;
          }
          if (key === 'mode' && typeof value === 'string') {
            chat = {
              ...chat,
              config: { ...(chat.config ?? {}), values: { ...(chat.config?.values ?? {}), mode: value } }
            };
            return true;
          }
          return false;
        },
        changeModel(chosen) {
          if (chosen && typeof chosen.id === 'string' && chosen.id.trim()) {
            currentModel = chosen.id.trim();
          }
        },
        changeAgent() {
          // Single backend per session.
        },
        setDraft(nextDraft) {
          chat = { ...chat, draft: nextDraft };
        },
        confirm: () => false,
        answer: () => false,
        setCustomizationEnabled: async () => false,
        startMcpServer: async () => false,
        stopMcpServer: async () => false,
        sendMessage(turnId, text) {
          cancelActiveLocally();
          const priorTurns = [...chat.turns];
          if (priorTurns.length === 0 && title === 'Nueva conversación') {
            title = titleFromPrompt(text);
            chat = { ...chat, title };
            start.emit('session', { type: 'session/titleChanged', title });
          }

          const controller = new AbortController();
          const startedAtMs = Date.now();
          const startedAt = new Date(startedAtMs).toISOString();
          const partId = `${turnId}-md`;
          const taskMeta = { id: null };
          const modelUsed = currentModel;
          activeAbort = controller;
          activeTurnId = turnId;
          activeStartedAtMs = startedAtMs;
          activeTaskMeta = taskMeta;

          chat = {
            ...chat,
            status: STATUS_IN_PROGRESS,
            modifiedAt: startedAt,
            activeTurn: {
              id: turnId,
              startedAt,
              message: { text, origin: { kind: 'user' }, model: { id: modelUsed } },
              responseParts: []
            }
          };

          void (async () => {
            try {
              const partMeta = await runTurn({
                text,
                model: modelUsed,
                turnId,
                partId,
                startedAtMs,
                priorTurns,
                workspaceDir: baseDir,
                signal: controller.signal,
                taskMeta,
                emitPart(meta) {
                  if (controller.signal.aborted) return;
                  applyAndEmit({
                    type: 'chat/responsePart',
                    turnId,
                    part: { kind: 'markdown', id: partId, content: '', ...(meta ? { _meta: meta } : {}) }
                  });
                },
                pushChunk(content) {
                  if (controller.signal.aborted) return;
                  applyAndEmit({ type: 'chat/delta', turnId, partId, content });
                }
              });

              if (!controller.signal.aborted) {
                applyAndEmit({
                  type: 'chat/turnComplete',
                  turnId,
                  duration: Date.now() - startedAtMs,
                  ...(partMeta && typeof partMeta === 'object' ? { _meta: partMeta } : {})
                });
                chat = { ...chat, status: STATUS_IDLE };
              }
            } catch (err) {
              if (controller.signal.aborted) return;
              applyAndEmit({
                type: 'chat/error',
                turnId,
                duration: Date.now() - startedAtMs,
                part: {
                  kind: 'error',
                  error: {
                    errorType: 'localAgentError',
                    message: err instanceof Error ? err.message : String(err)
                  }
                }
              });
              chat = { ...chat, status: STATUS_ERROR };
            } finally {
              if (activeAbort === controller) {
                activeAbort = null;
                activeTurnId = null;
                activeStartedAtMs = 0;
                activeTaskMeta = null;
              }
            }
          })();
        },
        abort() {
          cancelActiveLocally();
        },
        close() {
          detachAttach?.();
          cancelActiveLocally();
        }
      };
    }
  };
}

async function createAgents(options, workspaceDir, remoteControl = {}) {
  const { tasks, chatActivity, pendingNewVsCode } = remoteControl;
  const agents = [];
  const enableVsc = options.enableVsc ?? false;
  const queueDir = options.queueDir ?? DEFAULT_QUEUE_DIR;
  const pollMs = options.queuePollMs ?? 2000;
  const vscBridgeDir = options.vscBridgeDir ?? DEFAULT_VSC_BRIDGE_DIR;
  const vscStorageRoot = options.vscStorageRoot ?? DEFAULT_VSC_STORAGE_ROOT;
  const vscSyncPollMs = options.vscSyncPollMs ?? 1500;
  const vscActivePollMs = Math.min(vscSyncPollMs, 350);
  const chunkDelayMs = options.chunkDelayMs ?? 120;

  const recordActivity = (turnId, steps) => {
    if (!chatActivity || !turnId || !Array.isArray(steps) || steps.length === 0) return;
    chatActivity.delete(turnId);
    chatActivity.set(turnId, { steps, updatedAt: Date.now() });
    while (chatActivity.size > 16) {
      const oldest = chatActivity.keys().next().value;
      if (oldest === undefined) break;
      chatActivity.delete(oldest);
    }
  };

  if (enableVsc && (options.vscBridgeDir || existsSync(DEFAULT_VSC_EXE))) {
    const loadBridgeModels = async () => {
      const res = await callVsCodeBridge(workspaceDir, 'GET', '/models', undefined, {
        bridgeDir: vscBridgeDir,
        timeoutMs: 2500
      });
      if (res.ok && Array.isArray(res.models) && res.models.length > 0) {
        return res.models.map((m) => ({
          id: m.identifier,
          name: m.name && m.name !== m.identifier ? `${m.name} (${m.identifier})` : m.identifier,
          _meta: { favorite: true, vendor: m.vendor, modelId: m.id, syncedVsCode: true }
        }));
      }
      const fallback = readVsCodeChatFallbackModels();
      if (fallback.length > 0) return fallback;
      return [{ id: 'freellmapi/claude-opus-4-5', name: 'freellmapi/claude-opus-4-5', _meta: { favorite: true } }];
    };

    let initialBridgeStatus = await callVsCodeBridge(workspaceDir, 'GET', '/status', undefined, {
      bridgeDir: vscBridgeDir,
      timeoutMs: 3500
    });
    if (!initialBridgeStatus.ok && existsSync(getBridgeStateFile(workspaceDir, vscBridgeDir))) {
      await new Promise((r) => setTimeout(r, 400));
      initialBridgeStatus = await callVsCodeBridge(workspaceDir, 'GET', '/status', undefined, {
        bridgeDir: vscBridgeDir,
        timeoutMs: 3500
      });
    }
    const detectedVscVersion =
      (initialBridgeStatus.ok && initialBridgeStatus.vscodeVersion) || readInstalledVsCodeVersion();
    const initialModels = await loadBridgeModels();

    const pendingTurnsByDir = new Map();

    agents.unshift(
      buildAgent({
        provider: 'vscode-chat',
        displayName: 'VS Code (sincronizado)',
        description: initialBridgeStatus.ok
          ? `Puente en vivo conectado (VS Code ${detectedVscVersion || 'activo'}). Reutiliza el mismo chat, modelo y terminal en ambos lados.`
          : `Mismo chat y modelo sincronizados con VS Code${detectedVscVersion ? ` (VS Code ${detectedVscVersion})` : ''}. Recarga VS Code una vez (Ctrl+Shift+P → Developer: Reload Window) para activar el puente.`,
        modelList: initialModels,
        loadModels: loadBridgeModels,
        schemaSpec: {
          type: 'object',
          properties: {
            model: { type: 'string', chatMutable: true },
            mode: { type: 'string', chatMutable: true }
          }
        },
        workspaceDir,
        async onConfigChanged(key, value, dir) {
          if (key === 'model') {
            await callVsCodeBridge(dir, 'POST', '/model', { identifier: value }, { bridgeDir: vscBridgeDir });
          }
        },
        onSessionAttach({ workspaceDir: dir, chatUri, applyAndEmit, setModelFromHost, setTitleLocal }) {
          const finishedIds = new Set();
          const trackedPcTurns = new Map();
          const excludeIds = pendingNewVsCode?.get(dir) || null;
          if (excludeIds) pendingNewVsCode.delete(dir);
          let pinnedSessionId = null;
          let titleLocked = Boolean(excludeIds);
          let lastMtime = 0;
          let lastSize = 0;
          let initialized = Boolean(excludeIds);
          let stopped = false;
          let fsWatcher = null;
          let watchDebounce = null;
          let syncTimer = null;

          const pushLiveWsActivity = (turnId, steps, done = false) => {
            if (stopped) return;
            if (done || !Array.isArray(steps) || steps.length === 0) {
              applyAndEmit({ type: 'chat/activityChanged', activity: undefined });
              applyAndEmit({ type: 'chat/backgroundWorkRemoved', id: 'vsc-live-steps' });
              return;
            }
            const latest = steps[steps.length - 1];
            const label = String(latest?.label || '').slice(0, 120);
            applyAndEmit({ type: 'chat/activityChanged', activity: label });
            applyAndEmit({
              type: 'chat/backgroundWorkSet',
              work: {
                id: 'vsc-live-steps',
                kind: 'subagent',
                label,
                startedAt: new Date().toISOString(),
                chat: chatUri,
                _meta: { turnId, steps: steps.slice(-16) }
              }
            });
          };

          const finalizePcTurn = (req, state) => {
            if (req.activitySteps?.length > 0 && req.activitySig !== state.lastActivitySig) {
              state.lastActivitySig = req.activitySig;
              recordActivity(state.turnId, req.activitySteps);
              pushLiveWsActivity(state.turnId, req.activitySteps, req.completed || req.cancelled);
            }
            if (req.responseText.length > state.emittedLen) {
              const delta = req.responseText.slice(state.emittedLen);
              state.emittedLen = req.responseText.length;
              applyAndEmit({ type: 'chat/delta', turnId: state.turnId, partId: state.partId, content: delta });
            } else if (!req.responseText && req.errorMsg && state.emittedLen === 0) {
              state.emittedLen = req.errorMsg.length;
              applyAndEmit({ type: 'chat/delta', turnId: state.turnId, partId: state.partId, content: req.errorMsg });
            }
            if (req.cancelled) {
              pushLiveWsActivity(state.turnId, [], true);
              applyAndEmit({ type: 'chat/turnCancelled', turnId: state.turnId, duration: 0 });
              trackedPcTurns.delete(req.requestId);
              finishedIds.add(req.requestId);
            } else if (req.completed) {
              pushLiveWsActivity(state.turnId, [], true);
              applyAndEmit({ type: 'chat/turnComplete', turnId: state.turnId, duration: 0 });
              trackedPcTurns.delete(req.requestId);
              finishedIds.add(req.requestId);
            }
          };

          const startOrUpdatePcTurn = (req, sessionId) => {
            if (!req.requestId || finishedIds.has(req.requestId)) return;
            let state = trackedPcTurns.get(req.requestId);
            if (!state) {
              const turnId = `vsc-${req.requestId}`;
              const partId = `${turnId}-md`;
              const startedAt = new Date(req.timestamp || Date.now()).toISOString();
              const meta = {
                syncedVsCode: true,
                origin: 'pc',
                sessionId,
                modelId: req.modelId || ''
              };
              applyAndEmit({
                type: 'chat/turnStarted',
                turnId,
                startedAt,
                message: {
                  text: req.text,
                  origin: { kind: 'user' },
                  ...(req.modelId ? { model: { id: req.modelId } } : {})
                }
              });
              applyAndEmit({
                type: 'chat/responsePart',
                turnId,
                part: { kind: 'markdown', id: partId, content: '', _meta: meta }
              });
              state = { turnId, partId, emittedLen: 0, lastActivitySig: '' };
              trackedPcTurns.set(req.requestId, state);
            }
            finalizePcTurn(req, state);
          };

          const settlePendingFromReq = (pending, req, sessionId) => {
            if (!pending.matchedRequestId) {
              pending.matchedRequestId = req.requestId;
              pending.emitPart({
                syncedVsCode: true,
                origin: 'mobile',
                sessionId,
                modelId: req.modelId || pending.model
              });
            }
            if (req.activitySteps?.length > 0 && req.activitySig !== pending.lastActivitySig) {
              pending.lastActivitySig = req.activitySig;
              const mergedSteps = [...(pending.desktopSteps || []), ...req.activitySteps].slice(-16);
              recordActivity(pending.turnId, mergedSteps);
              pending.pushLiveSteps?.(mergedSteps, req.completed || req.cancelled || Boolean(req.errorMsg));
              const mappedSteps = mergedSteps.slice(-6).map((s, idx) => ({
                id: `act-${idx}`,
                label: s.label,
                status: s.done ? 'done' : 'active'
              }));
              tasks?.upsert(`vsc-turn-${pending.startedAtMs}`, {
                status: req.completed ? (req.errorMsg ? 'error' : 'done') : 'working',
                detail: mergedSteps.at(-1)?.label || undefined,
                steps: mappedSteps,
                notify: false
              });
            }
            const delta = req.responseText.slice(pending.emittedLen);
            if (delta) {
              pending.emittedLen = req.responseText.length;
              pending.pushChunk(delta);
            }
            if (req.errorMsg && !pending.finished) {
              pending.finished = true;
              finishedIds.add(req.requestId);
              pendingTurnsByDir.delete(dir);
              pending.pushLiveSteps?.([], true);
              pending.reject(new Error(req.errorMsg));
            } else if (req.cancelled && !pending.finished) {
              pending.finished = true;
              finishedIds.add(req.requestId);
              pendingTurnsByDir.delete(dir);
              pending.pushLiveSteps?.([], true);
              pending.resolve({ syncedVsCode: true, sessionId, modelId: req.modelId });
            } else if (req.completed && !pending.finished) {
              pending.finished = true;
              finishedIds.add(req.requestId);
              pendingTurnsByDir.delete(dir);
              pending.pushLiveSteps?.([], true);
              pending.resolve({ syncedVsCode: true, sessionId, modelId: req.modelId });
            }
          };

          const attachPendingLiveHook = (pending) => {
            if (!pending || pending.pushLiveSteps) return;
            pending.pushLiveSteps = (steps, done = false) => {
              pushLiveWsActivity(pending.turnId, steps, done);
            };
            if (pending.desktopSteps?.length > 0) {
              pushLiveWsActivity(pending.turnId, pending.desktopSteps, false);
            }
          };

          const tickSync = async () => {
            if (stopped) return;
            const pending = pendingTurnsByDir.get(dir);
            attachPendingLiveHook(pending);
            const snap = await readLatestVsCodeChatSession(dir, vscStorageRoot, {
              preferredSessionId: pinnedSessionId,
              excludeSessionIds: pinnedSessionId ? null : excludeIds
            });
            if (!snap || stopped) return;
            if (!pinnedSessionId) pinnedSessionId = snap.sessionId;
            if (pinnedSessionId !== snap.sessionId) return;

            if (snap.mtimeMs === lastMtime && (snap.size ?? 0) === lastSize && initialized) {
              return;
            }
            lastMtime = snap.mtimeMs;
            lastSize = snap.size ?? 0;

            if (snap.selectedModel) {
              setModelFromHost(snap.selectedModel);
            }

            if (!initialized) {
              initialized = true;
              const recent = snap.requests.slice(-15);
              for (const req of recent) {
                if (!req.text) continue;
                // On initial history load, finalize VS Code's serialized value=2 (ambiguous in-flight/cancelled)
                // entries so old interrupted PC turns do not spin forever as active.
                const initReq = req.stateVal === 2 && !req.completed
                  ? { ...req, completed: true, cancelled: true, activitySteps: req.activitySteps.map((s) => ({ ...s, done: true })) }
                  : req;
                startOrUpdatePcTurn(initReq, snap.sessionId);
              }
              if (!titleLocked && recent[0]?.text) {
                setTitleLocal(titleFromPrompt(recent[0].text));
                titleLocked = true;
              }
              return;
            }

            for (const req of snap.requests) {
              if (!req.requestId) continue;

              if (pending && pending.matchedRequestId === req.requestId) {
                settlePendingFromReq(pending, req, snap.sessionId);
                continue;
              }

              if (finishedIds.has(req.requestId)) continue;

              if (
                pending &&
                !pending.matchedRequestId &&
                req.text.trim() === pending.text.trim() &&
                req.timestamp >= pending.startedAtMs - 15_000
              ) {
                settlePendingFromReq(pending, req, snap.sessionId);
                continue;
              }

              // Avoid emitting a colliding PC turn while a mobile turn is still awaiting match.
              if (pending && !req.completed && req.text.trim() === pending.text.trim()) {
                continue;
              }

              if (req.text) {
                if (!titleLocked) {
                  setTitleLocal(titleFromPrompt(req.text));
                  titleLocked = true;
                }
                startOrUpdatePcTurn(req, snap.sessionId);
              }
            }
          };

          const scheduleSync = () => {
            if (stopped || watchDebounce) return;
            watchDebounce = setTimeout(() => {
              watchDebounce = null;
              void tickSync();
            }, 60);
          };

          const scheduleNextPoll = () => {
            if (stopped) return;
            const isActive = Boolean(pendingTurnsByDir.get(dir)) || trackedPcTurns.size > 0;
            syncTimer = setTimeout(() => {
              void tickSync().finally(scheduleNextPoll);
            }, isActive ? vscActivePollMs : vscSyncPollMs);
          };

          void findWorkspaceChatDir(dir, vscStorageRoot).then((csDir) => {
            if (!csDir || stopped) return;
            try {
              fsWatcher = watchFs(csDir, () => scheduleSync());
              fsWatcher.on('error', () => undefined);
            } catch {
              // Fallback interval handles filesystems without fs.watch.
            }
          });

          void tickSync().finally(scheduleNextPoll);
          return () => {
            stopped = true;
            if (syncTimer) clearTimeout(syncTimer);
            if (watchDebounce) clearTimeout(watchDebounce);
            try {
              fsWatcher?.close();
            } catch {
              // Ignore watcher close failure.
            }
            const pending = pendingTurnsByDir.get(dir);
            if (pending && !pending.finished) {
              pending.finished = true;
              pendingTurnsByDir.delete(dir);
              pending.reject(new Error('Sesión cerrada antes de terminar.'));
            }
          };
        },
        async runTurn({ text, model, turnId, startedAtMs, workspaceDir: dir, signal, emitPart, pushChunk }) {
          return await new Promise((resolve, reject) => {
            let partEmitted = false;
            let livePollTimer = null;
            let liveSeq = 0;
            const entry = {
              text,
              model,
              turnId,
              startedAtMs,
              matchedRequestId: null,
              emittedLen: 0,
              lastActivitySig: '',
              desktopSteps: [{ kind: 'progress', label: 'Enviado a VS Code · esperando agente…', done: false }],
              pushLiveSteps: null,
              finished: false,
              emitPart(meta) {
                partEmitted = true;
                emitPart(meta);
              },
              pushChunk(chunk) {
                if (!partEmitted) {
                  partEmitted = true;
                  emitPart({ syncedVsCode: true, origin: 'mobile', modelId: model });
                }
                pushChunk(chunk);
              },
              resolve,
              reject
            };
            // Register BEFORE POST /chat/send so tickSync() cannot steal the request as a PC turn!
            pendingTurnsByDir.set(dir, entry);
            recordActivity(turnId, entry.desktopSteps);
            const liveTaskId = `vsc-turn-${startedAtMs}`;
            tasks?.upsert(liveTaskId, {
              title: titleFromPrompt(text),
              source: 'vscode-chat',
              status: 'working',
              progress: 25,
              detail: `Enviado a VS Code (${model})`,
              steps: [
                { id: 'send', label: 'Mensaje enviado a VS Code', status: 'done' },
                { id: 'run', label: 'Agente trabajando en tu PC', status: 'active' },
                { id: 'reply', label: 'Recibir respuesta y resumen', status: 'pending' }
              ],
              notify: false
            });

            const stopLivePoll = () => {
              if (livePollTimer) {
                clearInterval(livePollTimer);
                livePollTimer = null;
              }
            };

            const onAbort = () => {
              if (!entry.finished) {
                entry.finished = true;
                stopLivePoll();
                pendingTurnsByDir.delete(dir);
                entry.pushLiveSteps?.([], true);
                tasks?.upsert(liveTaskId, {
                  status: 'error',
                  detail: 'Cancelado desde el teléfono.',
                  notify: false
                });
                reject(signal.reason ?? new Error('aborted'));
              }
            };
            signal.addEventListener('abort', onAbort, { once: true });

            // Safety timeout if VS Code has not flushed a turn update after 120s.
            const timeout = setTimeout(() => {
              if (!entry.finished) {
                entry.finished = true;
                stopLivePoll();
                pendingTurnsByDir.delete(dir);
                entry.pushLiveSteps?.([], true);
                if (!partEmitted) {
                  emitPart({ syncedVsCode: true, origin: 'mobile', modelId: model });
                  pushChunk('Mensaje enviado al chat activo de **VS Code**. Sigue esperando respuesta en VS Code.');
                }
                tasks?.upsert(liveTaskId, {
                  status: 'waiting_input',
                  progress: 60,
                  detail: 'Sigue esperando respuesta en VS Code.'
                });
                resolve({ syncedVsCode: true, modelId: model });
              }
            }, 120_000);

            const origResolve = entry.resolve;
            const origReject = entry.reject;
            entry.resolve = (val) => {
              clearTimeout(timeout);
              stopLivePoll();
              signal.removeEventListener('abort', onAbort);
              entry.pushLiveSteps?.([], true);
              tasks?.upsert(liveTaskId, {
                status: 'done',
                progress: 100,
                detail: 'Respuesta completada en VS Code.',
                steps: [
                  { id: 'send', label: 'Mensaje enviado a VS Code', status: 'done' },
                  { id: 'run', label: 'Agente trabajando en tu PC', status: 'done' },
                  { id: 'reply', label: 'Respuesta recibida', status: 'done' }
                ]
              });
              origResolve(val);
            };
            entry.reject = (err) => {
              clearTimeout(timeout);
              stopLivePoll();
              signal.removeEventListener('abort', onAbort);
              entry.pushLiveSteps?.([], true);
              tasks?.upsert(liveTaskId, {
                status: 'error',
                detail: err instanceof Error ? err.message : String(err),
                steps: [
                  { id: 'send', label: 'Mensaje enviado a VS Code', status: 'done' },
                  { id: 'run', label: 'Error en VS Code', status: 'error' },
                  { id: 'reply', label: 'Revisar en PC o móvil', status: 'pending' }
                ]
              });
              origReject(err);
            };

            // Capture baseline live activity seq before sending, then stream real desktop file/terminal events over WS.
            void callVsCodeBridge(dir, 'GET', '/activity/live?since=999999999', undefined, {
              bridgeDir: vscBridgeDir,
              timeoutMs: 1200
            })
              .then((baseline) => {
                if (baseline?.ok && typeof baseline.seq === 'number') liveSeq = baseline.seq;
                return callVsCodeBridge(
                  dir,
                  'POST',
                  '/chat/send',
                  { prompt: text, modelSelector: model },
                  { bridgeDir: vscBridgeDir, timeoutMs: 8000 }
                );
              })
              .then((sent) => {
                if (!sent.ok && !entry.finished) {
                  entry.finished = true;
                  pendingTurnsByDir.delete(dir);
                  entry.reject(new Error(sent.error));
                  return;
                }
                if (entry.finished) return;
                entry.pushLiveSteps?.(entry.desktopSteps, false);
                livePollTimer = setInterval(() => {
                  if (entry.finished) {
                    stopLivePoll();
                    return;
                  }
                  void callVsCodeBridge(
                    dir,
                    'GET',
                    `/activity/live?since=${encodeURIComponent(String(liveSeq))}`,
                    undefined,
                    { bridgeDir: vscBridgeDir, timeoutMs: 1000 }
                  ).then((res) => {
                    if (!res?.ok || entry.finished) return;
                    if (typeof res.seq === 'number' && res.seq > liveSeq) liveSeq = res.seq;
                    if (!Array.isArray(res.events) || res.events.length === 0) return;
                    for (const ev of res.events) {
                      const prev = entry.desktopSteps[entry.desktopSteps.length - 1];
                      if (prev && prev.kind === ev.kind && prev.label === ev.label) {
                        prev.done = Boolean(ev.done);
                      } else {
                        entry.desktopSteps.push({
                          kind: ev.kind === 'tool' ? 'tool' : 'edit',
                          label: String(ev.label || ''),
                          done: Boolean(ev.done)
                        });
                      }
                    }
                    entry.desktopSteps = entry.desktopSteps.slice(-12);
                    recordActivity(turnId, entry.desktopSteps);
                    entry.pushLiveSteps?.(entry.desktopSteps, false);
                    tasks?.upsert(liveTaskId, {
                      status: 'working',
                      progress: Math.min(85, 25 + entry.desktopSteps.length * 8),
                      detail: entry.desktopSteps.at(-1)?.label || undefined,
                      notify: false
                    });
                  });
                }, 400);
              });
          });
        }
      })
    );
  }

  if (enableVsc && (options.queueDir || existsSync(queueDir))) {
    mkdirSync(path.join(queueDir, 'pendientes'), { recursive: true });
    agents.push(
      buildAgent({
        provider: 'agente-vsc',
        displayName: 'VS Code · Cola agente-vsc',
        description: 'Envía la tarea a la cola global de VS Code (hermes.agente-vsc) y devuelve el resultado al completar.',
        modelList: [{ id: 'copilot-worker', name: 'Agente VSC (cola)' }],
        workspaceDir,
        async onAbortTask(meta) {
          if (!meta.id) return;
          const pending = path.join(queueDir, 'pendientes', `${meta.id}.json`);
          if (existsSync(pending)) {
            await unlink(pending).catch(() => undefined);
          }
        },
        async runTurn({ text, model, workspaceDir: dir, signal, taskMeta, emitPart, pushChunk }) {
          emitPart();
          const queued = await enqueueVscTask(queueDir, dir, text, model);
          taskMeta.id = queued.id;
          tasks?.upsert(queued.id, {
            title: titleFromPrompt(text),
            source: 'agente-vsc',
            status: 'working',
            progress: 15,
            detail: 'En cola pendientes de VS Code',
            steps: [
              { id: 'queued', label: 'Tarea enviada a pendientes', status: 'done' },
              { id: 'taken', label: 'Worker de VS Code tomando tarea', status: 'active' },
              { id: 'finish', label: 'Resultado recibido', status: 'pending' }
            ],
            notify: false
          });
          pushChunk(`Tarea enviada a **VS Code (agente-vsc)**.\n\n`);
          pushChunk(`- ID: \`${queued.id}\`\n`);
          pushChunk(`- Estado: \`pendientes\` (aviso enviado a la extensión)\n\n`);
          pushChunk(`Acepta **"Abrir chat"** en VS Code. Esperando respuesta del worker…\n`);

          let sawEnCurso = false;
          while (!signal.aborted) {
            await delay(pollMs, signal);
            const found = await findQueueTask(queueDir, queued.id);
            if (!found) {
              tasks?.upsert(queued.id, {
                status: 'error',
                detail: 'La tarea desapareció de la cola.'
              });
              pushChunk(`\n> La tarea ya no está en la cola (fue movida o eliminada externamente).`);
              return;
            }
            if (found.folder === 'en_curso' && !sawEnCurso) {
              sawEnCurso = true;
              const worker = found.task.worker || 'VS Code';
              tasks?.upsert(queued.id, {
                status: 'working',
                progress: 60,
                detail: `Tomada por ${worker}`,
                steps: [
                  { id: 'queued', label: 'Tarea enviada a pendientes', status: 'done' },
                  { id: 'taken', label: `En curso (${worker})`, status: 'active' },
                  { id: 'finish', label: 'Resultado recibido', status: 'pending' }
                ],
                notify: false
              });
              pushChunk(`\n- Estado: \`en_curso\` (tomada por **${worker}**).\n`);
            }
            if (found.folder === 'completadas' || found.folder === 'fallidas') {
              const ok = found.folder === 'completadas';
              tasks?.upsert(queued.id, {
                status: ok ? 'done' : 'error',
                progress: 100,
                detail: ok ? 'Completada por el worker.' : (found.task.resultado || 'Fallida sin detalle.'),
                steps: [
                  { id: 'queued', label: 'Tarea enviada a pendientes', status: 'done' },
                  { id: 'taken', label: 'Ejecutada por worker', status: 'done' },
                  { id: 'finish', label: ok ? 'Completada' : 'Falló', status: ok ? 'done' : 'error' }
                ]
              });
              pushChunk(`\n**${ok ? 'Completada' : 'Fallida'}**${found.task.worker ? ` por ${found.task.worker}` : ''}:\n\n`);
              pushChunk(found.task.resultado || (ok ? 'OK' : 'Sin detalle de error.'));
              return;
            }
          }
        }
      })
    );
  }

  const openAiBackend = await resolveOpenAiBackend(options);
  if (openAiBackend) {
    const isFreeLlm = openAiBackend.provider === 'freellmapi';
    agents.push(
      buildAgent({
        provider: openAiBackend.provider,
        displayName: isFreeLlm ? 'FreeLLMAPI (directo)' : openAiBackend.displayName,
        description: isFreeLlm
          ? `${openAiBackend.description} Chat directo sin enviar a VS Code.`
          : openAiBackend.description,
        modelList: openAiBackend.models,
        workspaceDir,
        async runTurn({ text, model, priorTurns, signal, emitPart, pushChunk }) {
          emitPart({ syncedVsCode: false, origin: 'direct' });
          const messages = buildOpenAiMessages(priorTurns, text);
          await streamOpenAiCompatible(
            openAiBackend.baseUrl,
            openAiBackend.apiKey,
            model,
            messages,
            pushChunk,
            signal
          );
        }
      })
    );
  }

  agents.push(
    buildAgent({
      provider: 'local-echo',
      displayName: 'Eco local (dev)',
      description: 'Agente simulado en Node 22 para probar streaming, cancelación y cola offline.',
      modelList: [{ id: 'local-echo-v1', name: 'Eco Local v1' }],
      workspaceDir,
      async runTurn({ text, signal, emitPart, pushChunk }) {
        emitPart({ syncedVsCode: false, origin: 'direct' });
        const reply = [
          `[Eco local · Node ${process.version}]\n\n`,
          `Recibido: \`${text.slice(0, 200)}\`\n\n`,
          'Prueba rápida de streaming. Cambia el modelo en el selector inferior para usar **VS Code (sincronizado)** o **FreeLLMAPI**.'
        ];
        for (const chunk of reply) {
          await delay(chunkDelayMs, signal);
          pushChunk(chunk);
        }
      }
    })
  );

  return agents;
}

export async function listQueueCounts(queueDir = DEFAULT_QUEUE_DIR) {
  const counts = {};
  for (const folder of ['pendientes', 'en_curso', 'completadas', 'fallidas']) {
    try {
      const files = await readdir(path.join(queueDir, folder));
      counts[folder] = files.filter((f) => f.endsWith('.json')).length;
    } catch {
      counts[folder] = 0;
    }
  }
  return counts;
}

function parseAllowedOrigins(extraRaw) {
  if (!extraRaw) return [...DEFAULT_ORIGINS];
  const extras = String(extraRaw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_ORIGINS, ...extras]));
}

function writeRawHttpError(socket, status, reason, body, extraHeaders = {}) {
  const payload = Buffer.from(body, 'utf8');
  const headers = [
    `HTTP/1.1 ${status} ${reason}`,
    'Content-Type: text/plain; charset=utf-8',
    `Content-Length: ${payload.length}`,
    'Connection: close',
    ...Object.entries(extraHeaders).map(([k, v]) => `${k}: ${v}`),
    '',
    ''
  ].join('\r\n');
  socket.end(Buffer.concat([Buffer.from(headers, 'utf8'), payload]));
}

function buildUpgradeRequestHead(req) {
  const lines = [`${req.method || 'GET'} ${req.url || '/'} HTTP/1.1`];
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
  }
  lines.push('', '');
  return Buffer.from(lines.join('\r\n'), 'latin1');
}

function createSecurityGate({
  hostAddr,
  port,
  innerPort,
  token,
  origins,
  rateLimiter,
  onSecurityEvent,
  onApiRequest
}) {
  const allowedOrigins = new Set(origins);
  const activeSockets = new Set();

  const applyCors = (req, res) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
  };

  const checkAccess = (req) => {
    const ip = req.socket?.remoteAddress || 'unknown';
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      onSecurityEvent('FOREIGN_ORIGIN', ip, '', `origin=${origin}`);
      return {
        ok: false,
        status: 403,
        reason: 'Forbidden',
        body: `@gate/ws-foreign-origin: this host does not answer a web page at ${origin}`,
        headers: {}
      };
    }

    const ban = rateLimiter.isBanned(ip);
    if (ban.banned) {
      const retryAfter = Math.max(1, Math.ceil(ban.retryAfterMs / 1000));
      onSecurityEvent('AUTH_BANNED', ip, '', `retryAfter=${retryAfter}s`);
      return {
        ok: false,
        status: 429,
        reason: 'Too Many Requests',
        body: 'Too many failed authentication attempts. Try again later.',
        headers: { 'Retry-After': String(retryAfter) }
      };
    }

    const presented = extractPresentedToken(req.url, req.headers.authorization);
    if (!presented || !secureCompare(presented, token)) {
      const next = rateLimiter.recordFailure(ip);
      onSecurityEvent(
        next.banned ? 'AUTH_FAIL_BANNED' : 'AUTH_FAIL',
        ip,
        presented,
        `attempts=${next.attempts}`
      );
      const challenge = presented
        ? 'Bearer realm="ahpd", error="invalid_token"'
        : 'Bearer realm="ahpd"';
      return {
        ok: false,
        status: 401,
        reason: 'Unauthorized',
        body: 'A connection token is required',
        headers: { 'WWW-Authenticate': challenge }
      };
    }

    rateLimiter.clear(ip);
    return { ok: true, ip };
  };

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (req.method === 'OPTIONS') {
      if (origin !== undefined && !allowedOrigins.has(origin)) {
        const ip = req.socket?.remoteAddress || 'unknown';
        onSecurityEvent('FOREIGN_ORIGIN', ip, '', `origin=${origin}`);
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`@gate/ws-foreign-origin: this host does not answer a web page at ${origin}`);
        return;
      }
      applyCors(req, res);
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '600'
      });
      res.end();
      return;
    }

    const check = checkAccess(req);
    if (!check.ok) {
      applyCors(req, res);
      res.writeHead(check.status, {
        'Content-Type': 'text/plain; charset=utf-8',
        ...check.headers
      });
      res.end(check.body);
      return;
    }

    applyCors(req, res);
    if (onApiRequest) {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      if (parsed.pathname.startsWith('/api/')) {
        void onApiRequest(req, res, parsed);
        return;
      }
    }

    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: innerPort,
        method: req.method,
        path: req.url,
        headers: req.headers
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );
    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Bad Gateway');
    });
    req.pipe(proxyReq);
  });

  server.on('connection', (socket) => {
    activeSockets.add(socket);
    socket.on('close', () => activeSockets.delete(socket));
  });

  server.on('upgrade', (req, socket, head) => {
    activeSockets.add(socket);
    socket.on('close', () => activeSockets.delete(socket));

    const check = checkAccess(req);
    if (!check.ok) {
      writeRawHttpError(socket, check.status, check.reason, check.body, check.headers);
      return;
    }

    const upstream = net.connect(innerPort, '127.0.0.1');
    activeSockets.add(upstream);
    const cleanup = () => {
      activeSockets.delete(upstream);
      if (!socket.destroyed) socket.destroy();
      if (!upstream.destroyed) upstream.destroy();
    };
    upstream.on('error', cleanup);
    socket.on('error', cleanup);
    upstream.on('close', () => {
      activeSockets.delete(upstream);
      if (!socket.destroyed) socket.end();
    });
    socket.on('close', () => {
      if (!upstream.destroyed) upstream.end();
    });
    upstream.on('connect', () => {
      upstream.write(buildUpgradeRequestHead(req));
      if (head && head.length > 0) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
  });

  return {
    async listen() {
      await new Promise((resolve, reject) => {
        const onErr = (err) => reject(err);
        server.once('error', onErr);
        server.listen(port, hostAddr, () => {
          server.removeListener('error', onErr);
          resolve();
        });
      });
      const addr = server.address();
      return typeof addr === 'object' && addr ? addr.port : port;
    },
    close() {
      return new Promise((resolve) => {
        for (const s of activeSockets) {
          s.destroy();
        }
        activeSockets.clear();
        server.close(() => resolve());
      });
    }
  };
}

export async function startLocalHost(options = {}) {
  const port = resolvePort(options.port ?? process.env.AHP_HOST_PORT);
  const hostAddr = String(options.host ?? process.env.AHP_HOST_BIND ?? '127.0.0.1').trim() || '127.0.0.1';
  const auth = await loadOrCreateHostAuth({
    authFile: options.authFile ?? DEFAULT_AUTH_FILE,
    envToken: options.token ?? process.env.AHP_HOST_TOKEN,
    rotateKey: options.rotateKey ?? false
  });
  const workspaceDir = options.workspaceDir ?? process.cwd();
  const origins = options.origins ?? parseAllowedOrigins(process.env.AHP_ALLOWED_ORIGINS);
  const rateLimiter = options.rateLimiter ?? createRateLimiter(options.rateLimit);
  const onSecurityEvent = options.onSecurityEvent ?? logSecurityEvent;

  const alerts = createAlertStore({
    ntfyUrl: options.ntfyUrl ?? process.env.AHP_NTFY_URL ?? ''
  });
  const tasks = createTaskPlanStore({ alertStore: alerts });
  const chatActivity = new Map();
  const pendingNewVsCode = new Map();
  const approvals = createApprovalStore({
    workspaceDir,
    taskStore: tasks,
    alertStore: alerts,
    executor: options.approvalExecutor
  });

  const agents = await createAgents(options, workspaceDir, { tasks, chatActivity, pendingNewVsCode });
  const enableTerminals = options.enableTerminals ?? true;
  const vscBridgeDir = options.vscBridgeDir ?? DEFAULT_VSC_BRIDGE_DIR;
  const vscStorageRoot = options.vscStorageRoot ?? DEFAULT_VSC_STORAGE_ROOT;
  const vscTerminalPollMs = options.vscTerminalPollMs ?? 700;
  const baseTerminals = enableTerminals ? shellTerminals() : null;
  const homeDirNorm = normalizeWorkspacePath(process.env.HOME || process.env.USERPROFILE || homedir());
  const terminals = baseTerminals
    ? {
      create(asked) {
        if (
          typeof asked.uri === 'string' &&
          asked.uri.startsWith('ahp-terminal:/vscode') &&
          existsSync(getBridgeStateFile(workspaceDir, vscBridgeDir))
        ) {
          return createLinkedVsCodeTerminal({
            asked,
            workspaceDir,
            vscBridgeDir,
            pollMs: vscTerminalPollMs
          });
        }
        const rawCwd = typeof asked.cwd === 'string' ? asked.cwd : '';
        const useWorkspace =
          !rawCwd || rawCwd === '/' || normalizeWorkspacePath(rawCwd) === homeDirNorm;
        return baseTerminals.create({
          ...asked,
          cwd: useWorkspace ? workspaceDir : rawCwd
        });
      }
    }
    : undefined;

  const host = createHost({
    path: workspaceDir,
    hostName: 'vsc-local-host',
    agents,
    sessions: memorySessions(),
    resources: createSafeResources(),
    ...(terminals ? { terminals } : {})
  });

  const listener = await listen(
    {
      port: 0,
      host: '127.0.0.1',
      token: auth.token,
      origins
    },
    (peer, principal, root, opened) => host.accept(peer, principal, root, opened)
  );

  const gate = createSecurityGate({
    hostAddr,
    port,
    innerPort: listener.port,
    token: auth.token,
    origins,
    rateLimiter,
    onSecurityEvent,
    onApiRequest: (req, res, parsedUrl) =>
      handleRemoteApi({
        req,
        res,
        urlPath: parsedUrl.pathname,
        searchParams: parsedUrl.searchParams,
        workspaceDir,
        blockedRe: BLOCKED_READ_NAMES,
        approvals,
        tasks,
        alerts,
        onForwardComment: async (task, comment) => {
          const sent = await callVsCodeBridge(
            workspaceDir,
            'POST',
            '/chat/send',
            { prompt: `[Comentario al plan "${task.title}"]: ${comment.text}` },
            { bridgeDir: vscBridgeDir, timeoutMs: 5000 }
          );
          return Boolean(sent.ok);
        },
        onNewVsCodeChat: async () => {
          const existingIds = await listVsCodeChatSessionIds(workspaceDir, vscStorageRoot);
          const sent = await callVsCodeBridge(
            workspaceDir,
            'POST',
            '/chat/new',
            undefined,
            { bridgeDir: vscBridgeDir, timeoutMs: 4000 }
          );
          if (sent.ok) {
            pendingNewVsCode.set(workspaceDir, new Set(existingIds));
          }
          return { bridgeOpened: Boolean(sent.ok) };
        },
        onSyncVsCodeEdit: async (action, relPath) => {
          const route = action === 'accept' ? '/edits/accept' : '/edits/reject';
          const res = await callVsCodeBridge(
            workspaceDir,
            'POST',
            route,
            { path: relPath },
            { bridgeDir: vscBridgeDir, timeoutMs: 5000 }
          );
          return Boolean(res.ok);
        },
        extraOverview: () => ({
          chatActivity: Object.fromEntries(chatActivity.entries())
        })
      })
  });

  let actualPort;
  try {
    actualPort = await gate.listen();
  } catch (err) {
    await listener.close();
    await host.close();
    throw err;
  }

  const connectHost = hostAddr === '0.0.0.0' || hostAddr === '::' ? '127.0.0.1' : hostAddr;
  const wsUrl = `ws://${connectHost}:${actualPort}`;
  return {
    port: actualPort,
    host: hostAddr,
    hostId: auth.hostId,
    token: auth.token,
    authSource: auth.source,
    agents: agents.map((a) => ({ provider: a.provider, displayName: a.displayName })),
    providers: agents.map((a) => a.provider),
    provider: agents[0].provider,
    wsUrl,
    remoteControl: { alerts, tasks, approvals },
    async close() {
      await gate.close();
      await listener.close();
      await host.close();
    }
  };
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  const rotateKey = process.argv.includes('--rotate-key');
  const running = await startLocalHost({ enableVsc: true, rotateKey });
  const isLoopback = running.host === '127.0.0.1' || running.host === 'localhost' || running.host === '::1';
  console.log(
    `AHP local host listo en ${running.wsUrl} (bind ${running.host}${isLoopback ? ', solo loopback' : ', RED LOCAL: ws:// sin cifrado TLS'})`
  );
  console.log(`ID de equipo: ${running.hostId}`);
  if (running.authSource === 'env') {
    console.log('Clave de acceso: definida mediante AHP_HOST_TOKEN (no se muestra en logs).');
  } else {
    console.log(`Clave fija (${running.authSource}): ${running.token}`);
    console.log('(Para regenerarla en cualquier momento: npm run host -- --rotate-key)');
    if (!isLoopback) {
      console.warn(
        '[SECURITY] Host expuesto fuera de loopback con clave de 8 dígitos. Usa LAN solo en red de confianza; para túneles públicos define AHP_HOST_TOKEN (>=16 caracteres, ideal 32+ bytes).'
      );
    }
  }
  console.log(`Workspace servido: ${process.cwd()}`);
  console.log(`Proveedores activos: ${running.providers.join(', ')}`);

  const shutdown = async () => {
    console.log('\nCerrando AHP local host...');
    await running.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
