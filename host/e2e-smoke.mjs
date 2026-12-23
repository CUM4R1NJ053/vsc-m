import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rename, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AhpClient } from '@microsoft/agent-host-protocol/client';
import { WebSocketTransport } from '@microsoft/agent-host-protocol/ws';
import { chatReducer, SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import WebSocket from 'ws';
import { startLocalHost } from './server.mjs';

function expectHandshakeRejected(url, headers, expectedStatus) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers });
    let settled = false;
    socket.on('unexpected-response', (_req, res) => {
      settled = true;
      socket.terminate();
      try {
        assert.equal(res.statusCode, expectedStatus);
        resolve();
      } catch (err) {
        reject(err);
      }
    });
    socket.on('open', () => {
      if (!settled) {
        settled = true;
        socket.terminate();
        reject(new Error(`Se esperaba HTTP ${expectedStatus} pero el socket se abrió`));
      }
    });
    socket.on('error', (err) => {
      if (!settled) reject(err);
    });
  });
}

// 1. Verify empty token env var generates persistent fixed key (AnyDesk-style) and enforces 401 + 403
const tempAuthDir = await mkdtemp(path.join(tmpdir(), 'vsc-ahp-auth-'));
const tempAuthFile = path.join(tempAuthDir, 'host-auth.json');
const running = await startLocalHost({
  port: 0,
  token: '   ',
  authFile: tempAuthFile,
  autoDetectFreeLlm: false,
  chunkDelayMs: 40
});
assert.match(running.token, /^\d{8}$/, 'Un token vacío debe reemplazarse por una clave de 8 dígitos');
assert.match(running.hostId, /^\d{3}-\d{3}-\d{3}$/, 'El hostId debe tener formato ###-###-###');
assert.equal(running.authSource, 'created');
const initialHostId = running.hostId;
const initialToken = running.token;
let client = null;

try {
  await expectHandshakeRejected(`${running.wsUrl}?tkn=`, {}, 401);
  await expectHandshakeRejected(`${running.wsUrl}?tkn=wrong-token`, {}, 401);
  await expectHandshakeRejected(
    `${running.wsUrl}?tkn=${running.token}`,
    { Origin: 'https://evil.example' },
    403
  );
  await expectHandshakeRejected(
    `${running.wsUrl}?tkn=${running.token}`,
    { Origin: 'http://evil.localhost' },
    403
  );

  // 2. Valid handshake + listSessions (empty) + createSession + subscribe
  const transport = await WebSocketTransport.connect(`${running.wsUrl}?tkn=${running.token}`);
  client = new AhpClient(transport, { requestTimeoutMs: 5000 });
  client.connect();

  const init = await client.initialize({
    clientId: 'e2e-smoke',
    protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
    initialSubscriptions: ['ahp-root://']
  });
  assert.ok(SUPPORTED_PROTOCOL_VERSIONS.includes(init.protocolVersion));

  const emptyList = await client.request('listSessions', { channel: 'ahp-root://' });
  assert.equal(emptyList.items.length, 0);

  const sessionUri = 'ahp-session:/e2e-1';
  await client.request('createSession', { channel: sessionUri });

  // 2b. Verify workspace file listing and secret read blocking via AHP resources
  const rootFileUri = pathToFileURL(process.cwd() + path.sep).href;
  const listedFiles = await client.resourceList({ uri: rootFileUri });
  assert.ok(listedFiles.entries.some((e) => e.name === 'package.json'));
  await assert.rejects(
    () => client.resourceRead({ uri: pathToFileURL(path.join(process.cwd(), '.env')).href }),
    /bloqueada|not found|ENOENT/i
  );

  const sessionSub = await client.subscribe(sessionUri);
  const chatUri = sessionSub.result.snapshot.state.defaultChat;
  assert.ok(chatUri, 'La sesión debe exponer defaultChat');

  const chatSub = await client.subscribe(chatUri);
  let state = chatSub.result.snapshot.state;
  let deltas = 0;

  // 3. Streaming turn + 4. Mid-stream cancellation in one continuous subscription loop
  const turn1Id = 'turn-e2e-1';
  const turn2Id = 'turn-e2e-2';
  let turn1Done = false;
  let cancelled = false;
  let cancelObserved = false;

  client.dispatch(chatUri, {
    type: 'chat/turnStarted',
    turnId: turn1Id,
    startedAt: new Date().toISOString(),
    message: { text: 'hola mundo', origin: { kind: 'user' } }
  });

  for await (const evt of chatSub.subscription) {
    if (evt.type !== 'action') continue;
    const action = evt.params.action;
    if (!turn1Done && action.type === 'chat/delta') deltas += 1;
    state = chatReducer(state, action);

    if (!turn1Done && action.type === 'chat/turnComplete') {
      turn1Done = true;
      assert.ok(deltas >= 2, `Se esperaban múltiples chunks en streaming, recibidos: ${deltas}`);
      assert.equal(state.turns.length, 1);
      assert.ok(
        state.turns[0].responseParts
          .filter((p) => p.kind === 'markdown')
          .map((p) => p.content)
          .join('')
          .includes('hola mundo')
      );

      const listed = await client.request('listSessions', { channel: 'ahp-root://' });
      assert.equal(listed.items.length, 1, 'Tras el primer turno, listSessions debe incluir la sesión');

      client.dispatch(chatUri, {
        type: 'chat/turnStarted',
        turnId: turn2Id,
        startedAt: new Date().toISOString(),
        message: { text: 'cancelar esto', origin: { kind: 'user' } }
      });
      continue;
    }

    if (turn1Done && action.type === 'chat/delta' && !cancelled) {
      cancelled = true;
      client.dispatch(chatUri, { type: 'chat/turnCancelled', turnId: turn2Id, duration: 0 });
    }
    if (turn1Done && action.type === 'chat/turnCancelled') {
      cancelObserved = true;
      break;
    }
  }

  assert.equal(turn1Done, true);
  assert.equal(cancelled, true);
  assert.equal(cancelObserved, true);

  await chatSub.subscription.close();
  await sessionSub.subscription.close();
} finally {
  if (client) await client.shutdown().catch(() => undefined);
  await running.close();
}

// 1b. Verify fixed key persists across restart and --rotate-key invalidates the old key
const restarted = await startLocalHost({
  port: 0,
  token: '',
  authFile: tempAuthFile,
  autoDetectFreeLlm: false
});
try {
  assert.equal(restarted.authSource, 'file');
  assert.equal(restarted.hostId, initialHostId);
  assert.equal(restarted.token, initialToken);
} finally {
  await restarted.close();
}

const rotated = await startLocalHost({
  port: 0,
  token: '',
  authFile: tempAuthFile,
  rotateKey: true,
  autoDetectFreeLlm: false
});
try {
  assert.equal(rotated.authSource, 'rotated');
  assert.notEqual(rotated.token, initialToken);
  await expectHandshakeRejected(`${rotated.wsUrl}?tkn=${initialToken}`, {}, 401);
} finally {
  await rotated.close();
  await rm(tempAuthDir, { recursive: true, force: true });
}

// 5. Verify agente-vsc queue bridge round-trip in an isolated temp dir (never touches real user queue)
const tempQueue = await mkdtemp(path.join(tmpdir(), 'vsc-ahp-queue-'));
const tempQueueAuth = await mkdtemp(path.join(tmpdir(), 'vsc-ahp-qauth-'));
const qHost = await startLocalHost({
  port: 0,
  authFile: path.join(tempQueueAuth, 'host-auth.json'),
  autoDetectFreeLlm: false,
  enableVsc: true,
  queueDir: tempQueue,
  queuePollMs: 40
});
let qClient = null;
try {
  const qTransport = await WebSocketTransport.connect(`${qHost.wsUrl}?tkn=${qHost.token}`);
  qClient = new AhpClient(qTransport, { requestTimeoutMs: 5000 });
  qClient.connect();
  const qInit = await qClient.initialize({
    clientId: 'e2e-queue',
    protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
    initialSubscriptions: ['ahp-root://']
  });
  const qRoot = qInit.snapshots?.find((s) => s.resource === 'ahp-root://');
  assert.ok(
    qRoot?.state?.agents?.some((a) => a.provider === 'agente-vsc'),
    'agente-vsc debe registrarse cuando enableVsc=true y existe queueDir'
  );
  await qClient.request('createSession', { channel: 'ahp-session:/e2e-q', provider: 'agente-vsc' });
  const sSub = await qClient.subscribe('ahp-session:/e2e-q');
  const cUri = sSub.result.snapshot.state.defaultChat;
  const cSub = await qClient.subscribe(cUri);
  let cState = cSub.result.snapshot.state;

  qClient.dispatch(cUri, {
    type: 'chat/turnStarted',
    turnId: 'turn-q-1',
    startedAt: new Date().toISOString(),
    message: { text: 'prueba cola real', origin: { kind: 'user' } }
  });

  // Simulate hermes.agente-vsc picking up and completing the task
  const workerSim = (async () => {
    const pendingDir = path.join(tempQueue, 'pendientes');
    const doneDir = path.join(tempQueue, 'completadas');
    const deadline = Date.now() + 5000;
    let files = [];
    while (Date.now() < deadline) {
      files = (await readdir(pendingDir).catch(() => [])).filter((f) => f.endsWith('.json'));
      if (files.length > 0) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.equal(files.length, 1, `Se esperaba 1 tarea pendiente, hay ${files.length}`);
    const src = path.join(pendingDir, files[0]);
    const task = JSON.parse(await readFile(src, 'utf8'));
    task.worker = 'Alfa-Test';
    task.resultado = 'Tarea completada desde worker simulado.';
    const dst = path.join(doneDir, files[0]);
    await rename(src, dst);
    await writeFile(dst, JSON.stringify(task, null, 2), 'utf8');
  })().catch((err) => {
    void qClient.unsubscribe(cUri).catch(() => undefined);
    throw err;
  });

  let finalText = '';
  const qTimer = setTimeout(() => {
    void qClient.unsubscribe(cUri).catch(() => undefined);
  }, 8000);
  try {
    for await (const evt of cSub.subscription) {
      if (evt.type !== 'action') continue;
      cState = chatReducer(cState, evt.params.action);
      if (evt.params.action.type === 'chat/turnComplete') {
        finalText = cState.turns.at(-1).responseParts
          .filter((p) => p.kind === 'markdown')
          .map((p) => p.content)
          .join('');
        break;
      }
    }
  } finally {
    clearTimeout(qTimer);
  }
  await workerSim;
  assert.ok(finalText.includes('Tarea completada desde worker simulado.'), `Texto inesperado: ${finalText}`);

  await cSub.subscription.close();
  await sSub.subscription.close();
} finally {
  if (qClient) await qClient.shutdown().catch(() => undefined);
  await qHost.close();
  await rm(tempQueue, { recursive: true, force: true });
  await rm(tempQueueAuth, { recursive: true, force: true });
}

// 6. Verify /models probe, model forwarding, multi-turn history, and chat/error HTTP 500
const receivedBodies = [];
const mockServer = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        data: [{ id: 'mock-model-a' }, { id: 'mock-model-b' }]
      })
    );
    return;
  }
  let raw = '';
  req.on('data', (chunk) => {
    raw += String(chunk);
  });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    receivedBodies.push(body);
    if (body.messages?.some((m) => String(m.content).includes('forzar 500'))) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end('{"error":"boom"}');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const reply = `echo:${body.model}:turn${receivedBodies.length}`;
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });
});
await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
const mockAddr = mockServer.address();
const tempErrAuth = await mkdtemp(path.join(tmpdir(), 'vsc-ahp-errauth-'));
const errHost = await startLocalHost({
  port: 0,
  authFile: path.join(tempErrAuth, 'host-auth.json'),
  openAiBaseUrl: `http://127.0.0.1:${mockAddr.port}/v1`,
  openAiModel: 'mock-fav'
});
let errClient = null;

try {
  const errTransport = await WebSocketTransport.connect(`${errHost.wsUrl}?tkn=${errHost.token}`);
  errClient = new AhpClient(errTransport, { requestTimeoutMs: 5000 });
  errClient.connect();
  const errInit = await errClient.initialize({
    clientId: 'e2e-error-check',
    protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
    initialSubscriptions: ['ahp-root://']
  });

  const rootSnap = errInit.snapshots?.find((s) => s.resource === 'ahp-root://');
  const openAiAgent = rootSnap?.state?.agents?.find((a) => a.provider === 'openai-compatible');
  assert.ok(openAiAgent, 'Debe publicar el agente openai-compatible');
  const modelIds = (openAiAgent.models ?? []).map((m) => m.id);
  assert.ok(modelIds.includes('mock-fav'), `Falta modelo favorito mock-fav en ${modelIds.join(',')}`);
  assert.ok(modelIds.includes('mock-model-b'), `Falta modelo live mock-model-b en ${modelIds.join(',')}`);
  assert.equal(openAiAgent.models[0]._meta?.favorite, true);

  const sUri = 'ahp-session:/e2e-err';
  await errClient.request('createSession', { channel: sUri });
  const sSub = await errClient.subscribe(sUri);
  const cUri = sSub.result.snapshot.state.defaultChat;
  const cSub = await errClient.subscribe(cUri);
  let cState = cSub.result.snapshot.state;

  errClient.dispatch(cUri, {
    type: 'chat/turnStarted',
    turnId: 'turn-model-1',
    startedAt: new Date().toISOString(),
    message: { text: 'primer mensaje', origin: { kind: 'user' }, model: { id: 'mock-model-b' } }
  });

  let errorMsg = '';
  let step = 1;
  for await (const evt of cSub.subscription) {
    if (evt.type !== 'action') continue;
    cState = chatReducer(cState, evt.params.action);
    if (step === 1 && evt.params.action.type === 'chat/turnComplete') {
      assert.equal(receivedBodies[0].model, 'mock-model-b');
      step = 2;
      errClient.dispatch(cUri, {
        type: 'chat/turnStarted',
        turnId: 'turn-model-2',
        startedAt: new Date().toISOString(),
        message: { text: 'segundo mensaje', origin: { kind: 'user' }, model: { id: 'mock-model-a' } }
      });
      continue;
    }
    if (step === 2 && evt.params.action.type === 'chat/turnComplete') {
      assert.equal(receivedBodies[1].model, 'mock-model-a');
      const roles = receivedBodies[1].messages.map((m) => `${m.role}:${m.content}`);
      assert.ok(
        roles.some((r) => r === 'user:primer mensaje'),
        `Falta turno previo del usuario en historial: ${JSON.stringify(roles)}`
      );
      assert.ok(
        roles.some((r) => r === 'assistant:echo:mock-model-b:turn1'),
        `Falta respuesta previa del asistente en historial: ${JSON.stringify(roles)}`
      );
      step = 3;
      errClient.dispatch(cUri, {
        type: 'chat/turnStarted',
        turnId: 'turn-err-1',
        startedAt: new Date().toISOString(),
        message: { text: 'forzar 500', origin: { kind: 'user' } }
      });
      continue;
    }
    if (step === 3 && evt.params.action.type === 'chat/error') {
      const lastTurn = cState.turns.at(-1);
      const errPart = lastTurn?.responseParts?.find((p) => p.kind === 'error');
      errorMsg = errPart?.error?.message ?? '';
      break;
    }
  }
  assert.ok(errorMsg.includes('HTTP 500'), `Se esperaba error HTTP 500 preservado, obtenido: "${errorMsg}"`);

  // 7. Verify native AHP terminal channel defaults to workspaceDir (not USERPROFILE)
  const termUri = 'ahp-terminal:/e2e-term-1';
  await errClient.request('createTerminal', {
    channel: termUri,
    claim: { kind: 'client', clientId: 'e2e-error-check' },
    name: 'E2E Shell'
  });
  const tSub = await errClient.subscribe(termUri);
  let termOut = (tSub.result.snapshot.state.content ?? [])
    .map((p) => (p.type === 'command' ? p.output : p.value))
    .join('');

  const termTimer = setTimeout(() => {
    void errClient.unsubscribe(termUri).catch(() => undefined);
  }, 8000);
  try {
    const termCmd =
      process.platform === 'win32'
        ? 'echo AHP_TERM_OK; (Get-Location).Path\r\n'
        : 'echo AHP_TERM_OK; pwd\n';
    errClient.dispatch(termUri, { type: 'terminal/input', data: termCmd });
    for await (const evt of tSub.subscription) {
      if (evt.type === 'action' && evt.params.action.type === 'terminal/data') {
        termOut += evt.params.action.data;
        if (termOut.includes('AHP_TERM_OK') && termOut.includes(process.cwd())) break;
      }
    }
  } finally {
    clearTimeout(termTimer);
    await tSub.subscription.close().catch(() => undefined);
  }
  assert.ok(termOut.includes('AHP_TERM_OK'), `Salida inesperada de terminal: ${termOut}`);
  assert.ok(
    termOut.toLowerCase().includes(process.cwd().toLowerCase()),
    `Terminal debe abrir en workspaceDir (${process.cwd()}), salida: ${termOut}`
  );
  await errClient.request('disposeTerminal', { channel: termUri });

  await cSub.subscription.close();
  await sSub.subscription.close();
} finally {
  if (errClient) await errClient.shutdown().catch(() => undefined);
  await errHost.close();
  await rm(tempErrAuth, { recursive: true, force: true });
  await new Promise((resolve) => mockServer.close(resolve));
}

// 8. Verify 2-way VS Code bridge sync (model switch, same chat, mobile+PC turns, _meta badge)
const tempWs = await mkdtemp(path.join(tmpdir(), 'vsc-ahp-ws-'));
const tempBridgeDir = await mkdtemp(path.join(tmpdir(), 'vsc-ahp-bridge-'));
const tempStorageRoot = await mkdtemp(path.join(tmpdir(), 'vsc-ahp-storage-'));
const tempSyncAuth = await mkdtemp(path.join(tmpdir(), 'vsc-ahp-sauth-'));
const wsHashDir = path.join(tempStorageRoot, 'ws-hash-1');
const csDir = path.join(wsHashDir, 'chatSessions');
await mkdir(csDir, { recursive: true });
await writeFile(
  path.join(wsHashDir, 'workspace.json'),
  JSON.stringify({ folder: pathToFileURL(tempWs).href }),
  'utf8'
);
const sessionFile = path.join(csDir, 'sess-1.json');
const chatDoc = {
  sessionId: 'sess-1',
  inputState: { selectedModel: { identifier: 'freellmapi/claude-opus-4-5' } },
  requests: []
};
await writeFile(sessionFile, JSON.stringify(chatDoc), 'utf8');

const termDoc = {
  activeTerminal: 'powershell',
  cwd: tempWs,
  text: '[PC] listo\n',
  clearSeq: 0,
  baseOffset: 0
};
const bridgeCalls = [];
const mockBridge = http.createServer((req, res) => {
  if (req.headers.authorization !== 'Bearer bridge-test-token') {
    res.writeHead(401);
    res.end('{"ok":false}');
    return;
  }
  if (req.method === 'GET' && req.url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, workspace: tempWs, vscodeVersion: '1.108.2' }));
    return;
  }
  if (req.method === 'GET' && req.url === '/terminal/state') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        terminals: [{ name: termDoc.activeTerminal, active: true, cwd: termDoc.cwd, hasShellIntegration: true }],
        activeTerminal: termDoc.activeTerminal,
        cwd: termDoc.cwd,
        hasShellIntegration: true,
        baseOffset: termDoc.baseOffset,
        totalOffset: termDoc.baseOffset + termDoc.text.length,
        clearSeq: termDoc.clearSeq,
        text: termDoc.text
      })
    );
    return;
  }
  if (req.method === 'GET' && req.url === '/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        models: [
          { identifier: 'freellmapi/claude-opus-4-5', id: 'claude-opus-4-5', vendor: 'freellmapi', name: 'Opus' },
          { identifier: 'freellmapi/gemini-3.5-flash', id: 'gemini-3.5-flash', vendor: 'freellmapi', name: 'Gemini' }
        ]
      })
    );
    return;
  }
  let raw = '';
  req.on('data', (c) => {
    raw += String(c);
  });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    bridgeCalls.push({ method: req.method, url: req.url, body });
    if (req.method === 'POST' && req.url === '/model') {
      chatDoc.inputState.selectedModel.identifier = body.identifier;
      void writeFile(sessionFile, JSON.stringify(chatDoc), 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'POST' && req.url === '/chat/send') {
      // Simulate VS Code writing the request BEFORE the HTTP /chat/send response returns!
      chatDoc.requests.push({
        requestId: 'req-mob-1',
        message: { text: body.prompt },
        modelId: body.modelSelector,
        timestamp: Date.now(),
        response: [],
        modelState: { value: 0 }
      });
      void writeFile(sessionFile, JSON.stringify(chatDoc), 'utf8');
      setTimeout(() => {
        const item = chatDoc.requests.find((r) => r.requestId === 'req-mob-1');
        if (item) {
          item.response = [{ value: `RESP_VSC:${body.modelSelector}` }];
          item.modelState = { value: 1, completedAt: Date.now() };
          void writeFile(sessionFile, JSON.stringify(chatDoc), 'utf8');
        }
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, reusedChat: true }));
      }, 90);
      return;
    }
    if (req.method === 'POST' && req.url === '/terminal/send') {
      termDoc.text += `[Móvil] > ${body.command}\nVSC_TERM_SYNC_OK\n`;
      termDoc.cwd = path.join(tempWs, 'sub');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, terminal: termDoc.activeTerminal }));
      return;
    }
    if (req.method === 'POST' && req.url === '/terminal/clear') {
      termDoc.text = '';
      termDoc.baseOffset = 0;
      termDoc.clearSeq += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, clearSeq: termDoc.clearSeq }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
});
await new Promise((resolve) => mockBridge.listen(0, '127.0.0.1', resolve));
const bPort = mockBridge.address().port;
const normWs = path.resolve(tempWs).replace(/[\\/]+$/, '').toLowerCase();
const bHash = createHash('sha1').update(normWs).digest('hex').slice(0, 16);
await writeFile(
  path.join(tempBridgeDir, `bridge-${bHash}.json`),
  JSON.stringify({ port: bPort, token: 'bridge-test-token', workspace: tempWs }),
  'utf8'
);

const syncHost = await startLocalHost({
  port: 0,
  workspaceDir: tempWs,
  authFile: path.join(tempSyncAuth, 'host-auth.json'),
  enableVsc: true,
  vscBridgeDir: tempBridgeDir,
  vscStorageRoot: tempStorageRoot,
  vscSyncPollMs: 40,
  vscTerminalPollMs: 40,
  autoDetectFreeLlm: false,
  enableTerminals: true
});
let syncClient = null;
try {
  const sTrans = await WebSocketTransport.connect(`${syncHost.wsUrl}?tkn=${syncHost.token}`);
  syncClient = new AhpClient(sTrans, { requestTimeoutMs: 5000 });
  syncClient.connect();
  const init = await syncClient.initialize({
    clientId: 'e2e-vsc-sync',
    protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
    initialSubscriptions: ['ahp-root://']
  });
  assert.equal(
    init.snapshots?.[0]?.state?.agents?.[0]?.provider,
    'vscode-chat',
    'vscode-chat (sincronizado) debe ser el proveedor predeterminado cuando enableVsc=true'
  );
  const vscAgent = init.snapshots?.[0]?.state?.agents?.find((a) => a.provider === 'vscode-chat');
  assert.ok(vscAgent && vscAgent.models.some((m) => m.id === 'freellmapi/gemini-3.5-flash'));
  assert.ok(vscAgent.description.includes('VS Code 1.108.2'));

  await syncClient.request('createSession', { channel: 'ahp-session:/sync-1', provider: 'vscode-chat' });
  const sSub = await syncClient.subscribe('ahp-session:/sync-1');
  const cUri = sSub.result.snapshot.state.defaultChat;
  const cSub = await syncClient.subscribe(cUri);
  let cState = cSub.result.snapshot.state;

  // Live model switch phone -> VS Code without sending a message
  syncClient.dispatch(cUri, {
    type: 'chat/configChanged',
    config: { model: 'freellmapi/gemini-3.5-flash' }
  });
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(
    bridgeCalls.some((c) => c.url === '/model' && c.body.identifier === 'freellmapi/gemini-3.5-flash'),
    `Se esperaba POST /model al puente VS Code: ${JSON.stringify(bridgeCalls)}`
  );

  // Send message from phone -> same chat in VS Code -> synced response with _meta
  syncClient.dispatch(cUri, {
    type: 'chat/turnStarted',
    turnId: 'turn-sync-1',
    startedAt: new Date().toISOString(),
    message: { text: 'hola vsc sync', origin: { kind: 'user' }, model: { id: 'freellmapi/gemini-3.5-flash' } }
  });

  let sawMobileSync = false;
  let sawPcSync = false;
  const syncDeadline = setTimeout(() => void syncClient.unsubscribe(cUri).catch(() => undefined), 5000);
  try {
    for await (const evt of cSub.subscription) {
      if (evt.type !== 'action') continue;
      cState = chatReducer(cState, evt.params.action);
      if (evt.params.action.type === 'chat/turnComplete') {
        const last = cState.turns.at(-1);
        const mdPart = last?.responseParts?.find((p) => p.kind === 'markdown');
        if (mdPart?.content?.includes('RESP_VSC:freellmapi/gemini-3.5-flash')) {
          assert.equal(mdPart?._meta?.syncedVsCode, true);
          assert.equal(mdPart?._meta?.origin, 'mobile');
          sawMobileSync = true;
          // Now simulate an in-progress PC turn (modelState=0) that completes on a later poll!
          chatDoc.requests.push({
            requestId: 'req-pc-2',
            message: { text: 'desde pc' },
            modelId: 'freellmapi/gemini-3.5-flash',
            timestamp: Date.now(),
            response: [{ value: 'ECO_' }],
            modelState: { value: 0 }
          });
          await writeFile(sessionFile, JSON.stringify(chatDoc), 'utf8');
          setTimeout(() => {
            const pcReq = chatDoc.requests.find((r) => r.requestId === 'req-pc-2');
            if (pcReq) {
              pcReq.response = [{ value: 'ECO_PC_OK' }];
              pcReq.modelState = { value: 1, completedAt: Date.now() };
              void writeFile(sessionFile, JSON.stringify(chatDoc), 'utf8');
            }
          }, 90);
        } else if (mdPart?.content?.includes('ECO_PC_OK')) {
          assert.equal(mdPart?._meta?.syncedVsCode, true);
          assert.equal(mdPart?._meta?.origin, 'pc');
          sawPcSync = true;
          break;
        }
      }
    }
  } finally {
    clearTimeout(syncDeadline);
  }
  assert.equal(sawMobileSync, true, 'Falta respuesta sincronizada del turno móvil');
  assert.equal(sawPcSync, true, 'Falta turno originado en PC (VS Code)');

  // 8b. Verify linked VS Code terminal (ahp-terminal:/vscode) proxies commands, mirrors output & cwd
  await syncClient.request('createTerminal', {
    channel: 'ahp-terminal:/vscode',
    claim: { kind: 'client', clientId: 'e2e-vsc-sync' },
    name: 'VS Code'
  });
  const vtSub = await syncClient.subscribe('ahp-terminal:/vscode');
  let vtOut = (vtSub.result.snapshot.state.content ?? [])
    .map((p) => (p.type === 'command' ? p.output : p.value))
    .join('');
  let sawCwdMove = false;
  const vtTimer = setTimeout(() => void syncClient.unsubscribe('ahp-terminal:/vscode').catch(() => undefined), 5000);
  try {
    syncClient.dispatch('ahp-terminal:/vscode', {
      type: 'terminal/input',
      data: 'echo VSC_LINKED\r\n'
    });
    for await (const evt of vtSub.subscription) {
      if (evt.type !== 'action') continue;
      if (evt.params.action.type === 'terminal/data') vtOut += evt.params.action.data;
      if (evt.params.action.type === 'terminal/cwdChanged') {
        sawCwdMove = String(evt.params.action.cwd).toLowerCase().includes('/sub');
      }
      if (vtOut.includes('VSC_TERM_SYNC_OK') && sawCwdMove) break;
    }
  } finally {
    clearTimeout(vtTimer);
    await vtSub.subscription.close().catch(() => undefined);
  }
  assert.ok(vtOut.includes('VSC_TERM_SYNC_OK'), `Falta eco de terminal enlazada VS Code: ${vtOut}`);
  assert.equal(sawCwdMove, true, 'Falta actualización cwdChanged de terminal VS Code');
  await syncClient.request('disposeTerminal', { channel: 'ahp-terminal:/vscode' });

  await cSub.subscription.close();
  await sSub.subscription.close();

  console.log(
    'E2E OK: fixedAuth+rotate=OK, 401/403, resources+blockEnv=OK, streaming/cancel=OK, agente-vsc=OK, models+multiTurn=OK, terminal(cwd)=OK, vscSync(chat+model+terminal)=OK, chat/error=OK'
  );
} finally {
  if (syncClient) await syncClient.shutdown().catch(() => undefined);
  await syncHost.close();
  await new Promise((resolve) => mockBridge.close(resolve));
  await rm(tempWs, { recursive: true, force: true });
  await rm(tempBridgeDir, { recursive: true, force: true });
  await rm(tempStorageRoot, { recursive: true, force: true });
  await rm(tempSyncAuth, { recursive: true, force: true });
}
