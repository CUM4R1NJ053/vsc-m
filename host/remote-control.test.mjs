import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  approveFileDiff,
  assessCommandRisk,
  createAlertStore,
  createApprovalStore,
  createTaskPlanStore,
  getFileDiff,
  getWorkspaceDiffs,
  rejectFileDiff
} from './remote-control.mjs';
import { extractVsCodeRequest, readLatestVsCodeChatSession, startLocalHost } from './server.mjs';

const BLOCKED_RE = /^(\.env(\..+)?|.*\.(jks|keystore|pem|p12|pfx)|id_rsa.*)$/i;

describe('workspace diffs', () => {
  it('lists modified/untracked files, computes numstat, blocks secrets, and rejects path traversal', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vscm-diff-'));
    try {
      execFileSync('git', ['init'], { cwd: dir });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });

      await writeFile(path.join(dir, 'app.txt'), 'line1\nline2\n', 'utf8');
      await writeFile(path.join(dir, '.env'), 'SECRET=1\n', 'utf8');
      execFileSync('git', ['add', 'app.txt'], { cwd: dir });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });

      await writeFile(path.join(dir, 'app.txt'), 'line1\nline2-edited\nline3\n', 'utf8');
      await writeFile(path.join(dir, 'notes.txt'), 'hello\n', 'utf8');

      const summary = await getWorkspaceDiffs(dir, { blockedRe: BLOCKED_RE });
      expect(summary.ok).toBe(true);
      const appEntry = summary.files.find((f) => f.path === 'app.txt');
      const envEntry = summary.files.find((f) => f.path === '.env');
      const notesEntry = summary.files.find((f) => f.path === 'notes.txt');

      expect(appEntry).toMatchObject({ additions: 2, deletions: 1, blocked: false });
      expect(envEntry).toMatchObject({ blocked: true, additions: 0, deletions: 0 });
      expect(notesEntry).toMatchObject({ untracked: true, blocked: false });

      const appDiff = await getFileDiff(dir, 'app.txt', { blockedRe: BLOCKED_RE });
      expect(appDiff.ok).toBe(true);
      expect(appDiff.diff).toContain('+line2-edited');
      expect(appDiff.diff).toContain('-line2');

      const notesDiff = await getFileDiff(dir, 'notes.txt', { blockedRe: BLOCKED_RE });
      expect(notesDiff.ok).toBe(true);
      expect(notesDiff.diff).toContain('+hello');
      // Trailing newline must not create a phantom blank + line (+2 -> 1 line here).
      expect(notesDiff.additions).toBe(1);

      const blocked = await getFileDiff(dir, '.env', { blockedRe: BLOCKED_RE });
      expect(blocked.ok).toBe(false);
      expect(blocked.status).toBe(403);

      const traversal = await getFileDiff(dir, '../outside.txt', { blockedRe: BLOCKED_RE });
      expect(traversal.ok).toBe(false);
      expect(traversal.status).toBe(400);

      // Approve (stage) app.txt and sync VS Code editing session Keep first
      const vscCalls = [];
      const approved = await approveFileDiff(dir, 'app.txt', {
        blockedRe: BLOCKED_RE,
        onSyncVsCodeEdit: async (action, rel) => {
          vscCalls.push([action, rel]);
          return true;
        }
      });
      expect(approved).toMatchObject({ ok: true, path: 'app.txt', staged: true, vscodeSynced: true });
      expect(vscCalls).toEqual([['accept', 'app.txt']]);
      const afterApprove = await getFileDiff(dir, 'app.txt', { blockedRe: BLOCKED_RE });
      expect(afterApprove).toMatchObject({ ok: true, staged: true, additions: 2, deletions: 1 });

      // Block approve/reject on secrets and traversal
      expect((await approveFileDiff(dir, '.env', { blockedRe: BLOCKED_RE })).status).toBe(403);
      expect((await rejectFileDiff(dir, '.env', { blockedRe: BLOCKED_RE })).status).toBe(403);
      expect((await rejectFileDiff(dir, '../outside.txt', { blockedRe: BLOCKED_RE })).status).toBe(400);

      // Reject (revert) tracked modified+staged file back to HEAD and trigger VS Code Undo
      const reverted = await rejectFileDiff(dir, 'app.txt', {
        blockedRe: BLOCKED_RE,
        onSyncVsCodeEdit: async (action, rel) => {
          vscCalls.push([action, rel]);
          return true;
        }
      });
      expect(reverted).toMatchObject({ ok: true, discarded: true, removed: false, vscodeSynced: true });
      expect(vscCalls).toEqual([['accept', 'app.txt'], ['reject', 'app.txt']]);
      const afterRevertSummary = await getWorkspaceDiffs(dir, { blockedRe: BLOCKED_RE });
      expect(afterRevertSummary.files.some((f) => f.path === 'app.txt')).toBe(false);

      // Newly staged untracked file: reject unstages cleanly instead of failing checkout
      await approveFileDiff(dir, 'notes.txt', { blockedRe: BLOCKED_RE });
      const unstaged = await rejectFileDiff(dir, 'notes.txt', { blockedRe: BLOCKED_RE });
      expect(unstaged).toMatchObject({ ok: true, discarded: true, untracked: true, vscodeSynced: false });

      // If VS Code Undo deletes an untracked file first, reject still returns ok with removed: true
      await writeFile(path.join(dir, 'notes-vsc.txt'), 'temp\n', 'utf8');
      const vscDeleted = await rejectFileDiff(dir, 'notes-vsc.txt', {
        blockedRe: BLOCKED_RE,
        onSyncVsCodeEdit: async (action, rel) => {
          expect(action).toBe('reject');
          expect(rel).toBe('notes-vsc.txt');
          await rm(path.join(dir, rel), { force: true });
          return true;
        }
      });
      expect(vscDeleted).toMatchObject({ ok: true, discarded: true, removed: true, vscodeSynced: true });

      // Reject untracked regular file removes it; untracked directory is refused (400)
      const removed = await rejectFileDiff(dir, 'notes.txt', { blockedRe: BLOCKED_RE });
      expect(removed).toMatchObject({ ok: true, discarded: true, removed: true });
      expect(existsSync(path.join(dir, 'notes.txt'))).toBe(false);

      await mkdir(path.join(dir, 'newdir'));
      await writeFile(path.join(dir, 'newdir', 'a.txt'), 'hi\n', 'utf8');
      const dirRefused = await rejectFileDiff(dir, 'newdir', { blockedRe: BLOCKED_RE });
      expect(dirRefused.ok).toBe(false);
      expect(dirRefused.status).toBe(400);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 15_000);
});

describe('command approvals, task plans, and alerts', () => {
  it('assesses command risk levels accurately', () => {
    expect(assessCommandRisk('git status')).toBe('low');
    expect(assessCommandRisk('npm install lodash')).toBe('medium');
    expect(assessCommandRisk('rm -rf /tmp/foo')).toBe('high');
    expect(assessCommandRisk('git push --force origin main')).toBe('high');
  });

  it('requires explicit approval, prevents execution on reject, prevents double decide, and fires smart alerts', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vscm-appr-'));
    const executed = [];
    const alerts = createAlertStore();
    const tasks = createTaskPlanStore({ alertStore: alerts });
    const approvals = createApprovalStore({
      workspaceDir: dir,
      taskStore: tasks,
      alertStore: alerts,
      executor: async (cmd) => {
        executed.push(cmd);
        return { exitCode: 0, output: `ran: ${cmd}` };
      }
    });

    try {
      // Reject flow never executes
      const r1 = approvals.request({ command: 'echo dangerous', reason: 'test' });
      expect(r1.status).toBe('pending');
      expect(alerts.list().some((a) => a.kind === 'needs_help')).toBe(true);

      const denied = await approvals.decide(r1.id, { approved: false, comment: 'no ejecutar' });
      expect(denied.ok).toBe(true);
      expect(denied.item.status).toBe('rejected');
      expect(executed).toEqual([]);

      const again = await approvals.decide(r1.id, { approved: true });
      expect(again.ok).toBe(false);
      expect(again.status).toBe(409);

      // Approve flow executes once and triggers done alert
      const r2 = approvals.request({ command: 'echo ok', reason: 'check' });
      const ok = await approvals.decide(r2.id, { approved: true });
      expect(ok.ok).toBe(true);
      expect(ok.item.status).toBe('completed');
      expect(ok.item.output).toBe('ran: echo ok');
      expect(executed).toEqual(['echo ok']);
      expect(alerts.list().some((a) => a.kind === 'done')).toBe(true);

      // Task plans compute progress and record comments
      const plan = tasks.upsert('plan-1', {
        title: 'Arreglar login',
        status: 'waiting_input',
        steps: [
          { label: 'Validar', status: 'done' },
          { label: 'Probar', status: 'active' },
          { label: 'Subir', status: 'pending' }
        ]
      });
      expect(plan.progress).toBe(47);
      const commented = tasks.addComment('plan-1', 'primero las pruebas');
      expect(commented.task.comments).toHaveLength(1);
      expect(commented.comment.text).toBe('primero las pruebas');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('validates ntfy URLs and sends best-effort push without secrets', async () => {
    const received = [];
    const srv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        received.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
        res.writeHead(200);
        res.end('ok');
      });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;

    try {
      const alerts = createAlertStore();
      expect(() => alerts.setNtfyUrl('http://ntfy.sh/public-topic')).toThrow(/https/i);
      expect(() => alerts.setNtfyUrl('https://ntfy.sh/')).toThrow(/topic/i);
      alerts.setNtfyUrl(`http://127.0.0.1:${port}/vsc-test-topic`);
      alerts.emit({ kind: 'done', title: 'Listo', body: 'Sin secretos' });
      await new Promise((r) => setTimeout(r, 150));
      expect(received).toHaveLength(1);
      expect(received[0].url).toBe('/vsc-test-topic');
      expect(received[0].body).toBe('Sin secretos');
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });

  it('serves /api/overview and enforces CORS + auth over live host security gate', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vscm-api-'));
    const running = await startLocalHost({
      port: 0,
      host: '127.0.0.1',
      authFile: path.join(dir, 'auth.json'),
      workspaceDir: dir,
      enableVsc: false,
      enableTerminals: false,
      autoDetectFreeLlm: false,
      approvalExecutor: async (cmd) => ({ exitCode: 0, output: `ok:${cmd}` })
    });

    try {
      const base = `http://127.0.0.1:${running.port}`;

      // CORS preflight allowed for capacitor://localhost, denied for evil origin
      const preOk = await fetch(`${base}/api/overview`, {
        method: 'OPTIONS',
        headers: { Origin: 'capacitor://localhost' }
      });
      expect(preOk.status).toBe(204);
      expect(preOk.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');

      const preBad = await fetch(`${base}/api/overview`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' }
      });
      expect(preBad.status).toBe(403);

      // Missing auth rejected
      const unauth = await fetch(`${base}/api/overview`);
      expect(unauth.status).toBe(401);

      // Authenticated roundtrip: propose -> overview -> approve
      const reqRes = await fetch(`${base}/api/approvals/request`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${running.token}`,
          'Content-Type': 'application/json',
          Origin: 'https://localhost'
        },
        body: JSON.stringify({ command: 'npm test', reason: 'Verificar cambios' })
      });
      expect(reqRes.status).toBe(201);
      const { item } = await reqRes.json();

      const ovRes = await fetch(`${base}/api/overview`, {
        headers: { Authorization: `Bearer ${running.token}`, Origin: 'https://localhost' }
      });
      expect(ovRes.status).toBe(200);
      expect(ovRes.headers.get('access-control-allow-origin')).toBe('https://localhost');
      const ov = await ovRes.json();
      expect(ov.approvals.some((a) => a.id === item.id && a.status === 'pending')).toBe(true);
      expect(ov.alerts.some((a) => a.kind === 'needs_help')).toBe(true);

      const decRes = await fetch(`${base}/api/approvals/${item.id}/decide`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${running.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ approved: true })
      });
      expect(decRes.status).toBe(200);
      const decided = await decRes.json();
      expect(decided.item.status).toBe('completed');
      expect(decided.item.output).toBe('ok:npm test');
      expect(ov.chatActivity).toEqual({});

      const newChatRes = await fetch(`${base}/api/chat/new`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${running.token}` }
      });
      expect(newChatRes.status).toBe(200);
      expect(await newChatRes.json()).toMatchObject({ ok: true, bridgeOpened: false });
    } finally {
      await running.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('pins preferred VS Code session, excludes old sessions, and parses live activity steps', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vscm-pin-'));
    const wsDir = path.join(dir, 'repo');
    const storageRoot = path.join(dir, 'storage');
    const hashDir = path.join(storageRoot, 'ws1');
    const csDir = path.join(hashDir, 'chatSessions');
    await mkdir(wsDir, { recursive: true });
    await mkdir(csDir, { recursive: true });
    await writeFile(
      path.join(hashDir, 'workspace.json'),
      JSON.stringify({ folder: pathToFileURL(wsDir).href }),
      'utf8'
    );

    const oldFile = path.join(csDir, 'old.json');
    await writeFile(
      oldFile,
      JSON.stringify({
        sessionId: 'sess-old',
        requests: [
          {
            requestId: 'r1',
            timestamp: 1000,
            message: { text: 'old prompt' },
            modelState: { value: 1 },
            response: [
              { kind: 'toolInvocationSerialized', toolId: 'copilot_readFile', invocationMessage: { value: '$(file) Reading [](file:///c%3A/repo/scripts/setup.mjs)' }, pastTenseMessage: { value: '$(check) Read [](file:///c%3A/repo/scripts/setup.mjs)' }, isComplete: true },
              { kind: 'toolInvocationSerialized', toolId: 'copilot_tip', invocationMessage: { value: 'Enable [shell integration](https://code.visualstudio.com/docs/terminal/shell-integration) now' }, isComplete: true },
              { kind: 'toolInvocationSerialized', toolId: 'copilot_tip', invocationMessage: { value: 'Enable [shell integration](https://code.visualstudio.com/docs/terminal/shell-integration) now' }, isComplete: true },
              { kind: 'textEditGroup', uri: { path: '/repo/src/app.tsx' }, done: true },
              { kind: 'thinking', value: 'Checking state hooks\nMore detail' },
              { kind: 'warning', content: 'Rate limit near' },
              { kind: 'mcpServersStarting', didStartServerIds: ['filesystem'] },
              { value: 'Final answer.' }
            ]
          }
        ]
      }),
      'utf8'
    );
    await new Promise((r) => setTimeout(r, 30));
    const otherFile = path.join(csDir, 'other.json');
    await writeFile(
      otherFile,
      JSON.stringify({
        sessionId: 'sess-other',
        requests: [
          {
            requestId: 'r2',
            timestamp: 2000,
            message: { text: 'other tab prompt' },
            modelState: { value: 1 },
            response: [{ value: 'Other reply.' }]
          }
        ]
      }),
      'utf8'
    );

    try {
      // Without pinning, most recently written session is returned.
      const latest = await readLatestVsCodeChatSession(wsDir, storageRoot);
      expect(latest.sessionId).toBe('sess-other');

      // Even if VS Code re-flushes the older tab later (newer mtimeMs), prefer newest message timestamp.
      const { utimes } = await import('node:fs/promises');
      const future = new Date(Date.now() + 60_000);
      await utimes(oldFile, future, future);
      const stillLatest = await readLatestVsCodeChatSession(wsDir, storageRoot);
      expect(stillLatest.sessionId).toBe('sess-other');

      // With preferredSessionId, pinned session stays locked even when another file is newer.
      const pinned = await readLatestVsCodeChatSession(wsDir, storageRoot, {
        preferredSessionId: 'sess-old'
      });
      expect(pinned.sessionId).toBe('sess-old');
      expect(pinned.requests[0].responseText).toBe('Final answer.');
      expect(pinned.requests[0].activitySteps).toEqual([
        { kind: 'tool', label: 'Read setup.mjs', done: true },
        { kind: 'tool', label: 'Enable shell integration now', done: true },
        { kind: 'edit', label: 'app.tsx', done: true },
        { kind: 'thinking', label: 'Checking state hooks', done: true },
        { kind: 'warning', label: 'Rate limit near', done: true },
        { kind: 'progress', label: 'MCP: filesystem', done: true }
      ]);

      // Excluding all existing sessions returns null until VS Code creates the new session file.
      const waiting = await readLatestVsCodeChatSession(wsDir, storageRoot, {
        excludeSessionIds: new Set(['sess-old', 'sess-other'])
      });
      expect(waiting).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('does not prematurely close VS Code 1.108 in-flight value=2 requests and renders inline references', () => {
    const inFlight = extractVsCodeRequest({
      requestId: 'req-inflight',
      timestamp: Date.now(),
      message: { text: 'Revisa el código' },
      modelState: { value: 2, completedAt: Date.now() },
      response: []
    });
    expect(inFlight.completed).toBe(false);
    expect(inFlight.cancelled).toBe(false);

    const cancelled = extractVsCodeRequest({
      requestId: 'req-cancelled',
      timestamp: Date.now(),
      message: { text: 'Cancela esto' },
      modelState: { value: 2, completedAt: Date.now() },
      result: { timings: { totalElapsed: 1200 } },
      response: []
    });
    expect(cancelled.completed).toBe(true);
    expect(cancelled.cancelled).toBe(true);

    const historical = extractVsCodeRequest({
      requestId: 'req-hist',
      timestamp: Date.now(),
      message: { text: 'Viejo' },
      modelState: { value: 2, completedAt: Date.now() },
      response: []
    }, { historical: true });
    expect(historical.completed).toBe(true);
    expect(historical.cancelled).toBe(true);

    const done = extractVsCodeRequest({
      requestId: 'req-done',
      timestamp: Date.now(),
      message: { text: 'Revisa' },
      modelState: { value: 1, completedAt: Date.now() },
      result: { timings: { totalElapsed: 2400 } },
      response: [
        { value: 'Revisando (' },
        { kind: 'inlineReference', inlineReference: { fsPath: 'C:\\repo\\tsconfig.json' } },
        { value: ', ' },
        { kind: 'inlineReference', inlineReference: { fsPath: 'C:\\repo\\package.json' } },
        { value: ')' }
      ]
    });
    expect(done.completed).toBe(true);
    expect(done.cancelled).toBe(false);
    expect(done.responseText).toBe('Revisando (`tsconfig.json`, `package.json`)');
  });
});
