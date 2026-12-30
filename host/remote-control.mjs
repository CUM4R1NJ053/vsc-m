import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_MAX_DIFF_BYTES = 65_536;
const DEFAULT_MAX_OUTPUT_BYTES = 32_768;
const DEFAULT_APPROVAL_TTL_MS = 10 * 60_000;
const DEFAULT_CMD_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_ALERTS = 50;
const DEFAULT_MAX_TASKS = 30;
const DEFAULT_MAX_APPROVALS = 40;

const HIGH_RISK_RE =
  /\b(rm\s+-rf|rmdir\s+\/s|del\s+\/s|remove-item\b[^;\n]*-recurse|git\s+push\b[^;\n]*--force|git\s+reset\s+--hard|git\s+clean\s+-fd|format\s+[a-z]:|shutdown\b|reboot\b|mkfs\b|dd\s+if=|curl\b[^|\n]*\|\s*(sh|bash)|iwr\b[^|\n]*\|\s*iex)/i;
const MEDIUM_RISK_RE =
  /\b(git\s+push|git\s+commit|git\s+checkout|git\s+restore|npm\s+(install|ci|uninstall|publish)|pip\s+install|apt\s+install|move-item|mv\s+|ren\s+)/i;

function makeShortId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
}

export function isBlockedSensitivePath(relPath, blockedRe) {
  if (!relPath || typeof relPath !== 'string') return true;
  const parts = relPath.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.some((part) => blockedRe.test(part));
}

export function resolveSafeWorkspacePath(workspaceDir, relPath, blockedRe) {
  if (typeof relPath !== 'string') return null;
  const cleaned = relPath.replace(/\\/g, '/').trim();
  if (!cleaned || cleaned.includes('\0') || path.isAbsolute(cleaned) || /^[a-zA-Z]:/.test(cleaned)) {
    return null;
  }
  const root = path.resolve(workspaceDir);
  const full = path.resolve(root, cleaned);
  const rel = path.relative(root, full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  if (isBlockedSensitivePath(rel, blockedRe)) return { full, rel: rel.replace(/\\/g, '/'), blocked: true };
  return { full, rel: rel.replace(/\\/g, '/'), blocked: false };
}

export function assessCommandRisk(command) {
  const cmd = String(command || '').trim();
  if (HIGH_RISK_RE.test(cmd)) return 'high';
  if (MEDIUM_RISK_RE.test(cmd)) return 'medium';
  return 'low';
}

const DEFAULT_GIT_TIMEOUT_MS = 20_000;
const DIFF_CACHE_TTL_MS = 10_000;
const gitQueues = new Map();
const diffCache = new Map();

function runGitSerialized(workspaceDir, fn) {
  const key = path.resolve(workspaceDir).toLowerCase();
  const prev = gitQueues.get(key) || Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  gitQueues.set(key, next);
  next.finally(() => {
    if (gitQueues.get(key) === next) gitQueues.delete(key);
  });
  return next;
}

function invalidateDiffCache(workspaceDir) {
  diffCache.delete(path.resolve(workspaceDir).toLowerCase());
}

function runGit(workspaceDir, args, timeoutMs = DEFAULT_GIT_TIMEOUT_MS) {
  return runGitSerialized(
    workspaceDir,
    () =>
      new Promise((resolve) => {
        const proc = spawn('git', args, {
          cwd: workspaceDir,
          shell: false,
          windowsHide: true
        });
        let stdout = '';
        let stderr = '';
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          proc.kill('SIGTERM');
          resolve({ ok: false, code: -1, stdout, stderr: stderr || 'Timeout ejecutando git' });
        }, timeoutMs);
        proc.stdout?.on('data', (d) => {
          if (stdout.length < 256_000) stdout += String(d);
        });
        proc.stderr?.on('data', (d) => {
          if (stderr.length < 16_000) stderr += String(d);
        });
        proc.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ ok: false, code: -1, stdout: '', stderr: err.message });
        });
        proc.on('close', (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ ok: code === 0, code: code ?? -1, stdout, stderr });
        });
      })
  );
}

function parseNumstat(output) {
  const map = new Map();
  for (const line of output.split(/\r?\n/)) {
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const adds = parts[0] === '-' ? 0 : Number(parts[0]) || 0;
    const dels = parts[1] === '-' ? 0 : Number(parts[1]) || 0;
    const file = parts.slice(2).join('\t').replace(/\\/g, '/');
    const prev = map.get(file) || { additions: 0, deletions: 0 };
    map.set(file, { additions: prev.additions + adds, deletions: prev.deletions + dels });
  }
  return map;
}

export async function getWorkspaceDiffs(workspaceDir, { blockedRe, bypassCache = false } = {}) {
  const cacheKey = path.resolve(workspaceDir).toLowerCase();
  if (!bypassCache) {
    const cached = diffCache.get(cacheKey);
    if (cached && Date.now() - cached.at < DIFF_CACHE_TTL_MS) {
      return cached.value;
    }
  }
  const statusRes = await runGit(workspaceDir, ['status', '--porcelain=v1', '-z']);
  if (!statusRes.ok) {
    return { ok: false, isGitRepo: false, error: statusRes.stderr.trim() || 'No es un repositorio Git', files: [] };
  }
  const tokens = statusRes.stdout.split('\0').filter(Boolean);
  if (tokens.length === 0) {
    const emptyVal = { ok: true, isGitRepo: true, files: [] };
    diffCache.set(cacheKey, { at: Date.now(), value: emptyVal });
    return emptyVal;
  }
  const unstagedStat = await runGit(workspaceDir, ['diff', '--numstat']);
  const stagedStat = await runGit(workspaceDir, ['diff', '--cached', '--numstat']);
  const counts = new Map();
  for (const m of [parseNumstat(unstagedStat.stdout), parseNumstat(stagedStat.stdout)]) {
    for (const [k, v] of m) {
      const prev = counts.get(k) || { additions: 0, deletions: 0 };
      counts.set(k, { additions: prev.additions + v.additions, deletions: prev.deletions + v.deletions });
    }
  }

  const files = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    let filePath = entry.slice(3).replace(/\\/g, '/');
    if (xy[0] === 'R' || xy[0] === 'C') {
      // With -z, rename/copy entries include an extra path token right after.
      i += 1;
    }
    const blocked = isBlockedSensitivePath(filePath, blockedRe);
    const stat = counts.get(filePath) || { additions: 0, deletions: 0 };
    files.push({
      path: filePath,
      status: xy.trim() || 'M',
      untracked: xy === '??',
      staged: xy[0] !== ' ' && xy[0] !== '?',
      blocked,
      additions: blocked ? 0 : stat.additions,
      deletions: blocked ? 0 : stat.deletions
    });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  const value = { ok: true, isGitRepo: true, files };
  diffCache.set(cacheKey, { at: Date.now(), value });
  return value;
}

export async function getFileDiff(
  workspaceDir,
  relPath,
  { blockedRe, maxBytes = DEFAULT_MAX_DIFF_BYTES } = {}
) {
  const target = resolveSafeWorkspacePath(workspaceDir, relPath, blockedRe);
  if (!target) {
    return { ok: false, status: 400, error: 'Ruta de archivo inválida.' };
  }
  if (target.blocked) {
    return { ok: false, status: 403, error: `Diff bloqueado por seguridad: ${path.basename(target.rel)}` };
  }

  const statusRes = await runGit(workspaceDir, ['status', '--porcelain=v1', '--', target.rel]);
  const line = statusRes.stdout.split(/\r?\n/).find(Boolean) || '';
  const xy = line.slice(0, 2);
  const staged = xy.length >= 2 && xy[0] !== ' ' && xy[0] !== '?';
  const untracked = xy === '??';

  if (untracked) {
    if (!existsSync(target.full)) {
      return { ok: false, status: 404, error: 'Archivo no encontrado.' };
    }
    const st = await lstat(target.full);
    if (st.isDirectory()) {
      return {
        ok: true,
        path: target.rel,
        status: '??',
        staged: false,
        untracked: true,
        additions: 0,
        deletions: 0,
        diff: '(directorio nuevo sin seguimiento; ábrelo en Explorar o revisa archivos individuales)',
        truncated: false
      };
    }
    const raw = await readFile(target.full);
    if (raw.includes(0)) {
      return {
        ok: true,
        path: target.rel,
        status: '??',
        staged: false,
        untracked: true,
        additions: 0,
        deletions: 0,
        diff: '(archivo binario nuevo)',
        truncated: false
      };
    }
    const truncated = raw.length > maxBytes;
    const text = raw.subarray(0, maxBytes).toString('utf8');
    // Drop a single trailing newline so a 2-line file shows +2 instead of a phantom blank + line.
    const trimmed = text.replace(/\r?\n$/, '');
    const contentLines = trimmed ? trimmed.split(/\r?\n/) : [];
    const diffLines = [
      `--- /dev/null`,
      `+++ b/${target.rel}`,
      `@@ nuevo archivo @@`,
      ...contentLines.map((l) => `+${l}`)
    ].join('\n');
    return {
      ok: true,
      path: target.rel,
      status: '??',
      staged: false,
      untracked: true,
      additions: contentLines.length,
      deletions: 0,
      diff: diffLines,
      truncated
    };
  }

  let diffRes = await runGit(workspaceDir, ['diff', 'HEAD', '--', target.rel]);
  if (!diffRes.ok || !diffRes.stdout.trim()) {
    const unstaged = await runGit(workspaceDir, ['diff', '--', target.rel]);
    const stagedDiff = await runGit(workspaceDir, ['diff', '--cached', '--', target.rel]);
    const merged = [stagedDiff.stdout.trim(), unstaged.stdout.trim()].filter(Boolean).join('\n');
    diffRes = { ok: true, stdout: merged };
  }
  const fullDiff = diffRes.stdout || '';
  const truncated = Buffer.byteLength(fullDiff, 'utf8') > maxBytes;
  const diff = truncated ? Buffer.from(fullDiff, 'utf8').subarray(0, maxBytes).toString('utf8') : fullDiff;
  let additions = 0;
  let deletions = 0;
  for (const dl of fullDiff.split(/\r?\n/)) {
    if (dl.startsWith('+') && !dl.startsWith('+++')) additions += 1;
    else if (dl.startsWith('-') && !dl.startsWith('---')) deletions += 1;
  }
  return {
    ok: true,
    path: target.rel,
    status: xy.trim() || 'M',
    staged,
    untracked: false,
    additions,
    deletions,
    diff: diff || '(sin cambios de texto para mostrar)',
    truncated
  };
}

export async function approveFileDiff(workspaceDir, relPath, { blockedRe, onSyncVsCodeEdit } = {}) {
  const target = resolveSafeWorkspacePath(workspaceDir, relPath, blockedRe);
  if (!target) {
    return { ok: false, status: 400, error: 'Ruta de archivo inválida.' };
  }
  if (target.blocked) {
    return { ok: false, status: 403, error: `Cambio bloqueado por seguridad: ${path.basename(target.rel)}` };
  }
  const statusRes = await runGit(workspaceDir, ['status', '--porcelain=v1', '--', target.rel]);
  const line = statusRes.stdout.split(/\r?\n/).find(Boolean) || '';
  if (!line) {
    return { ok: false, status: 404, error: 'No hay cambios pendientes para este archivo.' };
  }
  // Tell VS Code Chat Editing Session to Keep the file first so any pending buffer flushes to disk before git add.
  let vscodeSynced = false;
  if (typeof onSyncVsCodeEdit === 'function') {
    vscodeSynced = Boolean(await onSyncVsCodeEdit('accept', target.rel).catch(() => false));
  }
  const addRes = await runGit(workspaceDir, ['add', '--', target.rel]);
  if (!addRes.ok) {
    return { ok: false, status: 400, error: addRes.stderr.trim() || 'No se pudo aprobar (stage) el cambio.' };
  }
  invalidateDiffCache(workspaceDir);
  return { ok: true, path: target.rel, staged: true, vscodeSynced };
}

export async function rejectFileDiff(workspaceDir, relPath, { blockedRe, onSyncVsCodeEdit } = {}) {
  const target = resolveSafeWorkspacePath(workspaceDir, relPath, blockedRe);
  if (!target) {
    return { ok: false, status: 400, error: 'Ruta de archivo inválida.' };
  }
  if (target.blocked) {
    return { ok: false, status: 403, error: `Cambio bloqueado por seguridad: ${path.basename(target.rel)}` };
  }
  const statusRes = await runGit(workspaceDir, ['status', '--porcelain=v1', '--', target.rel]);
  const line = statusRes.stdout.split(/\r?\n/).find(Boolean) || '';
  if (!line) {
    return { ok: false, status: 404, error: 'No hay cambios pendientes para este archivo.' };
  }
  const xy = line.slice(0, 2);

  if (xy === '??') {
    if (!existsSync(target.full)) {
      return { ok: false, status: 404, error: 'Archivo no encontrado.' };
    }
    const st = await lstat(target.full);
    if (st.isSymbolicLink() || st.isDirectory()) {
      return {
        ok: false,
        status: 400,
        error: 'Por seguridad solo se descartan archivos individuales; los directorios nuevos deben borrarse manualmente.'
      };
    }
  }

  // Tell VS Code Chat Editing Session to Undo the file first so its Keep/Undo bar clears cleanly.
  let vscodeSynced = false;
  if (typeof onSyncVsCodeEdit === 'function') {
    vscodeSynced = Boolean(await onSyncVsCodeEdit('reject', target.rel).catch(() => false));
  }

  const afterVscRes = vscodeSynced
    ? await runGit(workspaceDir, ['status', '--porcelain=v1', '--', target.rel])
    : statusRes;
  const afterLine = afterVscRes.stdout.split(/\r?\n/).find(Boolean) || '';
  if (!afterLine) {
    invalidateDiffCache(workspaceDir);
    return {
      ok: true,
      path: target.rel,
      discarded: true,
      removed: !existsSync(target.full),
      vscodeSynced
    };
  }
  const afterXy = afterLine.slice(0, 2);

  if (afterXy === '??') {
    if (!existsSync(target.full)) {
      invalidateDiffCache(workspaceDir);
      return { ok: true, path: target.rel, discarded: true, removed: true, vscodeSynced };
    }
    const st = await lstat(target.full);
    if (st.isSymbolicLink() || st.isDirectory()) {
      return {
        ok: false,
        status: 400,
        error: 'Por seguridad solo se descartan archivos individuales; los directorios nuevos deben borrarse manualmente.'
      };
    }
    await unlink(target.full);
    invalidateDiffCache(workspaceDir);
    return { ok: true, path: target.rel, discarded: true, removed: true, vscodeSynced };
  }

  // Newly staged file with no HEAD entry yet: unstage instead of failing checkout.
  if (afterXy[0] === 'A') {
    const resetRes = await runGit(workspaceDir, ['reset', 'HEAD', '--', target.rel]);
    if (!resetRes.ok) {
      return { ok: false, status: 400, error: resetRes.stderr.trim() || 'No se pudo quitar de stage el archivo nuevo.' };
    }
    const stillExists = existsSync(target.full);
    invalidateDiffCache(workspaceDir);
    return { ok: true, path: target.rel, discarded: true, removed: !stillExists, untracked: stillExists, vscodeSynced };
  }

  const checkoutRes = await runGit(workspaceDir, ['checkout', 'HEAD', '--', target.rel]);
  if (!checkoutRes.ok) {
    return {
      ok: false,
      status: 400,
      error: checkoutRes.stderr.trim() || 'No se pudo revertir el cambio en Git.'
    };
  }
  invalidateDiffCache(workspaceDir);
  return { ok: true, path: target.rel, discarded: true, removed: false, vscodeSynced };
}

function normalizeNtfyUrl(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  const parsed = new URL(clean);
  const isLoopback =
    parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '::1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new Error('La URL de ntfy debe usar https:// (http:// solo permitido en loopback).');
  }
  if (!parsed.pathname || parsed.pathname === '/') {
    throw new Error('Incluye un topic privado en la URL de ntfy (ej. https://ntfy.sh/mi-topic-secreto).');
  }
  return parsed.toString();
}

export function createAlertStore({ maxAlerts = DEFAULT_MAX_ALERTS, ntfyUrl = '' } = {}) {
  const alerts = [];
  let configuredNtfy = '';
  if (ntfyUrl) {
    try {
      configuredNtfy = normalizeNtfyUrl(ntfyUrl);
    } catch {
      configuredNtfy = '';
    }
  }

  async function pushToNtfy(alert) {
    if (!configuredNtfy) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);
    try {
      await fetch(configuredNtfy, {
        method: 'POST',
        headers: {
          Title: alert.title,
          Priority: alert.kind === 'needs_help' ? 'high' : 'default',
          Tags: alert.kind === 'needs_help' ? 'warning' : 'white_check_mark'
        },
        body: alert.body,
        signal: controller.signal
      });
    } catch {
      // Push delivery is best-effort and must never break host tasks.
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    emit({ kind, title, body, refType = '', refId = '' }) {
      const normalizedKind = kind === 'needs_help' ? 'needs_help' : 'done';
      const alert = {
        id: makeShortId('al'),
        kind: normalizedKind,
        title: String(title || '').slice(0, 120),
        body: String(body || '').slice(0, 300),
        refType,
        refId,
        createdAt: Date.now()
      };
      alerts.push(alert);
      while (alerts.length > maxAlerts) alerts.shift();
      void pushToNtfy(alert);
      return alert;
    },
    list(sinceMs = 0) {
      const cutoff = Number(sinceMs) || 0;
      return alerts.filter((a) => a.createdAt > cutoff).slice(-maxAlerts);
    },
    getConfig() {
      let ntfyHost = '';
      if (configuredNtfy) {
        try {
          ntfyHost = new URL(configuredNtfy).origin;
        } catch {
          ntfyHost = '';
        }
      }
      return { ntfyConfigured: Boolean(configuredNtfy), ntfyHost };
    },
    setNtfyUrl(raw) {
      configuredNtfy = normalizeNtfyUrl(raw);
      return this.getConfig();
    }
  };
}

export function createTaskPlanStore({ alertStore, maxTasks = DEFAULT_MAX_TASKS } = {}) {
  const tasks = new Map();

  function normalizeSteps(steps) {
    if (!Array.isArray(steps)) return undefined;
    return steps
      .filter((s) => s && typeof s.label === 'string' && s.label.trim())
      .slice(0, 12)
      .map((s, idx) => ({
        id: String(s.id || `s-${idx + 1}`),
        label: s.label.trim().slice(0, 160),
        status: ['pending', 'active', 'done', 'error'].includes(s.status) ? s.status : 'pending'
      }));
  }

  return {
    upsert(id, patch = {}) {
      const taskId = String(id || makeShortId('task'));
      const now = Date.now();
      const prev = tasks.get(taskId);
      const prevStatus = prev?.status;
      const nextSteps = normalizeSteps(patch.steps) ?? prev?.steps ?? [];
      let progress = typeof patch.progress === 'number' ? Math.max(0, Math.min(100, Math.round(patch.progress))) : (prev?.progress ?? 0);
      if (patch.status === 'done') progress = 100;
      else if (patch.progress === undefined && nextSteps.length > 0) {
        const doneCount = nextSteps.filter((s) => s.status === 'done').length;
        const activeBonus = nextSteps.some((s) => s.status === 'active') ? 0.4 : 0;
        progress = Math.round(((doneCount + activeBonus) / nextSteps.length) * 100);
      }

      const next = {
        id: taskId,
        title: String(patch.title ?? prev?.title ?? 'Tarea del agente').slice(0, 140),
        source: String(patch.source ?? prev?.source ?? 'custom').slice(0, 40),
        status: ['working', 'waiting_approval', 'waiting_input', 'done', 'error'].includes(patch.status)
          ? patch.status
          : (prev?.status ?? 'working'),
        progress,
        detail: String(patch.detail ?? prev?.detail ?? '').slice(0, 300),
        steps: nextSteps,
        comments: prev?.comments ?? [],
        createdAt: prev?.createdAt ?? now,
        updatedAt: now
      };
      tasks.delete(taskId);
      tasks.set(taskId, next);
      while (tasks.size > maxTasks) {
        const oldest = tasks.keys().next().value;
        if (oldest === undefined) break;
        tasks.delete(oldest);
      }

      if (alertStore && patch.notify !== false && prevStatus !== next.status) {
        if (next.status === 'done') {
          alertStore.emit({
            kind: 'done',
            title: '✅ Tarea terminada',
            body: next.title,
            refType: 'task',
            refId: next.id
          });
        } else if (next.status === 'error') {
          alertStore.emit({
            kind: 'needs_help',
            title: '⚠️ Necesito tu ayuda',
            body: `${next.title}: ${next.detail || 'se detuvo con error.'}`,
            refType: 'task',
            refId: next.id
          });
        } else if (next.status === 'waiting_input') {
          alertStore.emit({
            kind: 'needs_help',
            title: '⚠️ Necesito tu ayuda',
            body: `Plan listo para revisar: ${next.title}`,
            refType: 'task',
            refId: next.id
          });
        }
      }

      return next;
    },
    addComment(id, text, author = 'mobile') {
      const task = tasks.get(id);
      if (!task) return null;
      const clean = String(text || '').trim().slice(0, 500);
      if (!clean) throw new Error('El comentario no puede estar vacío.');
      const comment = {
        id: makeShortId('cmt'),
        author: author === 'host' ? 'host' : 'mobile',
        text: clean,
        createdAt: Date.now()
      };
      task.comments.push(comment);
      if (task.comments.length > 30) task.comments.shift();
      task.updatedAt = Date.now();
      return { task, comment };
    },
    get(id) {
      return tasks.get(id) ?? null;
    },
    list() {
      return Array.from(tasks.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    }
  };
}

function executeApprovedCommand(command, cwd, timeoutMs, maxOutputBytes) {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const bin = isWin ? 'powershell.exe' : '/bin/sh';
    const args = isWin
      ? ['-NoProfile', '-NonInteractive', '-Command', command]
      : ['-c', command];
    const proc = spawn(bin, args, {
      cwd,
      shell: false,
      windowsHide: true
    });
    let output = '';
    let settled = false;
    const append = (chunk) => {
      if (output.length >= maxOutputBytes) return;
      const remaining = maxOutputBytes - output.length;
      output += String(chunk).slice(0, remaining);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      proc.kill('SIGTERM');
      resolve({ exitCode: -1, output: `${output}\n[timeout después de ${Math.round(timeoutMs / 1000)}s]` });
    }, timeoutMs);
    proc.stdout?.on('data', append);
    proc.stderr?.on('data', append);
    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: -1, output: err.message });
    });
    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: code ?? -1, output });
    });
  });
}

export function createApprovalStore({
  workspaceDir,
  taskStore,
  alertStore,
  defaultTtlMs = DEFAULT_APPROVAL_TTL_MS,
  cmdTimeoutMs = DEFAULT_CMD_TIMEOUT_MS,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  executor = executeApprovedCommand
} = {}) {
  const approvals = new Map();

  function cleanupExpired() {
    const now = Date.now();
    for (const item of approvals.values()) {
      if (item.status === 'pending' && now >= item.expiresAt) {
        item.status = 'expired';
        item.decidedAt = now;
        taskStore?.upsert(`appr-${item.id}`, {
          title: `Aprobación expirada: ${item.command.slice(0, 60)}`,
          status: 'error',
          detail: 'Expiró sin respuesta desde el teléfono.',
          notify: false
        });
      }
    }
  }

  return {
    request({ command, cwd, reason = '', source = 'agent', ttlMs = defaultTtlMs }) {
      cleanupExpired();
      const cleanCmd = String(command || '').trim();
      if (!cleanCmd) throw new Error('Falta el comando a aprobar.');
      if (cleanCmd.length > 2000) throw new Error('El comando excede el límite de 2000 caracteres.');

      const resolvedCwd = cwd ? path.resolve(cwd) : path.resolve(workspaceDir);
      const id = makeShortId('apr');
      const now = Date.now();
      const riskLevel = assessCommandRisk(cleanCmd);
      const item = {
        id,
        command: cleanCmd,
        cwd: resolvedCwd,
        reason: String(reason || '').trim().slice(0, 300),
        source: String(source || 'agent').slice(0, 40),
        riskLevel,
        status: 'pending',
        createdAt: now,
        expiresAt: now + Math.max(1_000, Number(ttlMs) || defaultTtlMs),
        decidedAt: null,
        comment: '',
        exitCode: null,
        output: ''
      };
      approvals.delete(id);
      approvals.set(id, item);
      while (approvals.size > DEFAULT_MAX_APPROVALS) {
        const oldest = approvals.keys().next().value;
        if (oldest === undefined) break;
        approvals.delete(oldest);
      }

      taskStore?.upsert(`appr-${id}`, {
        title: `Ejecutar: ${cleanCmd.slice(0, 80)}`,
        source: item.source,
        status: 'waiting_approval',
        detail: item.reason || `Directorio: ${resolvedCwd}`,
        steps: [
          { id: 'propose', label: 'Comando propuesto por el agente', status: 'done' },
          { id: 'approve', label: 'Esperando tu aprobación en el teléfono', status: 'active' },
          { id: 'run', label: 'Ejecutar y reportar resultado', status: 'pending' }
        ],
        notify: false
      });

      alertStore?.emit({
        kind: 'needs_help',
        title: '⚠️ Aprobación requerida',
        body: `Quiere ejecutar: ${cleanCmd.slice(0, 120)}`,
        refType: 'approval',
        refId: id
      });

      return item;
    },

    async decide(id, { approved, comment = '' } = {}) {
      cleanupExpired();
      const item = approvals.get(id);
      if (!item) return { ok: false, status: 404, error: 'Solicitud no encontrada.' };
      if (item.status !== 'pending') {
        return { ok: false, status: 409, error: `La solicitud ya está en estado "${item.status}".` };
      }
      const cleanComment = String(comment || '').trim().slice(0, 300);
      item.decidedAt = Date.now();
      item.comment = cleanComment;

      if (!approved) {
        item.status = 'rejected';
        taskStore?.upsert(`appr-${id}`, {
          status: 'done',
          progress: 100,
          detail: cleanComment ? `Rechazado: ${cleanComment}` : 'Rechazado desde el teléfono.',
          steps: [
            { id: 'propose', label: 'Comando propuesto por el agente', status: 'done' },
            { id: 'approve', label: 'Rechazado por ti', status: 'error' },
            { id: 'run', label: 'No ejecutado', status: 'done' }
          ],
          notify: false
        });
        if (cleanComment) taskStore?.addComment(`appr-${id}`, cleanComment, 'mobile');
        return { ok: true, item };
      }

      item.status = 'running';
      taskStore?.upsert(`appr-${id}`, {
        status: 'working',
        detail: 'Ejecutando comando aprobado…',
        steps: [
          { id: 'propose', label: 'Comando propuesto por el agente', status: 'done' },
          { id: 'approve', label: 'Aprobado desde el teléfono', status: 'done' },
          { id: 'run', label: 'Ejecutando en tu PC', status: 'active' }
        ],
        notify: false
      });

      // Execute asynchronously so HTTP returns quickly on long commands, while awaiting short runs.
      const runPromise = Promise.resolve(executor(item.command, item.cwd, cmdTimeoutMs, maxOutputBytes))
        .then((res) => {
          item.exitCode = typeof res?.exitCode === 'number' ? res.exitCode : -1;
          item.output = String(res?.output ?? '').slice(0, maxOutputBytes);
          item.status = item.exitCode === 0 ? 'completed' : 'failed';
          taskStore?.upsert(`appr-${id}`, {
            status: item.status === 'completed' ? 'done' : 'error',
            progress: 100,
            detail: item.status === 'completed'
              ? `Terminó OK (exit 0).`
              : `Salió con código ${item.exitCode}.`,
            steps: [
              { id: 'propose', label: 'Comando propuesto por el agente', status: 'done' },
              { id: 'approve', label: 'Aprobado desde el teléfono', status: 'done' },
              {
                id: 'run',
                label: item.status === 'completed' ? 'Ejecutado correctamente' : `Falló (exit ${item.exitCode})`,
                status: item.status === 'completed' ? 'done' : 'error'
              }
            ]
          });
          return item;
        })
        .catch((err) => {
          item.exitCode = -1;
          item.output = err instanceof Error ? err.message : String(err);
          item.status = 'failed';
          taskStore?.upsert(`appr-${id}`, {
            status: 'error',
            detail: item.output,
            notify: true
          });
          return item;
        });

      const finishedFast = await Promise.race([
        runPromise,
        new Promise((r) => setTimeout(() => r(null), 1500))
      ]);
      return { ok: true, item: finishedFast || item };
    },

    list() {
      cleanupExpired();
      return Array.from(approvals.values()).sort((a, b) => b.createdAt - a.createdAt);
    },

    get(id) {
      cleanupExpired();
      return approvals.get(id) ?? null;
    }
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes = 64_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Cuerpo JSON demasiado grande.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

export async function handleRemoteApi({
  req,
  res,
  urlPath,
  searchParams,
  workspaceDir,
  blockedRe,
  approvals,
  tasks,
  alerts,
  onForwardComment,
  onNewVsCodeChat,
  onSyncVsCodeEdit,
  extraOverview
}) {
  try {
    if (req.method === 'GET' && urlPath === '/api/overview') {
      const since = Number(searchParams.get('since') || '0') || 0;
      const bypassCache = searchParams.get('fresh') === '1';
      const diffs = await getWorkspaceDiffs(workspaceDir, { blockedRe, bypassCache });
      const extra = typeof extraOverview === 'function' ? (extraOverview() || {}) : {};
      sendJson(res, 200, {
        ok: true,
        diffs,
        approvals: approvals.list(),
        tasks: tasks.list(),
        alerts: alerts.list(since),
        alertConfig: alerts.getConfig(),
        ...extra
      });
      return true;
    }

    if (req.method === 'POST' && urlPath === '/api/chat/new') {
      if (!onNewVsCodeChat) {
        sendJson(res, 200, { ok: true, bridgeOpened: false });
        return true;
      }
      const result = await onNewVsCodeChat();
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (req.method === 'GET' && urlPath === '/api/diffs') {
      const bypassCache = searchParams.get('fresh') === '1';
      const diffs = await getWorkspaceDiffs(workspaceDir, { blockedRe, bypassCache });
      sendJson(res, diffs.ok ? 200 : 400, diffs);
      return true;
    }

    if (req.method === 'GET' && urlPath === '/api/diffs/file') {
      const relPath = searchParams.get('path') || '';
      const result = await getFileDiff(workspaceDir, relPath, { blockedRe });
      sendJson(res, result.ok ? 200 : (result.status || 400), result);
      return true;
    }

    if (req.method === 'POST' && urlPath === '/api/diffs/approve') {
      const body = await readJsonBody(req);
      const result = await approveFileDiff(workspaceDir, body.path || '', { blockedRe, onSyncVsCodeEdit });
      sendJson(res, result.ok ? 200 : (result.status || 400), result);
      return true;
    }

    if (req.method === 'POST' && urlPath === '/api/diffs/reject') {
      const body = await readJsonBody(req);
      const result = await rejectFileDiff(workspaceDir, body.path || '', { blockedRe, onSyncVsCodeEdit });
      sendJson(res, result.ok ? 200 : (result.status || 400), result);
      return true;
    }

    if (req.method === 'GET' && urlPath === '/api/approvals') {
      sendJson(res, 200, { ok: true, items: approvals.list() });
      return true;
    }

    if (req.method === 'POST' && urlPath === '/api/approvals/request') {
      const body = await readJsonBody(req);
      const item = approvals.request({
        command: body.command,
        cwd: body.cwd,
        reason: body.reason,
        source: body.source || 'agent',
        ttlMs: body.ttlMs
      });
      sendJson(res, 201, { ok: true, item });
      return true;
    }

    const decideMatch = /^\/api\/approvals\/([^/]+)\/decide$/.exec(urlPath);
    if (req.method === 'POST' && decideMatch) {
      const id = decodeURIComponent(decideMatch[1]);
      const body = await readJsonBody(req);
      if (typeof body.approved !== 'boolean') {
        sendJson(res, 400, { ok: false, error: 'Falta el campo booleano "approved".' });
        return true;
      }
      const result = await approvals.decide(id, {
        approved: body.approved,
        comment: body.comment
      });
      sendJson(res, result.ok ? 200 : (result.status || 400), result);
      return true;
    }

    if (req.method === 'GET' && urlPath === '/api/tasks') {
      sendJson(res, 200, { ok: true, items: tasks.list() });
      return true;
    }

    if (req.method === 'POST' && urlPath === '/api/tasks') {
      const body = await readJsonBody(req);
      const item = tasks.upsert(body.id, {
        title: body.title,
        source: body.source || 'custom',
        status: body.status || 'working',
        progress: body.progress,
        detail: body.detail,
        steps: body.steps
      });
      sendJson(res, 200, { ok: true, item });
      return true;
    }

    const commentMatch = /^\/api\/tasks\/([^/]+)\/comment$/.exec(urlPath);
    if (req.method === 'POST' && commentMatch) {
      const id = decodeURIComponent(commentMatch[1]);
      const body = await readJsonBody(req);
      const added = tasks.addComment(id, body.text, 'mobile');
      if (!added) {
        sendJson(res, 404, { ok: false, error: 'Tarea no encontrada.' });
        return true;
      }
      let forwarded = false;
      if (body.forwardToVsCode && onForwardComment) {
        forwarded = await onForwardComment(added.task, added.comment).catch(() => false);
      }
      sendJson(res, 200, { ok: true, task: added.task, comment: added.comment, forwarded });
      return true;
    }

    if (req.method === 'GET' && urlPath === '/api/alerts') {
      const since = Number(searchParams.get('since') || '0') || 0;
      sendJson(res, 200, { ok: true, items: alerts.list(since), config: alerts.getConfig() });
      return true;
    }

    if (req.method === 'POST' && urlPath === '/api/alerts/config') {
      const body = await readJsonBody(req);
      const config = alerts.setNtfyUrl(body.ntfyUrl || '');
      sendJson(res, 200, { ok: true, config });
      return true;
    }

    if (req.method === 'POST' && urlPath === '/api/alerts/test') {
      const body = await readJsonBody(req);
      const kind = body.kind === 'needs_help' ? 'needs_help' : 'done';
      const alert = alerts.emit({
        kind,
        title: kind === 'needs_help' ? '⚠️ Prueba: necesito tu ayuda' : '✅ Prueba: tarea terminada',
        body: 'Las alertas de VSC Mobile están funcionando correctamente.',
        refType: 'test'
      });
      sendJson(res, 200, { ok: true, alert });
      return true;
    }

    sendJson(res, 404, { ok: false, error: 'Endpoint no encontrado' });
    return true;
  } catch (err) {
    sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    return true;
  }
}
