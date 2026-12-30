'use strict';

const vscode = require('vscode');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const EXT_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version || '0.4.1';
  } catch {
    return '0.4.1';
  }
})();
const HOST_PORT = 8765;
const DEV_PORT = 5173;
const ADB_PORT = 5037;
const HOST_WS_URL = `ws://127.0.0.1:${HOST_PORT}`;
const DEV_WEB_URL = `http://127.0.0.1:${DEV_PORT}`;
const MAX_TERM_BUFFER = 60_000;
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

const STRINGS = {
  es: {
    keyLabel: 'Clave',
    noKeyYet: 'Clave: sin generar aún',
    noKeyYetStart: 'Clave: sin generar aún (enciende el servicio primero)',
    statusPartial: 'PARCIAL',
    tooltipTitle: 'VSC Mobile v{ver} (click para panel de control)',
    tooltipLanUrl: 'URL Red (LAN): {url}',
    tooltipLanOff: 'Modo Red (LAN): OFF',
    tooltipKeyHidden: 'Clave: oculta (click para ver o copiar)',
    tooltipBridge: 'Puente VS Code: {state}',
    tooltipHost: 'Host AHP ({port}): {state}',
    tooltipWeb: 'Web App ({port}): {state}',
    tooltipAdb: 'ADB Server ({port}): {state}',
    tooltipExternal: 'ON (externo)',
    tooltipHostId: 'ID equipo: {id}',
    tooltipNoAuth: 'Sin host-auth.json todavía',
    termReadyBanner: '\n[Terminal 2 vías "VSC Mobile" lista · Start-Transcript activo]\n',
    termMobileLabel: 'Móvil',
    termNoShellInt: '(Ejecutado en VS Code. Sin shellIntegration ni transcript no se recibe salida PC → móvil.)\n',
    errMissingProject: 'VSC Mobile: no se encontró host/server.mjs. Usa "Configurar ruta del proyecto" en el panel.',
    msgStarted: 'VSC Mobile encendido. Revisa el ícono en la barra inferior.',
    msgStoppedExternal: 'VSC Mobile: procesos propios detenidos, pero hay un servidor externo aún escuchando en 8765 o 5173.',
    msgStopped: 'VSC Mobile apagado.',
    btnCopyLan: 'Copiar URL Red',
    btnCopyKey: 'Copiar clave',
    btnCopyUsb: 'Copiar URL USB',
    btnViewLogs: 'Ver logs',
    copiedKey: 'Clave copiada: {val}',
    copiedLan: 'URL Red copiada: {val}',
    copiedUsb: 'URL USB copiada: {val}',
    statusLanUrl: 'URL Red: {url}',
    statusBridgeLine: 'Puente: {b} · Host({hp}): {h} · Web({dp}): {w} · ADB: {a}',
    tunnelActive: 'Ya hay un Dev Tunnel gestionado activo.',
    tunnelStopBtn: 'Detener túnel',
    tunnelStopped: 'Dev Tunnel detenido.',
    tunnelMissingCli: 'Microsoft Dev Tunnel CLI no está instalado en PATH.',
    tunnelDocsBtn: 'Ver instrucciones',
    tunnelDownloadBtn: 'Descargar (GitHub)',
    tunnelNeedsToken: 'Por seguridad, no se permite abrir un túnel público con la clave de 8 dígitos. Define AHP_HOST_TOKEN (>=16 caracteres, recomendado 32+ bytes) antes de iniciar Dev Tunnel.',
    tunnelLoginMsg: 'Completa devtunnel user login en la terminal y vuelve a elegir Microsoft Dev Tunnel.',
    tunnelStarted: 'Dev Tunnel activo. URL copiada: {url}',
    rotateMissingPath: 'Configura primero la ruta del proyecto VSC Mobile.',
    rotateConfirmMsg: '¿Regenerar la clave fija? Los teléfonos tendrán que pegar la nueva clave una vez.',
    rotateConfirmBtn: 'Sí, rotar clave',
    pickProjectTitle: 'Selecciona la carpeta del proyecto VSC Mobile (contiene host/server.mjs)',
    pickProjectInvalid: 'Esa carpeta no contiene host/server.mjs.',
    pickProjectDone: 'Ruta configurada: {dir}',
    menuLanUrlLabel: '$(radio-tower) URL Red (sin cable): {url}',
    menuLanUrlDesc: 'Click para copiar · Conecta directo por Wi-Fi/red sin ADB',
    menuUsbUrlLabel: '$(link) URL USB: {url}',
    menuUsbUrlDesc: 'Web: {web} · Click para copiar URL',
    menuKeyLabel: '$(key) Clave: {key}',
    menuKeyDescWithId: 'ID: {id} · Click para copiar clave',
    menuKeyDescEmpty: 'Enciende el servicio para generar la clave de 8 dígitos',
    menuLanOn: '$(globe) Modo Red local (LAN): ACTIVADO',
    menuLanOff: '$(lock) Modo Red local (LAN): DESACTIVADO',
    menuLanDesc: 'Permite conectar por IP local sin cable USB ni ADB (ws:// sin cifrado TLS)',
    menuTunnelLabel: '$(link-external) Remoto: Microsoft Dev Tunnel',
    menuTunnelDesc: 'Crea un túnel seguro wss:// para conectar por internet sin cable ni IP local',
    menuStartLabel: '$(play) Encender todo',
    menuStartDesc: 'Host AHP + Web App + Puente + Túneles ADB',
    menuStopLabel: '$(debug-stop) Apagar todo',
    menuStopDesc: 'Detiene los servicios gestionados por la extensión',
    menuRestartLabel: '$(refresh) Reiniciar todo',
    menuRestartDesc: 'Apaga y vuelve a encender limpio',
    menuStatusLabel: '$(info) Ver estado, URL y clave',
    menuStatusDesc: 'Muestra la notificación con botones de copia',
    menuRotateLabel: '$(sync) Rotar clave fija',
    menuRotateDesc: 'Invalida la clave anterior y genera una nueva',
    menuMirrorLabel: '$(terminal) Abrir terminal enlazada 2 vías (VSC Mobile)',
    menuMirrorDesc: 'Espeja PC ↔ móvil incluso sin shellIntegration (Start-Transcript)',
    menuAdbLabel: '$(plug) Reaplicar túneles USB (adb reverse)',
    menuAdbDesc: 'Reabre puertos 5173 y 8765 al teléfono conectado',
    menuAutoOn: '$(check) Auto-iniciar con VS Code: ACTIVADO',
    menuAutoOff: '$(circle-slash) Auto-iniciar con VS Code: DESACTIVADO',
    menuAutoDesc: 'Cambiar si arranca solo al abrir VS Code',
    menuPathLabel: '$(folder-opened) Configurar ruta del proyecto',
    menuPathEmpty: 'Sin configurar',
    menuLangLabel: '$(globe) Idioma / Language: {current}',
    menuLangDesc: 'Cambiar entre Auto (VS Code), Español e Inglés',
    menuLogsLabel: '$(output) Ver logs',
    menuLogsDesc: 'Abre el canal de salida VSC Mobile',
    menuPlaceholder: 'Puente: {b} · Host({hp}): {h} · Web({dp}): {w} · Red: {lan}',
    msgLanToggled: 'Modo Red local (LAN): {state}. Reiniciando servicio...',
    msgAutoToggled: 'Auto-iniciar con VS Code: {state}.',
    msgNoKeyYet: 'Aún no hay clave generada. Usa "Encender todo" primero.',
    msgMirrorUnix: 'En macOS/Linux VS Code usa shellIntegration de forma nativa en todas las terminales.',
    stateOn: 'ACTIVADO',
    stateOff: 'DESACTIVADO',
    langPickTitle: 'Idioma de VSC Mobile Bridge',
    langAuto: 'Auto (seguir idioma de VS Code)',
    langChanged: 'Idioma actualizado: {name}',
    actEditing: 'Editando {file}',
    actSaved: 'Guardado {file}'
  },
  en: {
    keyLabel: 'Key',
    noKeyYet: 'Key: not generated yet',
    noKeyYetStart: 'Key: not generated yet (start the service first)',
    statusPartial: 'PARTIAL',
    tooltipTitle: 'VSC Mobile v{ver} (click for control panel)',
    tooltipLanUrl: 'LAN URL: {url}',
    tooltipLanOff: 'LAN mode: OFF',
    tooltipKeyHidden: 'Key: hidden (click to view or copy)',
    tooltipBridge: 'VS Code bridge: {state}',
    tooltipHost: 'AHP Host ({port}): {state}',
    tooltipWeb: 'Web App ({port}): {state}',
    tooltipAdb: 'ADB Server ({port}): {state}',
    tooltipExternal: 'ON (external)',
    tooltipHostId: 'Device ID: {id}',
    tooltipNoAuth: 'No host-auth.json yet',
    termReadyBanner: '\n[2-way terminal "VSC Mobile" ready · Start-Transcript active]\n',
    termMobileLabel: 'Mobile',
    termNoShellInt: '(Sent to VS Code. Without shellIntegration or transcript, PC → mobile output is unavailable.)\n',
    errMissingProject: 'VSC Mobile: host/server.mjs not found. Use "Configure project path" in the panel.',
    msgStarted: 'VSC Mobile started. Check the status bar item.',
    msgStoppedExternal: 'VSC Mobile: managed processes stopped, but an external server is still listening on 8765 or 5173.',
    msgStopped: 'VSC Mobile stopped.',
    btnCopyLan: 'Copy LAN URL',
    btnCopyKey: 'Copy key',
    btnCopyUsb: 'Copy USB URL',
    btnViewLogs: 'View logs',
    copiedKey: 'Key copied: {val}',
    copiedLan: 'LAN URL copied: {val}',
    copiedUsb: 'USB URL copied: {val}',
    statusLanUrl: 'LAN URL: {url}',
    statusBridgeLine: 'Bridge: {b} · Host({hp}): {h} · Web({dp}): {w} · ADB: {a}',
    tunnelActive: 'A managed Dev Tunnel is already running.',
    tunnelStopBtn: 'Stop tunnel',
    tunnelStopped: 'Dev Tunnel stopped.',
    tunnelMissingCli: 'Microsoft Dev Tunnel CLI is not installed in PATH.',
    tunnelDocsBtn: 'View docs',
    tunnelDownloadBtn: 'Download (GitHub)',
    tunnelNeedsToken: 'For security, public tunnels cannot use the 8-digit key. Set AHP_HOST_TOKEN (>=16 chars, 32+ random bytes recommended) before starting Dev Tunnel.',
    tunnelLoginMsg: 'Finish devtunnel user login in the terminal and select Microsoft Dev Tunnel again.',
    tunnelStarted: 'Dev Tunnel active. URL copied: {url}',
    rotateMissingPath: 'Configure the VSC Mobile project path first.',
    rotateConfirmMsg: 'Regenerate the fixed key? Phones will need to paste the new key once.',
    rotateConfirmBtn: 'Yes, rotate key',
    pickProjectTitle: 'Select the VSC Mobile project folder (containing host/server.mjs)',
    pickProjectInvalid: 'That folder does not contain host/server.mjs.',
    pickProjectDone: 'Project path set: {dir}',
    menuLanUrlLabel: '$(radio-tower) LAN URL (wireless): {url}',
    menuLanUrlDesc: 'Click to copy · Direct Wi-Fi/LAN without ADB',
    menuUsbUrlLabel: '$(link) USB URL: {url}',
    menuUsbUrlDesc: 'Web: {web} · Click to copy URL',
    menuKeyLabel: '$(key) Key: {key}',
    menuKeyDescWithId: 'ID: {id} · Click to copy key',
    menuKeyDescEmpty: 'Start the service to generate the 8-digit key',
    menuLanOn: '$(globe) Local network (LAN): ENABLED',
    menuLanOff: '$(lock) Local network (LAN): DISABLED',
    menuLanDesc: 'Allow direct LAN IP connections without USB or ADB (ws:// without TLS)',
    menuTunnelLabel: '$(link-external) Remote: Microsoft Dev Tunnel',
    menuTunnelDesc: 'Open a wss:// tunnel to connect over the internet',
    menuStartLabel: '$(play) Start all',
    menuStartDesc: 'AHP Host + Web App + Bridge + ADB tunnels',
    menuStopLabel: '$(debug-stop) Stop all',
    menuStopDesc: 'Stop services managed by the extension',
    menuRestartLabel: '$(refresh) Restart all',
    menuRestartDesc: 'Stop and start fresh',
    menuStatusLabel: '$(info) View status, URL, and key',
    menuStatusDesc: 'Show notification with copy buttons',
    menuRotateLabel: '$(sync) Rotate fixed key',
    menuRotateDesc: 'Invalidate the previous key and generate a new one',
    menuMirrorLabel: '$(terminal) Open 2-way linked terminal (VSC Mobile)',
    menuMirrorDesc: 'Mirror PC ↔ mobile even without shellIntegration (Start-Transcript)',
    menuAdbLabel: '$(plug) Reapply USB tunnels (adb reverse)',
    menuAdbDesc: 'Reopen ports 5173 and 8765 to the connected phone',
    menuAutoOn: '$(check) Auto-start with VS Code: ENABLED',
    menuAutoOff: '$(circle-slash) Auto-start with VS Code: DISABLED',
    menuAutoDesc: 'Toggle automatic startup when VS Code opens',
    menuPathLabel: '$(folder-opened) Configure project path',
    menuPathEmpty: 'Not configured',
    menuLangLabel: '$(globe) Language / Idioma: {current}',
    menuLangDesc: 'Switch between Auto (VS Code), English, and Spanish',
    menuLogsLabel: '$(output) View logs',
    menuLogsDesc: 'Open the VSC Mobile output channel',
    menuPlaceholder: 'Bridge: {b} · Host({hp}): {h} · Web({dp}): {w} · LAN: {lan}',
    msgLanToggled: 'Local network (LAN): {state}. Restarting service...',
    msgAutoToggled: 'Auto-start with VS Code: {state}.',
    msgNoKeyYet: 'No key generated yet. Use "Start all" first.',
    msgMirrorUnix: 'On macOS/Linux VS Code uses shellIntegration natively in terminals.',
    stateOn: 'ENABLED',
    stateOff: 'DISABLED',
    langPickTitle: 'VSC Mobile Bridge Language',
    langAuto: 'Auto (follow VS Code language)',
    langChanged: 'Language updated: {name}',
    actEditing: 'Editing {file}',
    actSaved: 'Saved {file}'
  }
};

function getLanguageSetting() {
  const raw = String(vscode.workspace.getConfiguration('vscMobileBridge').get('language', 'auto') || 'auto');
  return raw === 'es' || raw === 'en' ? raw : 'auto';
}

function getLang() {
  const pref = getLanguageSetting();
  if (pref === 'es' || pref === 'en') return pref;
  return String(vscode.env.language || '').toLowerCase().startsWith('es') ? 'es' : 'en';
}

function t(key, vars) {
  const lang = getLang();
  let text = (STRINGS[lang] && STRINGS[lang][key]) || STRINGS.en[key] || key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.split(`{${k}}`).join(String(v));
    }
  }
  return text;
}

let extContext = null;
let output = null;
let statusBar = null;
let statusTimer = null;

// Bridge HTTP server state
let server = null;
let stateFilePath = null;
let activeToken = '';
let activePort = 0;

// Managed child processes
let hostProc = null;
let devProc = null;
let adbProc = null;
let tunnelProc = null;
let lifecycleBusy = false;

// Linked integrated terminal state (in-memory capped mirror)
let termBuffer = '';
let termBaseOffset = 0;
let termClearSeq = 0;
let termCwd = '';
let recentMobileCmds = [];
let warnedNoShellInt = false;

// Fast model cache & lightweight live desktop activity buffer
const MODELS_CACHE_TTL_MS = 60_000;
const MAX_LIVE_ACTIVITY = 40;
let modelsCache = { at: 0, list: [] };
let liveActivitySeq = 0;
let liveActivityEvents = [];
const editDebounceTimers = new Map();
const IGNORED_ACTIVITY_RE = /(?:^|[\\/])(node_modules|\.git|\.vsc-bridge|dist|build)(?:[\\/]|$)/i;
const BLOCKED_EDIT_NAMES_RE = /^(\.env(\..+)?|.*\.(jks|keystore|pem|p12|pfx)|id_rsa.*)$/i;

function resolveSafeWorkspaceFile(relPath) {
  const ws = getWorkspacePath();
  if (!ws || typeof relPath !== 'string') return null;
  const cleaned = relPath.replace(/\\/g, '/').trim();
  if (!cleaned || cleaned.includes('\0') || path.isAbsolute(cleaned) || /^[a-zA-Z]:/.test(cleaned)) {
    return null;
  }
  const root = path.resolve(ws);
  const full = path.resolve(root, cleaned);
  const rel = path.relative(root, full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const parts = rel.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.some((p) => BLOCKED_EDIT_NAMES_RE.test(p))) return { blocked: true, rel: rel.replace(/\\/g, '/') };
  return { full, rel: rel.replace(/\\/g, '/'), blocked: false };
}

function recordLiveActivity(kind, label, done = false) {
  const cleanLabel = String(label || '').replace(/\s+/g, ' ').trim().slice(0, 110);
  if (!cleanLabel) return;
  const last = liveActivityEvents[liveActivityEvents.length - 1];
  if (last && last.kind === kind && last.label === cleanLabel) {
    last.done = Boolean(done);
    last.ts = Date.now();
    liveActivitySeq += 1;
    last.seq = liveActivitySeq;
    return;
  }
  liveActivitySeq += 1;
  liveActivityEvents.push({ seq: liveActivitySeq, kind, label: cleanLabel, done: Boolean(done), ts: Date.now() });
  if (liveActivityEvents.length > MAX_LIVE_ACTIVITY) {
    liveActivityEvents.splice(0, liveActivityEvents.length - MAX_LIVE_ACTIVITY);
  }
}

function relWorkspaceFile(fsPath) {
  const ws = getWorkspacePath();
  if (!ws || !fsPath) return '';
  const rel = path.relative(ws, fsPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return '';
  const norm = rel.replace(/\\/g, '/');
  if (IGNORED_ACTIVITY_RE.test(norm)) return '';
  return norm;
}

// Fallback real-time mirror for terminals without VS Code shellIntegration
// (e.g. Windows 10 LTSB Build 14393 / legacy ConHost without ConPTY).
let transcriptTerm = null;
let transcriptPath = '';
let transcriptOffset = 0;
let transcriptTimer = null;
let transcriptInBanner = false;

function log(line) {
  if (!output) return;
  const stamp = new Date().toLocaleTimeString();
  output.appendLine(`[${stamp}] ${line}`);
}

function normalizeWorkspace(dir) {
  return path.resolve(dir).replace(/[\\/]+$/, '').toLowerCase();
}

function getWorkspacePath() {
  return vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath || '';
}

function isValidProjectDir(dir) {
  if (!dir || typeof dir !== 'string') return false;
  return fs.existsSync(path.join(dir, 'host', 'server.mjs'));
}

function resolveProjectDir() {
  const ws = getWorkspacePath();
  if (isValidProjectDir(ws)) {
    const cfg = vscode.workspace.getConfiguration('vscMobileBridge');
    if (!cfg.get('projectPath')) {
      void cfg.update('projectPath', ws, vscode.ConfigurationTarget.Global);
    }
    return ws;
  }
  const configured = String(
    vscode.workspace.getConfiguration('vscMobileBridge').get('projectPath') || ''
  ).trim();
  if (isValidProjectDir(configured)) return configured;
  const remembered = extContext?.globalState.get('projectPath');
  if (typeof remembered === 'string' && isValidProjectDir(remembered)) return remembered;
  return '';
}

function getLanIpv4() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (!Array.isArray(list)) continue;
    const isVirtual = /radmin|vethernet|wsl|docker|virtualbox|vmware|hyper-v|loopback|tailscale/i.test(name);
    for (const info of list) {
      if (info && info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
        candidates.push({ name, address: info.address, isVirtual });
      }
    }
  }
  const real = candidates.find((c) => !c.isVirtual);
  return (real || candidates[0])?.address || '';
}

function getLanWsUrl() {
  const ip = getLanIpv4();
  return ip ? `ws://${ip}:${HOST_PORT}` : '';
}

function isAllowLanEnabled() {
  return Boolean(vscode.workspace.getConfiguration('vscMobileBridge').get('allowLan', false));
}

function readAuthFile(projectDir) {
  if (!projectDir) return null;
  const authPath = path.join(projectDir, '.vsc-bridge', 'host-auth.json');
  if (!fs.existsSync(authPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(authPath, 'utf8'));
  } catch {
    return null;
  }
}

function isProcAlive(proc) {
  return Boolean(proc && proc.exitCode === null && !proc.killed);
}

function killTree(proc) {
  if (!proc || !proc.pid) return Promise.resolve();
  return new Promise((resolve) => {
    if (proc.exitCode !== null) {
      resolve();
      return;
    }
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      });
      killer.on('error', () => {
        try {
          proc.kill();
        } catch {
          // Ignore kill errors.
        }
        resolve();
      });
      killer.on('close', () => resolve());
      return;
    }
    try {
      proc.kill('SIGTERM');
    } catch {
      // Ignore kill errors.
    }
    setTimeout(resolve, 250);
  });
}

function probePort(port, timeoutMs = 450) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish(true));
    socket.on('timeout', () => finish(false));
    socket.on('error', () => finish(false));
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runQuickCmd(cmd, args, cwd, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let finished = false;
    const child = spawn(cmd, args, {
      cwd: cwd || undefined,
      windowsHide: true,
      shell: false
    });
    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        try {
          child.kill();
        } catch {
          // Ignore timeout kill error.
        }
        resolve({ code: -1, stdout, stderr: 'timeout' });
      }
    }, timeoutMs);
    child.stdout?.on('data', (c) => {
      stdout += String(c);
    });
    child.stderr?.on('data', (c) => {
      stderr += String(c);
    });
    child.on('error', (err) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        resolve({ code: -1, stdout, stderr: err.message });
      }
    });
    child.on('close', (code) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        resolve({ code: code ?? 0, stdout, stderr });
      }
    });
  });
}

function resolveNodeExecutable() {
  const candidates = [
    process.platform === 'win32' ? 'C:\\Program Files\\nodejs\\node.exe' : '/usr/local/bin/node',
    '/usr/bin/node',
    'node'
  ];
  for (const c of candidates) {
    if (c === 'node' || fs.existsSync(c)) return c;
  }
  return 'node';
}

function stripAnsi(text) {
  return String(text || '').replace(ANSI_ESCAPE_RE, '');
}

function appendTermOutput(chunk) {
  const clean = stripAnsi(chunk);
  if (!clean) return;
  termBuffer += clean;
  if (termBuffer.length > MAX_TERM_BUFFER) {
    const drop = termBuffer.length - MAX_TERM_BUFFER;
    termBuffer = termBuffer.slice(drop);
    termBaseOffset += drop;
  }
}

function stripTranscriptChunk(rawText) {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  const kept = [];
  for (const line of lines) {
    if (/^\*{10,}$/.test(line.trim())) {
      transcriptInBanner = !transcriptInBanner;
      continue;
    }
    if (transcriptInBanner) continue;
    kept.push(line);
  }
  return kept.join('\n');
}

function stopTranscriptMirror(removeFile = false) {
  if (transcriptTimer) {
    clearInterval(transcriptTimer);
    transcriptTimer = null;
  }
  if (removeFile && transcriptPath) {
    try {
      if (fs.existsSync(transcriptPath)) fs.unlinkSync(transcriptPath);
    } catch {
      // Ignore cleanup errors.
    }
  }
  transcriptTerm = null;
  transcriptPath = '';
  transcriptOffset = 0;
  transcriptInBanner = false;
}

function readTranscriptDelta() {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return;
  try {
    const stat = fs.statSync(transcriptPath);
    if (stat.size <= transcriptOffset) return;
    const len = stat.size - transcriptOffset;
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(len);
    try {
      fs.readSync(fd, buf, 0, len, transcriptOffset);
    } finally {
      fs.closeSync(fd);
    }
    transcriptOffset = stat.size;
    // PowerShell 5.1 writes UTF-8 (strip BOM if present at start).
    let chunk = buf.toString('utf8').replace(/^\uFEFF/, '');
    chunk = stripTranscriptChunk(chunk);
    if (!chunk.trim()) return;
    const promptRe = /^PS\s+([A-Za-z]:\\[^>]*?)>\s*/gm;
    let m;
    while ((m = promptRe.exec(chunk)) !== null) {
      termCwd = m[1].trim();
    }
    appendTermOutput(chunk);
  } catch {
    // Ignore transient lock while PowerShell flushes.
  }
}

function ensureTranscriptTerminal() {
  if (process.platform !== 'win32') return null;
  if (transcriptTerm && (vscode.window.terminals || []).includes(transcriptTerm)) {
    transcriptTerm.show(true);
    return transcriptTerm;
  }
  stopTranscriptMirror(true);
  const hash = crypto.createHash('sha1').update(normalizeWorkspace(getWorkspacePath() || 'global')).digest('hex').slice(0, 8);
  transcriptPath = path.join(os.tmpdir(), `vsc-mobile-term-${hash}.log`);
  transcriptOffset = 0;
  transcriptInBanner = false;
  try {
    if (fs.existsSync(transcriptPath)) fs.unlinkSync(transcriptPath);
  } catch {
    // Ignore stale temp file failure.
  }

  const term = vscode.window.createTerminal({
    name: 'VSC Mobile',
    cwd: getWorkspacePath() || undefined
  });
  transcriptTerm = term;
  term.show(true);

  const psPath = transcriptPath.replace(/'/g, "''");
  // Delay slightly so PowerShell finishes initializing before starting the transcript.
  setTimeout(() => {
    if (transcriptTerm === term) {
      term.sendText(`Start-Transcript -Path '${psPath}' -Append -Force | Out-Null; Clear-Host`, true);
    }
  }, 450);

  transcriptTimer = setInterval(readTranscriptDelta, 400);
  appendTermOutput(t('termReadyBanner'));
  log(`Terminal 2 vías iniciada (transcript: ${transcriptPath})`);
  return term;
}

function getActiveTerminal(preferredName) {
  const all = vscode.window.terminals || [];
  if (preferredName) {
    const match = all.find((t) => t.name === preferredName);
    if (match) return match;
  }
  if (transcriptTerm && all.includes(transcriptTerm)) {
    return transcriptTerm;
  }
  return vscode.window.activeTerminal || all[0] || null;
}

function getOrCreateTerminal(preferredName) {
  const existing = getActiveTerminal(preferredName);
  if (existing) return existing;
  return vscode.window.createTerminal({
    name: preferredName || 'VSC Mobile',
    cwd: getWorkspacePath() || undefined
  });
}

function readTerminalCwd(term) {
  const live = term?.shellIntegration?.cwd?.fsPath;
  if (live) {
    termCwd = live;
    return live;
  }
  return termCwd || getWorkspacePath();
}

function recordMobileCommand(cmd) {
  const now = Date.now();
  recentMobileCmds = recentMobileCmds.filter((item) => now - item.at < 8_000);
  recentMobileCmds.push({ cmd: cmd.trim(), at: now });
}

function consumeRecentMobileCommand(cmd) {
  const clean = String(cmd || '').trim();
  const now = Date.now();
  recentMobileCmds = recentMobileCmds.filter((item) => now - item.at < 8_000);
  const idx = recentMobileCmds.findIndex((item) => item.cmd === clean);
  if (idx >= 0) {
    recentMobileCmds.splice(idx, 1);
    return true;
  }
  return false;
}

function getStateDir() {
  return path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), '.vsc-mobile-bridge'),
    'vsc-mobile-bridge'
  );
}

function getStateFileForWorkspace(wsPath) {
  const hash = crypto.createHash('sha1').update(normalizeWorkspace(wsPath)).digest('hex').slice(0, 16);
  return path.join(getStateDir(), `bridge-${hash}.json`);
}

function writeBridgeFile(wsPath, port, token) {
  const dir = getStateDir();
  fs.mkdirSync(dir, { recursive: true });
  const filePath = getStateFileForWorkspace(wsPath);
  const payload = {
    port,
    token,
    workspace: wsPath,
    pid: process.pid,
    vscodeVersion: vscode.version,
    extensionVersion: EXT_VERSION,
    updatedAt: new Date().toISOString()
  };
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
  return filePath;
}

function removeBridgeFile() {
  if (!stateFilePath) return;
  try {
    if (fs.existsSync(stateFilePath)) fs.unlinkSync(stateFilePath);
  } catch {
    // Ignore cleanup errors on shutdown.
  }
  stateFilePath = null;
}

function timingSafeMatch(provided, expected) {
  const a = Buffer.from(String(provided || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += String(chunk);
      if (raw.length > 1_000_000) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function listRegisteredModels(forceFresh = false) {
  if (!vscode.lm || typeof vscode.lm.selectChatModels !== 'function') return [];
  if (!forceFresh && modelsCache.list.length > 0 && Date.now() - modelsCache.at < MODELS_CACHE_TTL_MS) {
    return modelsCache.list;
  }
  const models = await vscode.lm.selectChatModels();
  const seen = new Set();
  const out = [];
  for (const m of models) {
    const identifier = `${m.vendor}/${m.id}`;
    if (seen.has(identifier)) continue;
    seen.add(identifier);
    out.push({
      identifier,
      id: m.id,
      vendor: m.vendor,
      family: m.family,
      name: m.name || identifier
    });
  }
  if (out.length > 0) {
    modelsCache = { at: Date.now(), list: out };
  }
  return out;
}

async function resolveModelSelector(input) {
  if (!input) return null;
  if (typeof input === 'object' && (input.id || input.vendor || input.family)) {
    const sel = {};
    if (typeof input.vendor === 'string' && input.vendor) sel.vendor = input.vendor;
    if (typeof input.id === 'string' && input.id) sel.id = input.id;
    if (typeof input.family === 'string' && input.family) sel.family = input.family;
    return Object.keys(sel).length > 0 ? sel : null;
  }
  const raw = String(input).trim();
  if (!raw) return null;

  // Fast path: check cached models synchronously and avoid a ~1.5s selectChatModels() roundtrip on every send.
  const cachedExact = modelsCache.list.find((m) => m.identifier === raw || m.id === raw);
  if (cachedExact) return { vendor: cachedExact.vendor, id: cachedExact.id };

  const slashIdx = raw.indexOf('/');
  if (slashIdx > 0) {
    return {
      vendor: raw.slice(0, slashIdx),
      id: raw.slice(slashIdx + 1)
    };
  }

  const models = await listRegisteredModels();
  const exact = models.find((m) => m.identifier === raw || m.id === raw);
  if (exact) return { vendor: exact.vendor, id: exact.id };
  return { id: raw };
}

function handleRequest(req, res) {
  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!timingSafeMatch(bearer, activeToken)) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    return;
  }

  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && urlPath === '/status') {
    sendJson(res, 200, {
      ok: true,
      workspace: getWorkspacePath(),
      vscodeVersion: vscode.version,
      extensionVersion: EXT_VERSION,
      terminalCount: (vscode.window.terminals || []).length,
      pid: process.pid
    });
    return;
  }

  if (req.method === 'GET' && urlPath === '/models') {
    const fresh = /[?&]fresh=1\b/.test(req.url || '');
    listRegisteredModels(fresh)
      .then((models) => sendJson(res, 200, { ok: true, models }))
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }

  if (req.method === 'GET' && urlPath === '/activity/live') {
    const qs = new URL(req.url || '/', 'http://127.0.0.1').searchParams;
    const since = Number(qs.get('since') || '0') || 0;
    const events = liveActivityEvents.filter((ev) => ev.seq > since);
    sendJson(res, 200, { ok: true, seq: liveActivitySeq, events });
    return;
  }

  if (req.method === 'POST' && urlPath === '/model') {
    readJsonBody(req)
      .then(async (body) => {
        const selector = await resolveModelSelector(body.modelSelector || body.model || body.identifier);
        if (!selector) {
          sendJson(res, 400, { ok: false, error: 'Falta modelSelector/model' });
          return;
        }
        await vscode.commands.executeCommand('workbench.action.chat.open', {
          modelSelector: selector
        });
        sendJson(res, 200, { ok: true, modelSelector: selector });
      })
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }

  if (req.method === 'POST' && urlPath === '/chat/new') {
    vscode.commands
      .executeCommand('workbench.action.chat.newChat')
      .then(() => sendJson(res, 200, { ok: true }))
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }

  if (req.method === 'POST' && urlPath === '/chat/send') {
    readJsonBody(req)
      .then(async (body) => {
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        if (!prompt) {
          sendJson(res, 400, { ok: false, error: 'Falta prompt' });
          return;
        }
        if (body.newChat === true) {
          await vscode.commands.executeCommand('workbench.action.chat.newChat');
        }
        const args = {
          query: prompt,
          isPartialQuery: false,
          blockOnResponse: false
        };
        if (body.newChat === true || (typeof body.mode === 'string' && body.mode)) {
          args.mode = body.mode || 'agent';
        }
        const selector = await resolveModelSelector(body.modelSelector || body.model || body.identifier);
        if (selector) args.modelSelector = selector;

        await vscode.commands.executeCommand('workbench.action.chat.open', args);
        sendJson(res, 202, {
          ok: true,
          reusedChat: body.newChat !== true,
          modelSelector: selector
        });
      })
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }

  if (req.method === 'POST' && (urlPath === '/edits/accept' || urlPath === '/edits/reject')) {
    const action = urlPath === '/edits/accept' ? 'accept' : 'reject';
    readJsonBody(req)
      .then(async (body) => {
        const target = resolveSafeWorkspaceFile(body.path);
        if (!target) {
          sendJson(res, 400, { ok: false, error: 'Ruta de archivo inválida.' });
          return;
        }
        if (target.blocked) {
          sendJson(res, 403, { ok: false, error: `Archivo bloqueado por seguridad: ${path.basename(target.rel)}` });
          return;
        }
        const uri = vscode.Uri.file(target.full);
        const cmd = action === 'accept' ? 'chatEditing.acceptFile' : 'chatEditing.discardFile';
        await vscode.commands.executeCommand(cmd, uri);
        let saved = false;
        if (action === 'accept' && Array.isArray(vscode.workspace.textDocuments)) {
          const targetKey = target.full.toLowerCase();
          const dirtyDoc = vscode.workspace.textDocuments.find(
            (doc) => doc && doc.isDirty && doc.uri?.scheme === 'file' && doc.uri.fsPath?.toLowerCase() === targetKey
          );
          if (dirtyDoc && typeof dirtyDoc.save === 'function') {
            saved = Boolean(await dirtyDoc.save().catch(() => false));
          }
        }
        log(`Edición VS Code sincronizada (${action}): ${target.rel}`);
        sendJson(res, 200, { ok: true, action, path: target.rel, command: cmd, saved });
      })
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }

  if (req.method === 'GET' && urlPath === '/terminal/state') {
    const active = getActiveTerminal();
    const terminals = (vscode.window.terminals || []).map((t) => ({
      name: t.name,
      active: active === t,
      cwd: t.shellIntegration?.cwd?.fsPath || '',
      hasShellIntegration: Boolean(t.shellIntegration)
    }));
    const cwd = readTerminalCwd(active);
    const mirrorMode = active?.shellIntegration
      ? 'shellIntegration'
      : transcriptTerm && active === transcriptTerm
        ? 'transcript'
        : 'sendOnly';
    sendJson(res, 200, {
      ok: true,
      terminals,
      activeTerminal: active ? active.name : '',
      cwd,
      hasShellIntegration: Boolean(active?.shellIntegration),
      mirrorMode,
      baseOffset: termBaseOffset,
      totalOffset: termBaseOffset + termBuffer.length,
      clearSeq: termClearSeq,
      text: termBuffer
    });
    return;
  }

  if (req.method === 'POST' && urlPath === '/terminal/send') {
    readJsonBody(req)
      .then((body) => {
        const rawCmd = typeof body.command === 'string' ? body.command : '';
        if (!rawCmd) {
          sendJson(res, 400, { ok: false, error: 'Falta command' });
          return;
        }
        const addNewLine = body.addNewLine !== false;
        let term = getOrCreateTerminal(body.terminalName);
        if (!term.shellIntegration && process.platform === 'win32' && (!transcriptTerm || term !== transcriptTerm)) {
          term = ensureTranscriptTerminal() || term;
        }
        term.show(true);

        if (rawCmd === '\u0003') {
          term.sendText('\u0003', false);
          appendTermOutput('^C\n');
          sendJson(res, 200, { ok: true, terminal: term.name, interrupted: true });
          return;
        }

        const usingTranscript = Boolean(transcriptTerm && term === transcriptTerm);
        const cleanCmd = rawCmd.trim();
        if (addNewLine && cleanCmd && !usingTranscript) {
          recordMobileCommand(cleanCmd);
          appendTermOutput(`\n[${t('termMobileLabel')} · ${term.name}] > ${cleanCmd}\n`);
          if (!term.shellIntegration && !warnedNoShellInt) {
            warnedNoShellInt = true;
            appendTermOutput(t('termNoShellInt'));
          }
        }
        term.sendText(rawCmd, addNewLine);
        sendJson(res, 200, {
          ok: true,
          terminal: term.name,
          cwd: readTerminalCwd(term),
          hasShellIntegration: Boolean(term.shellIntegration)
        });
      })
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }

  if (req.method === 'POST' && urlPath === '/terminal/select') {
    readJsonBody(req)
      .then((body) => {
        const name = typeof body.name === 'string' ? body.name : '';
        const target = (vscode.window.terminals || []).find((t) => t.name === name);
        if (!target) {
          sendJson(res, 404, { ok: false, error: `Terminal no encontrada: ${name}` });
          return;
        }
        target.show(true);
        sendJson(res, 200, { ok: true, activeTerminal: target.name, cwd: readTerminalCwd(target) });
      })
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }

  if (req.method === 'POST' && urlPath === '/terminal/new') {
    readJsonBody(req)
      .then((body) => {
        const term = vscode.window.createTerminal({
          name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'VSC Mobile',
          cwd: typeof body.cwd === 'string' && body.cwd.trim() ? body.cwd.trim() : (getWorkspacePath() || undefined)
        });
        term.show(true);
        sendJson(res, 200, { ok: true, activeTerminal: term.name, cwd: readTerminalCwd(term) });
      })
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }

  if (req.method === 'POST' && urlPath === '/terminal/clear') {
    readJsonBody(req)
      .then(async (body) => {
        termBuffer = '';
        termBaseOffset = 0;
        termClearSeq += 1;
        if (body.clearVsCode !== false) {
          await vscode.commands.executeCommand('workbench.action.terminal.clear').catch(() => undefined);
        }
        sendJson(res, 200, { ok: true, clearSeq: termClearSeq });
      })
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
}

function startBridgeServer() {
  const wsPath = getWorkspacePath();
  if (!wsPath) return Promise.resolve(false);
  if (server && activePort > 0) return Promise.resolve(true);

  return new Promise((resolve) => {
    activeToken = crypto.randomBytes(24).toString('hex');
    const nextServer = http.createServer(handleRequest);
    nextServer.on('error', (err) => {
      log(`Puente HTTP error: ${err.message}`);
      resolve(false);
    });
    nextServer.listen(0, '127.0.0.1', () => {
      const addr = nextServer.address();
      if (!addr || typeof addr === 'string') {
        resolve(false);
        return;
      }
      server = nextServer;
      activePort = addr.port;
      stateFilePath = writeBridgeFile(wsPath, activePort, activeToken);
      log(`Puente VS Code listo en 127.0.0.1:${activePort} (${wsPath})`);
      resolve(true);
    });
  });
}

function stopBridgeServer() {
  removeBridgeFile();
  if (!server) return Promise.resolve();
  const prev = server;
  server = null;
  activePort = 0;
  return new Promise((resolve) => {
    try {
      prev.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

async function getLiveStatus() {
  const [hostUp, devUp, adbUp] = await Promise.all([
    probePort(HOST_PORT),
    probePort(DEV_PORT),
    probePort(ADB_PORT)
  ]);
  const bridgeUp = Boolean(server && activePort > 0);
  return {
    bridgeUp,
    hostUp,
    devUp,
    adbUp,
    hostManaged: isProcAlive(hostProc),
    devManaged: isProcAlive(devProc),
    adbManaged: isProcAlive(adbProc)
  };
}

async function refreshStatusBar() {
  if (!statusBar) return;
  const st = await getLiveStatus();
  const projectDir = resolveProjectDir();
  const auth = readAuthFile(projectDir);
  const allOn = st.bridgeUp && st.hostUp && st.devUp;
  const anyOn = st.bridgeUp || st.hostUp || st.devUp;

  if (allOn) {
    statusBar.text = '$(broadcast) VSC Mobile: ON';
    statusBar.backgroundColor = undefined;
    statusBar.color = new vscode.ThemeColor('testing.iconPassed');
  } else if (anyOn) {
    statusBar.text = `$(warning) VSC Mobile: ${t('statusPartial')}`;
    statusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    statusBar.color = undefined;
  } else {
    statusBar.text = '$(circle-slash) VSC Mobile: OFF';
    statusBar.backgroundColor = undefined;
    statusBar.color = undefined;
  }

  const allowLan = isAllowLanEnabled();
  const lanUrl = allowLan ? getLanWsUrl() : '';
  statusBar.tooltip = [
    t('tooltipTitle', { ver: EXT_VERSION }),
    `URL USB: ${HOST_WS_URL}`,
    lanUrl ? t('tooltipLanUrl', { url: lanUrl }) : t('tooltipLanOff'),
    `URL Web: ${DEV_WEB_URL}`,
    auth?.token ? t('tooltipKeyHidden') : t('noKeyYet'),
    t('tooltipBridge', { state: st.bridgeUp ? 'ON' : 'OFF' }),
    t('tooltipHost', { port: HOST_PORT, state: st.hostUp ? (st.hostManaged ? 'ON' : t('tooltipExternal')) : 'OFF' }),
    t('tooltipWeb', { port: DEV_PORT, state: st.devUp ? (st.devManaged ? 'ON' : t('tooltipExternal')) : 'OFF' }),
    t('tooltipAdb', { port: ADB_PORT, state: st.adbUp ? (st.adbManaged ? 'ON' : t('tooltipExternal')) : 'OFF' }),
    auth?.hostId ? t('tooltipHostId', { id: auth.hostId }) : t('tooltipNoAuth')
  ].join('\n');
  statusBar.show();
}

async function setupAdbTunnels(retries = 1) {
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    const adbCheck = await runQuickCmd('adb', ['devices'], undefined, 4000);
    if (adbCheck.code !== 0) {
      log(`ADB no disponible (${adbCheck.stderr.trim() || 'no instalado en PATH'}). Solo acceso local.`);
      return false;
    }
    const devices = adbCheck.stdout
      .split(/\r?\n/)
      .slice(1)
      .map((l) => l.trim())
      .filter((l) => /\tdevice$/.test(l));
    if (devices.length === 0) {
      if (attempt < retries) {
        await delay(1000);
        continue;
      }
      log('ADB activo, pero no hay teléfono Android conectado por USB.');
      return false;
    }
    const r1 = await runQuickCmd('adb', ['reverse', `tcp:${DEV_PORT}`, `tcp:${DEV_PORT}`]);
    const r2 = await runQuickCmd('adb', ['reverse', `tcp:${HOST_PORT}`, `tcp:${HOST_PORT}`]);
    if (r1.code === 0 && r2.code === 0) {
      log(`Túneles USB activos (5173 y 8765) en ${devices[0].split('\t')[0]}.`);
      return true;
    }
    log(`Aviso configurando adb reverse: ${r1.stderr.trim()} ${r2.stderr.trim()}`.trim());
    return false;
  }
  return false;
}

async function startAll(silent = false) {
  if (lifecycleBusy) return;
  lifecycleBusy = true;
  try {
    await startBridgeServer();
    const projectDir = resolveProjectDir();
    if (!projectDir) {
      if (!silent) {
        vscode.window.showWarningMessage(t('errMissingProject'));
      }
      log('Falta projectPath válido (no se encontró host/server.mjs).');
      return;
    }

    const nodeBin = resolveNodeExecutable();
    const wsPath = getWorkspacePath() || projectDir;
    const authFile = path.join(projectDir, '.vsc-bridge', 'host-auth.json');

    // 1. Host AHP (port 8765)
    const allowLan = isAllowLanEnabled();
    const bindHost = allowLan ? '0.0.0.0' : '127.0.0.1';
    const lanUrl = allowLan ? getLanWsUrl() : '';
    if (await probePort(HOST_PORT)) {
      log(`Host AHP ya activo en 127.0.0.1:${HOST_PORT} (externo o previo).`);
    } else {
      log(`Iniciando Host AHP (${nodeBin}, bind ${bindHost}${lanUrl ? `, LAN ${lanUrl}` : ''})...`);
      hostProc = spawn(nodeBin, [path.join(projectDir, 'host', 'server.mjs')], {
        cwd: wsPath,
        windowsHide: true,
        shell: false,
        env: { ...process.env, AHP_AUTH_FILE: authFile, AHP_HOST_BIND: bindHost }
      });
      hostProc.stdout?.on('data', (d) => log(`[host] ${String(d).trimEnd()}`));
      hostProc.stderr?.on('data', (d) => log(`[host ERR] ${String(d).trimEnd()}`));
      hostProc.on('exit', (code) => {
        log(`[host] salió (código ${code ?? '?'})`);
        hostProc = null;
        void refreshStatusBar();
      });
    }

    // 2. Vite Dev UI (port 5173)
    const viteBin = path.join(projectDir, 'node_modules', 'vite', 'bin', 'vite.js');
    if (await probePort(DEV_PORT)) {
      log(`Web App ya activa en 127.0.0.1:${DEV_PORT} (externa o previa).`);
    } else if (fs.existsSync(viteBin)) {
      log('Iniciando Web App (Vite)...');
      devProc = spawn(nodeBin, [viteBin], {
        cwd: projectDir,
        windowsHide: true,
        shell: false
      });
      devProc.stdout?.on('data', (d) => log(`[web] ${String(d).trimEnd()}`));
      devProc.stderr?.on('data', (d) => log(`[web ERR] ${String(d).trimEnd()}`));
      devProc.on('exit', (code) => {
        log(`[web] salió (código ${code ?? '?'})`);
        devProc = null;
        void refreshStatusBar();
      });
    } else {
      log('No se encontró node_modules/vite/bin/vite.js. Ejecuta npm install en el proyecto.');
    }

    // 3. ADB server + USB reverse tunnels
    if (!(await probePort(ADB_PORT))) {
      log('Iniciando ADB server...');
      const proc = spawn('adb', ['nodaemon', 'server'], {
        windowsHide: true,
        shell: false
      });
      proc.on('error', (err) => {
        log(`[adb] no disponible: ${err.message}`);
        adbProc = null;
      });
      proc.on('exit', (code) => {
        log(`[adb] salió (código ${code ?? '?'})`);
        adbProc = null;
        void refreshStatusBar();
      });
      adbProc = proc;
      await delay(1200);
    }
    await setupAdbTunnels(4);

    await delay(800);
    await refreshStatusBar();
    if (!silent) {
      vscode.window.showInformationMessage(t('msgStarted'));
    }
  } finally {
    lifecycleBusy = false;
  }
}

async function stopAll(silent = false) {
  if (lifecycleBusy) return;
  lifecycleBusy = true;
  try {
    log('Deteniendo VSC Mobile...');
    await Promise.all([killTree(hostProc), killTree(devProc), killTree(adbProc), killTree(tunnelProc)]);
    hostProc = null;
    devProc = null;
    adbProc = null;
    tunnelProc = null;
    await stopBridgeServer();
    await delay(250);
    await refreshStatusBar();
    const st = await getLiveStatus();
    if (!silent) {
      if (st.hostUp || st.devUp) {
        vscode.window.showWarningMessage(t('msgStoppedExternal'));
      } else {
        vscode.window.showInformationMessage(t('msgStopped'));
      }
    }
  } finally {
    lifecycleBusy = false;
  }
}

async function restartAll() {
  await stopAll(true);
  await delay(350);
  await startAll(false);
}

async function showStatusAndCopyKey() {
  const projectDir = resolveProjectDir();
  const st = await getLiveStatus();
  const auth = readAuthFile(projectDir);
  const allowLan = isAllowLanEnabled();
  const lanUrl = allowLan ? getLanWsUrl() : '';
  const summary = [
    lanUrl ? t('statusLanUrl', { url: lanUrl }) : '',
    `URL USB: ${HOST_WS_URL}`,
    auth?.token ? `${t('keyLabel')}: ${auth.token}` : t('noKeyYetStart'),
    auth?.hostId ? `ID: ${auth.hostId}` : '',
    t('statusBridgeLine', {
      b: st.bridgeUp ? 'ON' : 'OFF',
      hp: HOST_PORT,
      h: st.hostUp ? 'ON' : 'OFF',
      dp: DEV_PORT,
      w: st.devUp ? 'ON' : 'OFF',
      a: st.adbUp ? 'ON' : 'OFF'
    })
  ]
    .filter(Boolean)
    .join(' | ');

  if (auth?.token) {
    const btnCopyLan = t('btnCopyLan');
    const btnCopyKey = t('btnCopyKey');
    const btnCopyUsb = t('btnCopyUsb');
    const btnViewLogs = t('btnViewLogs');
    const buttons = lanUrl
      ? [btnCopyLan, btnCopyKey, btnCopyUsb, btnViewLogs]
      : [btnCopyKey, btnCopyUsb, btnViewLogs];
    const picked = await vscode.window.showInformationMessage(summary, ...buttons);
    if (picked === btnCopyKey) {
      await vscode.env.clipboard.writeText(auth.token);
      vscode.window.showInformationMessage(t('copiedKey', { val: auth.token }));
    } else if (picked === btnCopyLan && lanUrl) {
      await vscode.env.clipboard.writeText(lanUrl);
      vscode.window.showInformationMessage(t('copiedLan', { val: lanUrl }));
    } else if (picked === btnCopyUsb) {
      await vscode.env.clipboard.writeText(HOST_WS_URL);
      vscode.window.showInformationMessage(t('copiedUsb', { val: HOST_WS_URL }));
    } else if (picked === btnViewLogs) {
      output.show();
    }
  } else {
    const btnCopyUsb = t('btnCopyUsb');
    const btnViewLogs = t('btnViewLogs');
    const picked = await vscode.window.showInformationMessage(summary, btnCopyUsb, btnViewLogs);
    if (picked === btnCopyUsb) {
      await vscode.env.clipboard.writeText(HOST_WS_URL);
      vscode.window.showInformationMessage(t('copiedUsb', { val: HOST_WS_URL }));
    } else if (picked === btnViewLogs) {
      output.show();
    }
  }
}

async function setupDevTunnel() {
  const wsDir = resolveProjectDir();
  if (!wsDir) return;

  if (isProcAlive(tunnelProc)) {
    const stopBtn = t('tunnelStopBtn');
    const pick = await vscode.window.showInformationMessage(t('tunnelActive'), stopBtn);
    if (pick === stopBtn) {
      await killTree(tunnelProc);
      tunnelProc = null;
      vscode.window.showInformationMessage(t('tunnelStopped'));
    }
    return;
  }

  const isInstalled = await checkCommand('devtunnel');
  if (!isInstalled) {
    const docsBtn = t('tunnelDocsBtn');
    const dlBtn = t('tunnelDownloadBtn');
    const res = await vscode.window.showErrorMessage(t('tunnelMissingCli'), docsBtn, dlBtn);
    if (res === docsBtn) {
      vscode.env.openExternal(vscode.Uri.parse('https://aka.ms/devtunnels/docs'));
    } else if (res === dlBtn) {
      vscode.env.openExternal(vscode.Uri.parse('https://github.com/microsoft/dev-tunnels/releases'));
    }
    return;
  }

  const envToken = String(process.env.AHP_HOST_TOKEN || '').trim();
  if (envToken.length < 16) {
    vscode.window.showErrorMessage(t('tunnelNeedsToken'));
    return;
  }

  const loggedIn = await checkCommandArgs('devtunnel', ['user', 'show']);
  if (!loggedIn) {
    const loginTerm = vscode.window.createTerminal('VSC Mobile Tunnel Login');
    loginTerm.show();
    loginTerm.sendText('devtunnel user login');
    vscode.window.showInformationMessage(t('tunnelLoginMsg'));
    return;
  }

  log(`Iniciando Dev Tunnel en puerto ${HOST_PORT}...`);
  let urlShown = false;
  tunnelProc = spawn('devtunnel', ['host', '-p', String(HOST_PORT), '--allow-anonymous'], {
    windowsHide: true,
    shell: false
  });
  const handleLine = (chunk) => {
    const text = String(chunk);
    log(`[tunnel] ${text.trimEnd()}`);
    if (!urlShown) {
      const match = text.match(/https:\/\/[^\s]+\.devtunnels\.ms[^\s]*/i);
      if (match) {
        urlShown = true;
        const wsUrl = match[0].replace(/^https:\/\//i, 'wss://');
        void vscode.env.clipboard.writeText(wsUrl);
        vscode.window.showInformationMessage(t('tunnelStarted', { url: wsUrl }));
      }
    }
  };
  tunnelProc.stdout?.on('data', handleLine);
  tunnelProc.stderr?.on('data', handleLine);
  tunnelProc.on('error', (err) => {
    log(`[tunnel ERR] ${err.message}`);
    tunnelProc = null;
  });
  tunnelProc.on('exit', (code) => {
    log(`[tunnel] salió (código ${code ?? '?'})`);
    tunnelProc = null;
  });
}

async function checkCommand(cmd) {
  const where = process.platform === 'win32' ? 'where' : 'which';
  return checkCommandArgs(where, [cmd]);
}

function checkCommandArgs(cmd, args) {
  return new Promise((resolve) => {
    const cp = spawn(cmd, args, { windowsHide: true, shell: false });
    cp.on('error', () => resolve(false));
    cp.on('close', (code) => resolve(code === 0));
  });
}

async function rotateFixedKey() {
  const projectDir = resolveProjectDir();
  if (!projectDir) {
    vscode.window.showWarningMessage(t('rotateMissingPath'));
    return;
  }
  const confirmBtn = t('rotateConfirmBtn');
  const confirm = await vscode.window.showWarningMessage(
    t('rotateConfirmMsg'),
    { modal: true },
    confirmBtn
  );
  if (confirm !== confirmBtn) return;
  const authPath = path.join(projectDir, '.vsc-bridge', 'host-auth.json');
  await stopAll(true);
  try {
    if (fs.existsSync(authPath)) fs.unlinkSync(authPath);
  } catch (err) {
    log(`Error borrando host-auth.json: ${err.message}`);
  }
  await startAll(true);
  await delay(600);
  await showStatusAndCopyKey();
}

async function pickProjectPath() {
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    title: t('pickProjectTitle')
  });
  if (!selected || !selected[0]) return;
  const dir = selected[0].fsPath;
  if (!isValidProjectDir(dir)) {
    vscode.window.showErrorMessage(t('pickProjectInvalid'));
    return;
  }
  await vscode.workspace.getConfiguration('vscMobileBridge').update('projectPath', dir, vscode.ConfigurationTarget.Global);
  await extContext?.globalState.update('projectPath', dir);
  vscode.window.showInformationMessage(t('pickProjectDone', { dir }));
}

async function switchLanguage() {
  const current = getLanguageSetting();
  const options = [
    { label: t('langAuto'), description: 'auto', value: 'auto' },
    { label: 'Español', description: 'es', value: 'es' },
    { label: 'English', description: 'en', value: 'en' }
  ].map((o) => ({
    ...o,
    picked: o.value === current
  }));
  const picked = await vscode.window.showQuickPick(options, {
    title: t('langPickTitle')
  });
  if (!picked) return;
  await vscode.workspace.getConfiguration('vscMobileBridge').update('language', picked.value, vscode.ConfigurationTarget.Global);
  await refreshStatusBar();
  vscode.window.showInformationMessage(t('langChanged', { name: picked.label }));
}

async function openControlMenu() {
  const st = await getLiveStatus();
  const projectDir = resolveProjectDir();
  const auth = readAuthFile(projectDir);
  const cfg = vscode.workspace.getConfiguration('vscMobileBridge');
  const autoStart = cfg.get('autoStart', true);
  const allowLan = isAllowLanEnabled();
  const lanUrl = getLanWsUrl();
  const langSetting = getLanguageSetting();
  const langLabel = langSetting === 'auto' ? `Auto (${getLang().toUpperCase()})` : langSetting.toUpperCase();

  const items = [
    ...(allowLan && lanUrl
      ? [
        {
          label: t('menuLanUrlLabel', { url: lanUrl }),
          description: t('menuLanUrlDesc'),
          action: 'copyLanUrl'
        }
      ]
      : []),
    {
      label: t('menuUsbUrlLabel', { url: HOST_WS_URL }),
      description: t('menuUsbUrlDesc', { web: DEV_WEB_URL }),
      action: 'copyUrl'
    },
    {
      label: auth?.token ? t('menuKeyLabel', { key: auth.token }) : `$(key) ${t('noKeyYet')}`,
      description: auth?.hostId
        ? t('menuKeyDescWithId', { id: auth.hostId })
        : t('menuKeyDescEmpty'),
      action: 'copyKey'
    },
    {
      label: allowLan ? t('menuLanOn') : t('menuLanOff'),
      description: t('menuLanDesc'),
      action: 'toggleLan'
    },
    {
      label: t('menuTunnelLabel'),
      description: t('menuTunnelDesc'),
      action: 'devTunnel'
    },
    {
      label: t('menuStartLabel'),
      description: t('menuStartDesc'),
      action: 'start'
    },
    {
      label: t('menuStopLabel'),
      description: t('menuStopDesc'),
      action: 'stop'
    },
    {
      label: t('menuRestartLabel'),
      description: t('menuRestartDesc'),
      action: 'restart'
    },
    {
      label: t('menuStatusLabel'),
      description: t('menuStatusDesc'),
      action: 'status'
    },
    {
      label: t('menuRotateLabel'),
      description: t('menuRotateDesc'),
      action: 'rotate'
    },
    {
      label: t('menuMirrorLabel'),
      description: t('menuMirrorDesc'),
      action: 'mirror'
    },
    {
      label: t('menuAdbLabel'),
      description: t('menuAdbDesc'),
      action: 'adb'
    },
    {
      label: autoStart ? t('menuAutoOn') : t('menuAutoOff'),
      description: t('menuAutoDesc'),
      action: 'toggleAuto'
    },
    {
      label: t('menuPathLabel'),
      description: resolveProjectDir() || t('menuPathEmpty'),
      action: 'path'
    },
    {
      label: t('menuLangLabel', { current: langLabel }),
      description: t('menuLangDesc'),
      action: 'language'
    },
    {
      label: t('menuLogsLabel'),
      description: t('menuLogsDesc'),
      action: 'logs'
    }
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: `VSC Mobile v${EXT_VERSION} · ${allowLan && lanUrl ? lanUrl : HOST_WS_URL}`,
    placeHolder: t('menuPlaceholder', {
      b: st.bridgeUp ? 'ON' : 'OFF',
      hp: HOST_PORT,
      h: st.hostUp ? 'ON' : 'OFF',
      dp: DEV_PORT,
      w: st.devUp ? 'ON' : 'OFF',
      lan: allowLan ? 'ON' : 'OFF'
    })
  });
  if (!picked) return;

  switch (picked.action) {
    case 'copyLanUrl':
      if (lanUrl) {
        await vscode.env.clipboard.writeText(lanUrl);
        vscode.window.showInformationMessage(t('copiedLan', { val: lanUrl }));
      }
      break;
    case 'toggleLan':
      await cfg.update('allowLan', !allowLan, vscode.ConfigurationTarget.Global);
      vscode.window.showInformationMessage(
        t('msgLanToggled', { state: !allowLan ? t('stateOn') : t('stateOff') })
      );
      await restartAll();
      break;
    case 'devTunnel':
      void setupDevTunnel();
      break;
    case 'copyUrl':
      await vscode.env.clipboard.writeText(HOST_WS_URL);
      vscode.window.showInformationMessage(t('copiedUsb', { val: HOST_WS_URL }));
      break;
    case 'copyKey':
      if (auth?.token) {
        await vscode.env.clipboard.writeText(auth.token);
        vscode.window.showInformationMessage(t('copiedKey', { val: auth.token }));
      } else {
        vscode.window.showWarningMessage(t('msgNoKeyYet'));
      }
      break;
    case 'start':
      await startAll(false);
      break;
    case 'stop':
      await stopAll(false);
      break;
    case 'restart':
      await restartAll();
      break;
    case 'status':
      await showStatusAndCopyKey();
      break;
    case 'rotate':
      await rotateFixedKey();
      break;
    case 'mirror':
      ensureTranscriptTerminal();
      break;
    case 'adb':
      await setupAdbTunnels(2);
      await refreshStatusBar();
      break;
    case 'toggleAuto':
      await cfg.update('autoStart', !autoStart, vscode.ConfigurationTarget.Global);
      vscode.window.showInformationMessage(
        t('msgAutoToggled', { state: !autoStart ? t('stateOn') : t('stateOff') })
      );
      break;
    case 'path':
      await pickProjectPath();
      break;
    case 'language':
      await switchLanguage();
      break;
    case 'logs':
      output.show();
      break;
  }
}

function registerTerminalListeners(context) {
  termCwd = getWorkspacePath();

  if (typeof vscode.window.onDidCloseTerminal === 'function') {
    context.subscriptions.push(
      vscode.window.onDidCloseTerminal((term) => {
        if (transcriptTerm && term === transcriptTerm) {
          stopTranscriptMirror(true);
        }
      })
    );
  }

  if (typeof vscode.window.onDidChangeActiveTerminal === 'function') {
    context.subscriptions.push(
      vscode.window.onDidChangeActiveTerminal((term) => {
        if (term) readTerminalCwd(term);
      })
    );
  }

  if (typeof vscode.window.onDidChangeTerminalShellIntegration === 'function') {
    context.subscriptions.push(
      vscode.window.onDidChangeTerminalShellIntegration((event) => {
        if (event.shellIntegration?.cwd?.fsPath) {
          termCwd = event.shellIntegration.cwd.fsPath;
        }
      })
    );
  }

  if (typeof vscode.window.onDidStartTerminalShellExecution === 'function') {
    context.subscriptions.push(
      vscode.window.onDidStartTerminalShellExecution(async (event) => {
        const termName = event.terminal?.name || 'Terminal';
        const execCwd = event.execution?.cwd?.fsPath || event.terminal?.shellIntegration?.cwd?.fsPath;
        if (execCwd) termCwd = execCwd;
        const cmdLine = event.execution?.commandLine?.value || '';
        const fromMobile = cmdLine ? consumeRecentMobileCommand(cmdLine) : false;
        if (cmdLine && !fromMobile) {
          appendTermOutput(`\n[VS Code · ${termName}] > ${cmdLine}\n`);
        }
        if (cmdLine) {
          recordLiveActivity('tool', cmdLine, false);
        }
        try {
          const stream = event.execution.read();
          for await (const data of stream) {
            appendTermOutput(data);
          }
        } catch {
          // Terminal may close mid-stream.
        }
      })
    );
  }

  if (typeof vscode.window.onDidEndTerminalShellExecution === 'function') {
    context.subscriptions.push(
      vscode.window.onDidEndTerminalShellExecution((event) => {
        const code = event.exitCode;
        const cmdLine = event.execution?.commandLine?.value || '';
        if (cmdLine) {
          recordLiveActivity('tool', cmdLine, true);
        }
        if (typeof code === 'number' && code !== 0) {
          appendTermOutput(`\n[exit ${code}]\n`);
        }
      })
    );
  }

  if (typeof vscode.workspace.onDidChangeTextDocument === 'function') {
    context.subscriptions.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (!event.document || event.document.uri?.scheme !== 'file') return;
        if (!event.contentChanges || event.contentChanges.length === 0) return;
        const rel = relWorkspaceFile(event.document.uri.fsPath);
        if (!rel || editDebounceTimers.has(rel)) return;
        const timer = setTimeout(() => {
          editDebounceTimers.delete(rel);
          recordLiveActivity('edit', t('actEditing', { file: rel }), false);
        }, 500);
        editDebounceTimers.set(rel, timer);
      })
    );
  }

  if (typeof vscode.workspace.onDidSaveTextDocument === 'function') {
    context.subscriptions.push(
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (!doc || doc.uri?.scheme !== 'file') return;
        const rel = relWorkspaceFile(doc.uri.fsPath);
        if (!rel) return;
        const pendingTimer = editDebounceTimers.get(rel);
        if (pendingTimer) {
          clearTimeout(pendingTimer);
          editDebounceTimers.delete(rel);
        }
        recordLiveActivity('edit', t('actSaved', { file: rel }), true);
      })
    );
  }
}

function activate(context) {
  extContext = context;
  output = vscode.window.createOutputChannel('VSC Mobile');
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = 'vscMobileBridge.menu';
  context.subscriptions.push(output, statusBar);

  registerTerminalListeners(context);

  const projectDir = resolveProjectDir();
  if (projectDir) {
    void context.globalState.update('projectPath', projectDir);
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('vscMobileBridge.menu', openControlMenu),
    vscode.commands.registerCommand('vscMobileBridge.start', () => startAll(false)),
    vscode.commands.registerCommand('vscMobileBridge.stop', () => stopAll(false)),
    vscode.commands.registerCommand('vscMobileBridge.restart', restartAll),
    vscode.commands.registerCommand('vscMobileBridge.mirrorTerminal', () => {
      const term = ensureTranscriptTerminal();
      if (!term) {
        vscode.window.showInformationMessage(t('msgMirrorUnix'));
      }
    }),
    vscode.commands.registerCommand('vscMobileBridge.status', showStatusAndCopyKey),
    vscode.commands.registerCommand('vscMobileBridge.toggleLanguage', switchLanguage),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('vscMobileBridge.language')) {
        void refreshStatusBar();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      removeBridgeFile();
      if (activePort && getWorkspacePath()) {
        stateFilePath = writeBridgeFile(getWorkspacePath(), activePort, activeToken);
      }
      void refreshStatusBar();
    })
  );

  statusTimer = setInterval(() => void refreshStatusBar(), 5000);
  context.subscriptions.push({ dispose: () => clearInterval(statusTimer) });

  const autoStart = vscode.workspace.getConfiguration('vscMobileBridge').get('autoStart', true);
  if (autoStart) {
    void startAll(true);
  } else {
    void refreshStatusBar();
  }
}

async function deactivate() {
  if (statusTimer) clearInterval(statusTimer);
  for (const timer of editDebounceTimers.values()) clearTimeout(timer);
  editDebounceTimers.clear();
  stopTranscriptMirror(true);
  await stopAll(true);
}

module.exports = { activate, deactivate };
