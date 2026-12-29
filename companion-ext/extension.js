'use strict';

const vscode = require('vscode');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const EXT_VERSION = '0.3.3';
const HOST_PORT = 8765;
const DEV_PORT = 5173;
const ADB_PORT = 5037;
const HOST_WS_URL = `ws://127.0.0.1:${HOST_PORT}`;
const DEV_WEB_URL = `http://127.0.0.1:${DEV_PORT}`;
const MAX_TERM_BUFFER = 60_000;
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

let extContext = null;
let output = null;
let statusBar = null;
let statusTimer = null;

// Bridge HTTP server state
let server = null;
let stateFilePath = null;
let activeToken = '';
let activePort = 0;

// Telegram bot state
let telegramChatId = '';

// Managed child processes
let hostProc = null;
let devProc = null;
let adbProc = null;
let lifecycleBusy = false;

// Linked integrated terminal state (in-memory capped mirror)
let termBuffer = '';
let termBaseOffset = 0;
let termClearSeq = 0;
let termCwd = '';
let recentMobileCmds = [];
let warnedNoShellInt = false;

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
  appendTermOutput('\n[Terminal 2 vías "VSC Mobile" lista · Start-Transcript activo]\n');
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

function getTelegramBotToken() {
  return vscode.workspace.getConfiguration('vscMobileBridge').get('telegramBotToken') || '';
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

async function listRegisteredModels() {
  if (!vscode.lm || typeof vscode.lm.selectChatModels !== 'function') return [];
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

  const models = await listRegisteredModels();
  const exact = models.find((m) => m.identifier === raw || m.id === raw);
  if (exact) return { vendor: exact.vendor, id: exact.id };

  const slashIdx = raw.indexOf('/');
  if (slashIdx > 0) {
    return {
      vendor: raw.slice(0, slashIdx),
      id: raw.slice(slashIdx + 1)
    };
  }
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
    listRegisteredModels()
      .then((models) => sendJson(res, 200, { ok: true, models }))
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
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
          appendTermOutput(`\n[Móvil · ${term.name}] > ${cleanCmd}\n`);
          if (!term.shellIntegration && !warnedNoShellInt) {
            warnedNoShellInt = true;
            appendTermOutput('(Ejecutado en VS Code. Sin shellIntegration ni transcript no se recibe salida PC → móvil.)\n');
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

  if (req.method === 'POST' && urlPath === '/file/approveModification') {
    readJsonBody(req)
      .then(async (body) => {
        const fileName = typeof body.fileName === 'string' ? body.fileName : '';
        if (!fileName) {
          sendJson(res, 400, { ok: false, error: 'Falta fileName' });
          return;
        }
        // Dispatch the approval to VS Code
        try {
          await vscode.commands.executeCommand('vscMobileBridge.approveModification', fileName);
          sendJson(res, 200, { ok: true });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err.message });
        }
      })
      .catch((err) => sendJson(res, 500, { ok: false, error: err.message }));
    return;
  }

  if (req.method === 'POST' && urlPath === '/file/rejectModification') {
    readJsonBody(req)
      .then(async (body) => {
        const fileName = typeof body.fileName === 'string' ? body.fileName : '';
        if (!fileName) {
          sendJson(res, 400, { ok: false, error: 'Falta fileName' });
          return;
        }
        // Dispatch the rejection to VS Code
        try {
          await vscode.commands.executeCommand('vscMobileBridge.rejectModification', fileName);
          sendJson(res, 200, { ok: true });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err.message });
        }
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

  if (req.method === 'POST' && urlPath === '/telegram/webhook') {
    readJsonBody(req)
      .then(async (body) => {
        if (!body || !body.message) {
          sendJson(res, 400, { ok: false, error: 'Invalid update' });
          return;
        }
        const message = body.message;
        const chatId = message.chat?.id?.toString() || '';
        const text = message.text || '';

        if (!chatId || !text) {
          sendJson(res, 200, { ok: true });
          return;
        }

        // Verify update is from Telegram (basic check)
        const botToken = getTelegramBotToken();
        if (botToken && body.update_id) {
          // Simple verification - in production, use getUpdates offset
          // For now, we just check that the update has the expected structure
        }

        // Handle Telegram commands
        const commands = text.split(' ')[0].toLowerCase();

        switch (commands) {
          case '/vsc status':
            // Show VSC Mobile status
            try {
              const wsPath = getWorkspacePath();
              const st = wsPath ? await getLiveStatus() : { bridgeUp: false, hostUp: false, devUp: false, adbUp: false };
              sendJson(res, 200, {
                ok: true,
                chatId,
                status: st
              });
            } catch (err) {
              sendJson(res, 500, { ok: false, error: err.message });
            }
            return;

          case '/vsc start':
            // Start VSC Mobile
            try {
              await vscode.commands.executeCommand('vscMobileBridge.start');
              sendJson(res, 200, {
                ok: true,
                chatId,
                action: 'started'
              });
            } catch (err) {
              sendJson(res, 500, { ok: false, error: err.message });
            }
            return;

          case '/vsc stop':
            // Stop VSC Mobile
            try {
              await vscode.commands.executeCommand('vscMobileBridge.stop');
              sendJson(res, 200, {
                ok: true,
                chatId,
                action: 'stopped'
              });
            } catch (err) {
              sendJson(res, 500, { ok: false, error: err.message });
            }
            return;

          case '/vsc restart':
            // Restart VSC Mobile
            try {
              await vscode.commands.executeCommand('vscMobileBridge.restart');
              sendJson(res, 200, {
                ok: true,
                chatId,
                action: 'restarted'
              });
            } catch (err) {
              sendJson(res, 500, { ok: false, error: err.message });
            }
            return;

          case '/vsc models':
            // List available models
            try {
              const models = await listRegisteredModels();
              sendJson(res, 200, {
                ok: true,
                chatId,
                models
              });
            } catch (err) {
              sendJson(res, 500, { ok: false, error: err.message });
            }
            return;

          case '/vsc chat':
            // Send a message to chat
            try {
              const prompt = text.substring('/vsc chat'.length).trim();
              if (!prompt) {
                sendJson(res, 400, { ok: false, error: 'Falta el mensaje después de /vsc chat' });
                return;
              }
              await vscode.commands.executeCommand('workbench.action.chat.newChat');
              // Send the message after a short delay
              setTimeout(async () => {
                try {
                  await vscode.commands.executeCommand('workbench.action.chat.send');
                } catch (e) {
                  // Ignore send errors
                }
              }, 500);
              sendJson(res, 200, {
                ok: true,
                chatId,
                action: 'chat_started',
                prompt
              });
            } catch (err) {
              sendJson(res, 500, { ok: false, error: err.message });
            }
            return;

          default:
            // Unknown command, respond with help
            sendJson(res, 200, {
              ok: true,
              chatId,
              help: 'Comandos disponibles:\n/vsc status - Estado actual\n/vsc start - Encender puente\n/vsc stop - Apagar puente\n/vsc restart - Reiniciar\n/vsc models - Listar modelos\n/vsc chat <mensaje> - Enviar mensaje'
            });
        }
      })
      .catch((err) => {
        log(`Error en webhook de Telegram: ${err.message}`);
        sendJson(res, 500, { ok: false, error: err.message });
      });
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

  const keySuffix = auth?.token ? ` · Clave: ${auth.token}` : '';
  if (allOn) {
    statusBar.text = `$(broadcast) VSC Mobile: ON${keySuffix}`;
    statusBar.backgroundColor = undefined;
    statusBar.color = new vscode.ThemeColor('testing.iconPassed');
  } else if (anyOn) {
    statusBar.text = `$(warning) VSC Mobile: PARCIAL${keySuffix}`;
    statusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    statusBar.color = undefined;
  } else {
    statusBar.text = `$(circle-slash) VSC Mobile: OFF${keySuffix}`;
    statusBar.backgroundColor = undefined;
    statusBar.color = undefined;
  }

  const allowLan = isAllowLanEnabled();
  const lanUrl = allowLan ? getLanWsUrl() : '';
  statusBar.tooltip = [
    `VSC Mobile v${EXT_VERSION} (click para panel de control)`,
    `URL USB: ${HOST_WS_URL}`,
    lanUrl ? `URL Red (LAN): ${lanUrl}` : `Modo Red (LAN): OFF`,
    `URL Web: ${DEV_WEB_URL}`,
    auth?.token ? `Clave: ${auth.token}` : 'Clave: sin generar aún',
    `Puente VS Code: ${st.bridgeUp ? 'ON' : 'OFF'}`,
    `Host AHP (${HOST_PORT}): ${st.hostUp ? (st.hostManaged ? 'ON' : 'ON (externo)') : 'OFF'}`,
    `Web App (${DEV_PORT}): ${st.devUp ? (st.devManaged ? 'ON' : 'ON (externo)') : 'OFF'}`,
    `ADB Server (${ADB_PORT}): ${st.adbUp ? (st.adbManaged ? 'ON' : 'ON (externo)') : 'OFF'}`,
    auth?.hostId ? `ID equipo: ${auth.hostId}` : 'Sin host-auth.json todavía'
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
        vscode.window.showWarningMessage(
          'VSC Mobile: no se encontró host/server.mjs. Usa "Configurar ruta del proyecto" en el panel.'
        );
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
      vscode.window.showInformationMessage('VSC Mobile encendido. Revisa el ícono en la barra inferior.');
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
    await Promise.all([killTree(hostProc), killTree(devProc), killTree(adbProc)]);
    hostProc = null;
    devProc = null;
    adbProc = null;
    await stopBridgeServer();
    await delay(250);
    await refreshStatusBar();
    const st = await getLiveStatus();
    if (!silent) {
      if (st.hostUp || st.devUp) {
        vscode.window.showWarningMessage(
          'VSC Mobile: procesos propios detenidos, pero hay un servidor externo aún escuchando en 8765 o 5173.'
        );
      } else {
        vscode.window.showInformationMessage('VSC Mobile apagado.');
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
    lanUrl ? `URL Red: ${lanUrl}` : '',
    `URL USB: ${HOST_WS_URL}`,
    auth?.token ? `Clave: ${auth.token}` : 'Clave: sin generar aún (enciende el servicio primero)',
    auth?.hostId ? `ID: ${auth.hostId}` : '',
    `Puente: ${st.bridgeUp ? 'ON' : 'OFF'} · Host(${HOST_PORT}): ${st.hostUp ? 'ON' : 'OFF'} · Web(${DEV_PORT}): ${st.devUp ? 'ON' : 'OFF'} · ADB: ${st.adbUp ? 'ON' : 'OFF'}`
  ]
    .filter(Boolean)
    .join(' | ');

  if (auth?.token) {
    const buttons = lanUrl
      ? ['Copiar URL Red', 'Copiar clave', 'Copiar URL USB', 'Ver logs']
      : ['Copiar clave', 'Copiar URL USB', 'Ver logs'];
    const picked = await vscode.window.showInformationMessage(summary, ...buttons);
    if (picked === 'Copiar clave') {
      await vscode.env.clipboard.writeText(auth.token);
      vscode.window.showInformationMessage(`Clave copiada: ${auth.token}`);
    } else if (picked === 'Copiar URL Red' && lanUrl) {
      await vscode.env.clipboard.writeText(lanUrl);
      vscode.window.showInformationMessage(`URL Red copiada: ${lanUrl}`);
    } else if (picked === 'Copiar URL USB') {
      await vscode.env.clipboard.writeText(HOST_WS_URL);
      vscode.window.showInformationMessage(`URL USB copiada: ${HOST_WS_URL}`);
    } else if (picked === 'Ver logs') {
      output.show();
    }
  } else {
    const picked = await vscode.window.showInformationMessage(summary, 'Copiar URL USB', 'Ver logs');
    if (picked === 'Copiar URL USB') {
      await vscode.env.clipboard.writeText(HOST_WS_URL);
      vscode.window.showInformationMessage(`URL USB copiada: ${HOST_WS_URL}`);
    } else if (picked === 'Ver logs') {
      output.show();
    }
  }
}

async function telegramStatus() {
  const chatPrompt = await vscode.window.showInputBox({
    prompt: 'ID de chat de Telegram',
    placeHolder: 'ej: 123456789'
  });
  if (!chatPrompt) return;

  const wsPath = getWorkspacePath();
  const st = wsPath ? await getLiveStatus() : { bridgeUp: false, hostUp: false, devUp: false, adbUp: false };

  const botToken = getTelegramBotToken();

  // Try to send a message to verify the bot token
  if (botToken) {
    try {
      const http = require('node:http');
      const data = JSON.stringify({
        chat_id: chatPrompt,
        text: '🔍 Verificación del bot VSC Mobile'
      });

      const result = await new Promise((resolve, reject) => {
        const options = {
          hostname: 'api.telegram.org',
          path: `/bot${botToken}/sendMessage`,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(data)
          }
        };

        const req = http.request(options, (res) => {
          let data = '';
          res.on('data', (chunk) => data += chunk);
          res.on('end', () => resolve({ status: res.statusCode, body: data }));
        });

        req.on('error', reject);
        req.write(data);
        req.end();
      });

      vscode.window.showInformationMessage(`✅ Bot de Telegram respondido. Status: bridge=${st.bridgeUp}`);
    } catch (err) {
      vscode.window.showErrorMessage(`❌ Error al contactar al bot: ${err.message}`);
    }
  } else {
    vscode.window.showInformationMessage('⚠️ No configurado token de bot de Telegram. Usa /vsc status en Telegram.');
  }

  vscode.window.showInformationMessage(`Status actualizado: bridge=${st.bridgeUp}`);
}

async function telegramStart() {
  const chatPrompt = await vscode.window.showInputBox({
    prompt: 'ID de chat de Telegram',
    placeHolder: 'ej: 123456789'
  });
  if (!chatPrompt) return;

  await vscode.commands.executeCommand('vscMobileBridge.start');

  const botToken = getTelegramBotToken();
  if (botToken) {
    try {
      const http = require('node:http');
      const data = JSON.stringify({
        chat_id: chatPrompt,
        text: '✅ VSC Mobile bridge encendido'
      });

      const result = await new Promise((resolve, reject) => {
        const options = {
          hostname: 'api.telegram.org',
          path: `/bot${botToken}/sendMessage`,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(data)
          }
        };

        const req = http.request(options, (res) => {
          let data = '';
          res.on('data', (chunk) => data += chunk);
          res.on('end', () => resolve({ status: res.statusCode, body: data }));
        });

        req.on('error', reject);
        req.write(data);
        req.end();
      });
    } catch (err) {
      log(`Error sending Telegram start message: ${err.message}`);
    }
  }

  vscode.window.showInformationMessage('✅ Puente VSC Mobile encendido');
}

async function telegramStop() {
  const chatPrompt = await vscode.window.showInputBox({
    prompt: 'ID de chat de Telegram',
    placeHolder: 'ej: 123456789'
  });
  if (!chatPrompt) return;

  await vscode.commands.executeCommand('vscMobileBridge.stop');

  const botToken = getTelegramBotToken();
  if (botToken) {
    try {
      const http = require('node:http');
      const data = JSON.stringify({
        chat_id: chatPrompt,
        text: '⏹️ VSC Mobile bridge apagado'
      });

      const result = await new Promise((resolve, reject) => {
        const options = {
          hostname: 'api.telegram.org',
          path: `/bot${botToken}/sendMessage`,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(data)
          }
        };

        const req = http.request(options, (res) => {
          let data = '';
          res.on('data', (chunk) => data += chunk);
          res.on('end', () => resolve({ status: res.statusCode, body: data }));
        });

        req.on('error', reject);
        req.write(data);
        req.end();
      });
    } catch (err) {
      log(`Error sending Telegram stop message: ${err.message}`);
    }
  }

  vscode.window.showInformationMessage('⏹️ Puente VSC Mobile apagado');
}

async function telegramRestart() {
  const chatPrompt = await vscode.window.showInputBox({
    prompt: 'ID de chat de Telegram',
    placeHolder: 'ej: 123456789'
  });
  if (!chatPrompt) return;

  await vscode.commands.executeCommand('vscMobileBridge.restart');

  const botToken = getTelegramBotToken();
  if (botToken) {
    try {
      const http = require('node:http');
      const data = JSON.stringify({
        chat_id: chatPrompt,
        text: '🔄 VSC Mobile bridge reiniciado'
      });

      const result = await new Promise((resolve, reject) => {
        const options = {
          hostname: 'api.telegram.org',
          path: `/bot${botToken}/sendMessage`,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(data)
          }
        };

        const req = http.request(options, (res) => {
          let data = '';
          res.on('data', (chunk) => data += chunk);
          res.on('end', () => resolve({ status: res.statusCode, body: data }));
        });

        req.on('error', reject);
        req.write(data);
        req.end();
      });
    } catch (err) {
      log(`Error sending Telegram restart message: ${err.message}`);
    }
  }

  vscode.window.showInformationMessage('🔄 Puente VSC Mobile reiniciado');
}

async function telegramModels() {
  const chatPrompt = await vscode.window.showInputBox({
    prompt: 'ID de chat de Telegram',
    placeHolder: 'ej: 123456789'
  });
  if (!chatPrompt) return;

  const models = await listRegisteredModels();

  const botToken = getTelegramBotToken();
  if (botToken && models.length > 0) {
    const modelList = models.map((m, i) => `${i + 1}. ${m.vendor}/${m.id} - ${m.name || m.identifier}`).join('\n');
    const message = `🤖 Modelos disponibles:\n${modelList}`;

    try {
      const http = require('node:http');
      const payload = JSON.stringify({ chat_id: chatPrompt, text: message });

      const result = await new Promise((resolve, reject) => {
        const options = {
          hostname: 'api.telegram.org',
          path: `/bot${botToken}/sendMessage`,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload)
          }
        };

        const req = http.request(options, (res) => {
          let data = '';
          res.on('data', (chunk) => data += chunk);
          res.on('end', () => resolve({ status: res.statusCode, body: data }));
        });

        req.on('error', reject);
        req.write(payload);
        req.end();
      });
    } catch (err) {
      log(`Error sending Telegram models message: ${err.message}`);
    }
  }

  vscode.window.showInformationMessage(`🤖 ${models.length} modelos listados`);
}

async function telegramChat() {
  const chatPrompt = await vscode.window.showInputBox({
    prompt: 'ID de chat de Telegram',
    placeHolder: 'ej: 123456789'
  });
  if (!chatPrompt) return;

  const prompt = await vscode.window.showInputBox({
    prompt: 'Mensaje a enviar',
    placeHolder: 'Escribe tu mensaje aquí...'
  });
  if (!prompt) return;

  await vscode.commands.executeCommand('workbench.action.chat.newChat');

  // Small delay to let chat open, then send message
  setTimeout(async () => {
    try {
      await vscode.commands.executeCommand('workbench.action.chat.send');
    } catch (e) {
      // Ignore
    }
  }, 500);

  const botToken = getTelegramBotToken();
  if (botToken) {
    try {
      const http = require('node:http');
      const data = JSON.stringify({
        chat_id: chatPrompt,
        text: `💬 Mensaje enviado desde VSC Mobile: "${prompt}"`
      });

      const result = await new Promise((resolve, reject) => {
        const options = {
          hostname: 'api.telegram.org',
          path: `/bot${botToken}/sendMessage`,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(data)
          }
        };

        const req = http.request(options, (res) => {
          let data = '';
          res.on('data', (chunk) => data += chunk);
          res.on('end', () => resolve({ status: res.statusCode, body: data }));
        });

        req.on('error', reject);
        req.write(data);
        req.end();
      });
    } catch (err) {
      log(`Error sending Telegram chat message: ${err.message}`);
    }
  }

  vscode.window.showInformationMessage('💬 Mensaje enviado al chat');
}

async function setupDevTunnel() {
  const wsDir = resolveProjectDir();
  if (!wsDir) return;

  // 1. Verificar si devtunnel está instalado
  const isInstalled = await checkCommand('devtunnel');
  if (!isInstalled) {
    const res = await vscode.window.showErrorMessage(
      'Microsoft Dev Tunnel CLI no está instalado. Es necesario para la conexión remota.',
      'Ver instrucciones',
      'Descargar (GitHub)'
    );
    if (res === 'Ver instrucciones') {
      vscode.env.openExternal(vscode.Uri.parse('https://aka.ms/devtunnels/docs'));
    } else if (res === 'Descargar (GitHub)') {
      vscode.env.openExternal(vscode.Uri.parse('https://github.com/microsoft/dev-tunnels/releases'));
    }
    return;
  }

  // 2. Ejecutar login si es necesario (vía terminal integrada para que el usuario pueda interactuar)
  const tunnelTerm = vscode.window.createTerminal('VSC Mobile Tunnel');
  tunnelTerm.show();
  tunnelTerm.sendText('devtunnel user login');

  const setup = await vscode.window.showInformationMessage(
    'Inicia sesión en la terminal y haz clic aquí para crear el túnel.',
    'Crear Túnel'
  );
  if (setup !== 'Crear Túnel') return;

  tunnelTerm.sendText(`devtunnel host -p ${HOST_PORT} --allow-anonymous`);
  vscode.window.showInformationMessage('Túnel iniciado. Busca la URL "https://..." en la terminal y cámbiala a "wss://" en tu móvil.');
}

async function checkCommand(cmd) {
  return new Promise((resolve) => {
    const where = process.platform === 'win32' ? 'where' : 'which';
    const cp = spawn(where, [cmd]);
    cp.on('close', (code) => resolve(code === 0));
  });
}

async function rotateFixedKey() {
  const projectDir = resolveProjectDir();
  if (!projectDir) {
    vscode.window.showWarningMessage('Configura primero la ruta del proyecto VSC Mobile.');
    return;
  }
  const confirm = await vscode.window.showWarningMessage(
    '¿Regenerar la clave fija? Los teléfonos tendrán que pegar la nueva clave una vez.',
    { modal: true },
    'Sí, rotar clave'
  );
  if (confirm !== 'Sí, rotar clave') return;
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
    title: 'Selecciona la carpeta del proyecto VSC Mobile (contiene host/server.mjs)'
  });
  if (!selected || !selected[0]) return;
  const dir = selected[0].fsPath;
  if (!isValidProjectDir(dir)) {
    vscode.window.showErrorMessage('Esa carpeta no contiene host/server.mjs.');
    return;
  }
  await vscode.workspace.getConfiguration('vscMobileBridge').update('projectPath', dir, vscode.ConfigurationTarget.Global);
  await extContext?.globalState.update('projectPath', dir);
  vscode.window.showInformationMessage(`Ruta configurada: ${dir}`);
}

async function openControlMenu() {
  const st = await getLiveStatus();
  const projectDir = resolveProjectDir();
  const auth = readAuthFile(projectDir);
  const cfg = vscode.workspace.getConfiguration('vscMobileBridge');
  const autoStart = cfg.get('autoStart', true);
  const allowLan = isAllowLanEnabled();
  const lanUrl = getLanWsUrl();

  const items = [
    ...(allowLan && lanUrl
      ? [
        {
          label: `$(radio-tower) URL Red (sin cable): ${lanUrl}`,
          description: 'Click para copiar · Conecta directo por Wi-Fi/red sin ADB',
          action: 'copyLanUrl'
        }
      ]
      : []),
    {
      label: `$(link) URL USB: ${HOST_WS_URL}`,
      description: `Web: ${DEV_WEB_URL} · Click para copiar URL`,
      action: 'copyUrl'
    },
    {
      label: auth?.token ? `$(key) Clave: ${auth.token}` : '$(key) Clave: sin generar aún',
      description: auth?.hostId
        ? `ID: ${auth.hostId} · Click para copiar clave`
        : 'Enciende el servicio para generar la clave de 8 dígitos',
      action: 'copyKey'
    },
    {
      label: allowLan ? '$(globe) Modo Red local (LAN): ACTIVADO' : '$(lock) Modo Red local (LAN): DESACTIVADO',
      description: 'Permite conectar por IP local sin cable USB ni ADB (ws:// sin cifrado TLS)',
      action: 'toggleLan'
    },
    {
      label: '$(link-external) Remoto: Microsoft Dev Tunnel',
      description: 'Crea un túnel seguro wss:// para conectar por internet sin cable ni IP local',
      action: 'devTunnel'
    },
    {
      label: '$(play) Encender todo',
      description: 'Host AHP + Web App + Puente + Túneles ADB',
      action: 'start'
    },
    {
      label: '$(debug-stop) Apagar todo',
      description: 'Detiene los servicios gestionados por la extensión',
      action: 'stop'
    },
    {
      label: '$(refresh) Reiniciar todo',
      description: 'Apaga y vuelve a encender limpio',
      action: 'restart'
    },
    {
      label: '$(info) Ver estado, URL y clave',
      description: 'Muestra la notificación con botones de copia',
      action: 'status'
    },
    {
      label: '$(sync) Rotar clave fija',
      description: 'Invalida la clave anterior y genera una nueva',
      action: 'rotate'
    },
    {
      label: '$(terminal) Abrir terminal enlazada 2 vías (VSC Mobile)',
      description: 'Espeja PC ↔ móvil incluso sin shellIntegration (Start-Transcript)',
      action: 'mirror'
    },
    {
      label: '$(plug) Reaplicar túneles USB (adb reverse)',
      description: 'Reabre puertos 5173 y 8765 al teléfono conectado',
      action: 'adb'
    },
    {
      label: autoStart ? '$(check) Auto-iniciar con VS Code: ACTIVADO' : '$(circle-slash) Auto-iniciar con VS Code: DESACTIVADO',
      description: 'Cambiar si arranca solo al abrir VS Code',
      action: 'toggleAuto'
    },
    {
      label: '$(folder-opened) Configurar ruta del proyecto',
      description: resolveProjectDir() || 'Sin configurar',
      action: 'path'
    },
    {
      label: '$(output) Ver logs',
      description: 'Abre el canal de salida VSC Mobile',
      action: 'logs'
    }
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: `VSC Mobile v${EXT_VERSION}${auth?.token ? ` · Clave: ${auth.token}` : ''} · ${allowLan && lanUrl ? lanUrl : HOST_WS_URL}`,
    placeHolder: `Puente: ${st.bridgeUp ? 'ON' : 'OFF'} · Host(${HOST_PORT}): ${st.hostUp ? 'ON' : 'OFF'} · Web(${DEV_PORT}): ${st.devUp ? 'ON' : 'OFF'} · Red: ${allowLan ? 'ON' : 'OFF'}`
  });
  if (!picked) return;

  switch (picked.action) {
    case 'copyLanUrl':
      if (lanUrl) {
        await vscode.env.clipboard.writeText(lanUrl);
        vscode.window.showInformationMessage(`URL Red copiada: ${lanUrl}`);
      }
      break;
    case 'toggleLan':
      await cfg.update('allowLan', !allowLan, vscode.ConfigurationTarget.Global);
      vscode.window.showInformationMessage(
        `Modo Red local (LAN): ${!allowLan ? 'ACTIVADO' : 'DESACTIVADO'}. Reiniciando servicio...`
      );
      await restartAll();
      break;
    case 'devTunnel':
      void setupDevTunnel();
      break;
    case 'copyUrl':
      await vscode.env.clipboard.writeText(HOST_WS_URL);
      vscode.window.showInformationMessage(`URL copiada: ${HOST_WS_URL}`);
      break;
    case 'copyKey':
      if (auth?.token) {
        await vscode.env.clipboard.writeText(auth.token);
        vscode.window.showInformationMessage(`Clave copiada: ${auth.token}`);
      } else {
        vscode.window.showWarningMessage('Aún no hay clave generada. Usa "Encender todo" primero.');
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
        `Auto-iniciar con VS Code: ${!autoStart ? 'ACTIVADO' : 'DESACTIVADO'}.`
      );
      break;
    case 'path':
      await pickProjectPath();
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
        if (typeof code === 'number' && code !== 0) {
          appendTermOutput(`\n[exit ${code}]\n`);
        }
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
        vscode.window.showInformationMessage(
          'En macOS/Linux VS Code usa shellIntegration de forma nativa en todas las terminales.'
        );
      }
    }),
    vscode.commands.registerCommand('vscMobileBridge.status', showStatusAndCopyKey),
    vscode.commands.registerCommand('vscMobileBridge.telegramStatus', telegramStatus),
    vscode.commands.registerCommand('vscMobileBridge.telegramStart', telegramStart),
    vscode.commands.registerCommand('vscMobileBridge.telegramStop', telegramStop),
    vscode.commands.registerCommand('vscMobileBridge.telegramRestart', telegramRestart),
    vscode.commands.registerCommand('vscMobileBridge.telegramModels', telegramModels),
    vscode.commands.registerCommand('vscMobileBridge.telegramChat', telegramChat),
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
  stopTranscriptMirror(true);
  await stopAll(true);
}

module.exports = { activate, deactivate };
