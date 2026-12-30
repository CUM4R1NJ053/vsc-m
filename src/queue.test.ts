import { describe, expect, it } from 'vitest';
import { AhpClient, InMemoryTransport } from '@microsoft/agent-host-protocol/client';
import { chatReducer, SUPPORTED_PROTOCOL_VERSIONS, type ChatState } from '@microsoft/agent-host-protocol';
import {
  enqueuePrompt,
  loadQueue,
  makeId,
  markAllSendingUnknown,
  markPending,
  markUnknown,
  MAX_PROMPT_LENGTH,
  MAX_QUEUE_ITEMS,
  removeQueueItem,
  saveQueue,
  transitionToSending,
  type StorageLike
} from './queue.js';
import {
  buildHostHttpBase,
  buildWsUrl,
  extractSyncMeta,
  extractTerminalCwd,
  extractTerminalText,
  extractTurnText,
  formatVscVersionLabel,
  joinChildUri,
  parentDirectoryUri,
  sendTurn,
  splitWsUrlToken
} from './client.js';

function createMemoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    }
  };
}

describe('queue', () => {
  it('enqueues valid prompts (including offline null session) and rejects empty or oversized input', () => {
    const empty = enqueuePrompt([], 'ahp-session:/1', '   ');
    expect(empty.error).toBeTruthy();

    const huge = enqueuePrompt([], 'ahp-session:/1', 'a'.repeat(MAX_PROMPT_LENGTH + 1));
    expect(huge.error).toBeTruthy();

    const offline = enqueuePrompt([], null, 'pendiente sin sesión', () => 'id-off', 100);
    expect(offline.error).toBeUndefined();
    expect(offline.items[0].sessionUri).toBeNull();

    const ok = enqueuePrompt([], 'ahp-session:/1', '  revisar bug  ', () => 'id-1', 123);
    expect(ok.error).toBeUndefined();
    expect(ok.items).toHaveLength(1);
    expect(ok.items[0]).toMatchObject({
      id: 'id-1',
      clientRequestId: 'id-1',
      sessionUri: 'ahp-session:/1',
      text: 'revisar bug',
      status: 'PENDIENTE',
      createdAt: 123
    });
  });

  it('prevents double-send and converts in-flight sends to ESTADO_DESCONOCIDO on restart/disconnect', () => {
    const storage = createMemoryStorage();
    const { items, item } = enqueuePrompt([], 'ahp-session:/1', 'hola', undefined, 1);
    const first = transitionToSending(items, item!.id);
    expect(first.allowed).toBe(true);
    expect(first.items[0].status).toBe('ENVIANDO');

    const second = transitionToSending(first.items, item!.id);
    expect(second.allowed).toBe(false);

    const disconnected = markAllSendingUnknown(first.items, 'corte');
    expect(disconnected[0].status).toBe('ESTADO_DESCONOCIDO');

    saveQueue(first.items, storage);
    const recovered = loadQueue(storage);
    expect(recovered[0].status).toBe('ESTADO_DESCONOCIDO');
    expect(transitionToSending(recovered, item!.id).allowed).toBe(false);

    const retried = markPending(recovered, item!.id);
    expect(transitionToSending(retried, item!.id).allowed).toBe(true);

    const unknown = markUnknown(retried, item!.id, 'socket cerrado');
    expect(unknown[0].status).toBe('ESTADO_DESCONOCIDO');
    expect(unknown[0].error).toBe('socket cerrado');

    expect(removeQueueItem(unknown, item!.id)).toHaveLength(0);
  });

  it('enforces queue size limit and filters corrupted/malformed localStorage data', () => {
    let items = [] as ReturnType<typeof loadQueue>;
    for (let i = 0; i < MAX_QUEUE_ITEMS; i += 1) {
      items = enqueuePrompt(items, 'ahp-session:/1', `msg ${i}`, () => `id-${i}`, i).items;
    }
    const overflow = enqueuePrompt(items, 'ahp-session:/1', 'extra');
    expect(overflow.error).toBeTruthy();
    expect(overflow.items).toHaveLength(MAX_QUEUE_ITEMS);

    expect(loadQueue({ getItem: () => '{bad json', setItem: () => undefined })).toEqual([]);
    expect(loadQueue({ getItem: () => '{"not":"array"}', setItem: () => undefined })).toEqual([]);

    const mixed = JSON.stringify([
      { id: 'bad-ts', clientRequestId: 'c1', sessionUri: null, text: 'x', status: 'PENDIENTE', createdAt: 'nope' },
      { id: 'bad-err', clientRequestId: 'c2', sessionUri: null, text: 'x', status: 'PENDIENTE', createdAt: 1, error: 123 },
      { id: 'ok', clientRequestId: 'c3', sessionUri: null, text: 'hola', status: 'PENDIENTE', createdAt: 5 }
    ]);
    const loaded = loadQueue({ getItem: () => mixed, setItem: () => undefined });
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('ok');
  });

  it('makeId generates unique hex IDs even when crypto.randomUUID is missing', () => {
    const original = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      const a = makeId();
      const b = makeId();
      expect(a).toMatch(/^[0-9a-f]{32}$/);
      expect(a).not.toBe(b);
    } finally {
      if (original) Object.defineProperty(crypto, 'randomUUID', original);
    }
  });
});

describe('client helpers', () => {
  it('validates WS URL scheme, normalizes https/http, blocks remote cleartext ws://, and strips ?tkn=', () => {
    expect(() => buildWsUrl('ftp://127.0.0.1:8765', '')).toThrow();
    expect(() => buildWsUrl('http://example.com:8765', 'secret')).toThrow();
    expect(() => buildWsUrl('ws://example.com:8765', 'secret')).toThrow();
    expect(() => buildWsUrl('ws://172.32.0.1:8765', 'secret')).toThrow();

    expect(buildWsUrl('https://abc-8765.use.devtunnels.ms/', 'secret')).toBe(
      'wss://abc-8765.use.devtunnels.ms/?tkn=secret'
    );
    expect(buildWsUrl('http://127.0.0.1:8765', 'abc')).toBe('ws://127.0.0.1:8765/?tkn=abc');
    expect(buildWsUrl('wss://example.com/ahp///', 'secret')).toBe('wss://example.com/ahp?tkn=secret');
    expect(buildWsUrl('wss://example.com:8765', 'secret')).toBe('wss://example.com:8765/?tkn=secret');
    expect(buildWsUrl('ws://127.0.0.1:8765', 'abc')).toBe('ws://127.0.0.1:8765/?tkn=abc');
    expect(buildWsUrl('ws://172.16.125.139:8765', '12345678')).toBe('ws://172.16.125.139:8765/?tkn=12345678');
    expect(buildWsUrl('ws://192.168.0.10:8765', '12345678')).toBe('ws://192.168.0.10:8765/?tkn=12345678');
    expect(buildWsUrl('ws://mi-pc.local:8765', '12345678')).toBe('ws://mi-pc.local:8765/?tkn=12345678');

    const split = splitWsUrlToken('ws://127.0.0.1:8765/?tkn=secret123&foo=bar');
    expect(split.extractedToken).toBe('secret123');
    expect(split.baseUrl).toBe('ws://127.0.0.1:8765/?foo=bar');

    const splitSlash = splitWsUrlToken('wss://example.com/sub/?foo=1&tkn=abc/');
    expect(splitSlash.extractedToken).toBe('abc/');
    expect(splitSlash.baseUrl).toBe('wss://example.com/sub?foo=1');
  });

  it('extracts markdown and chat/error part text via chatReducer', () => {
    const initial = {
      resource: 'ahp-chat:/1',
      title: 'Test',
      status: 1,
      modifiedAt: new Date().toISOString(),
      turns: []
    } as ChatState;

    const started = chatReducer(initial, {
      type: 'chat/turnStarted',
      turnId: 't1',
      startedAt: new Date().toISOString(),
      message: { text: 'boom', origin: { kind: 'user' as never } }
    } as Parameters<typeof chatReducer>[1]);

    const errored = chatReducer(started, {
      type: 'chat/error',
      turnId: 't1',
      duration: 12,
      part: {
        kind: 'error',
        error: { errorType: 'localAgentError', message: 'HTTP 500' }
      }
    } as Parameters<typeof chatReducer>[1]);

    expect(errored.turns).toHaveLength(1);
    expect(extractTurnText(errored.turns[0].responseParts)).toBe('HTTP 500');
    expect(extractTurnText([])).toBe('—');
    expect(extractTurnText([{ kind: 'markdown', content: 'ok' }])).toBe('ok');
  });

  it('navigates workspace file URIs without escaping root', () => {
    const root = 'file:///C:/repo/';
    expect(joinChildUri(root, 'src', true)).toBe('file:///C:/repo/src/');
    expect(joinChildUri(root, 'a b.ts', false)).toBe('file:///C:/repo/a%20b.ts');
    expect(parentDirectoryUri(root, root)).toBeNull();
    expect(parentDirectoryUri('file:///C:/repo/src/', root)).toBe('file:///C:/repo/');
    expect(parentDirectoryUri('file:///C:/repo/src/deep/', root)).toBe('file:///C:/repo/src/');
  });

  it('sendTurn attaches message.model only when modelId is provided', () => {
    const calls: Array<{ channel: string; action: Record<string, unknown> }> = [];
    const fakeClient = {
      dispatch: (channel: string, action: Record<string, unknown>) => {
        calls.push({ channel, action });
      }
    } as unknown as AhpClient;

    sendTurn(fakeClient, 'ahp-chat:/1', 't-1', 'hola', 'claude-sonnet-4-5');
    sendTurn(fakeClient, 'ahp-chat:/1', 't-2', 'sin modelo');

    expect((calls[0].action.message as { model?: { id: string } }).model).toEqual({
      id: 'claude-sonnet-4-5'
    });
    expect((calls[1].action.message as { model?: { id: string } }).model).toBeUndefined();
  });

  it('extractTerminalText strips ANSI escapes, merges parts, and truncates long tails', () => {
    const res = extractTerminalText([
      { type: 'unclassified', value: '\x1b[32mok\x1b[0m\n' },
      {
        type: 'command',
        commandId: 'c1',
        commandLine: 'dir',
        output: 'file.txt\n',
        timestamp: 1,
        isComplete: true
      }
    ]);
    expect(res.truncated).toBe(false);
    expect(res.text).toBe('ok\nfile.txt\n');

    const huge = extractTerminalText([{ type: 'unclassified', value: 'x'.repeat(70_000) }]);
    expect(huge.truncated).toBe(true);
    expect(huge.text.length).toBe(60_000);
  });

  it('extractTerminalCwd tracks the latest PowerShell prompt and extractSyncMeta reads VS Code badges', () => {
    expect(
      extractTerminalCwd(
        'PS C:\\repo\\vsc-m> cd src\nPS C:\\repo\\vsc-m\\src> '
      )
    ).toBe('C:\\repo\\vsc-m\\src');
    expect(extractTerminalCwd('', 'file:///C:/repo/vsc-m/')).toBe(
      'C:\\repo\\vsc-m'
    );

    expect(
      extractSyncMeta([{ _meta: { syncedVsCode: true, origin: 'pc', modelId: 'freellmapi/auto' } }])
    ).toEqual({ syncedVsCode: true, origin: 'pc', modelId: 'freellmapi/auto' });
    expect(extractSyncMeta([{ _meta: { syncedVsCode: false, origin: 'direct' } }])).toEqual({
      syncedVsCode: false,
      origin: 'direct'
    });
    expect(extractSyncMeta([{}])).toEqual({ syncedVsCode: false });
  });

  it('formatVscVersionLabel formats unified app and VS Code version badge cleanly', () => {
    expect(formatVscVersionLabel('1.108.2', '0.4.0')).toBe('VSC v0.4.0 (1.108.2)');
    expect(formatVscVersionLabel('', '0.4.0')).toBe('VSC v0.4.0');
    expect(formatVscVersionLabel(undefined, '0.4.0')).toBe('VSC v0.4.0');
    expect(formatVscVersionLabel('1.108.2')).toMatch(/^VSC v\d+\.\d+\.\d+ \(1\.108\.2\)$/);
  });

  it('buildHostHttpBase converts ws/wss URLs to http/https without leaking ?tkn=', () => {
    expect(buildHostHttpBase('ws://127.0.0.1:8765/?tkn=secret')).toBe('http://127.0.0.1:8765');
    expect(buildHostHttpBase('wss://abc-8765.use.devtunnels.ms/?tkn=xyz')).toBe(
      'https://abc-8765.use.devtunnels.ms'
    );
  });
});

describe('AhpClient with InMemoryTransport', () => {
  it('completes initialize handshake and listSessions over AHP', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.pair();
    const client = new AhpClient(clientTransport, { requestTimeoutMs: 2000 });

    const readRequestId = async (): Promise<number> => {
      const frame = await serverTransport.recv();
      if (!frame) throw new Error('Transport closed before request');
      const msg =
        frame.kind === 'text'
          ? (JSON.parse(frame.text) as { id?: number })
          : frame.kind === 'parsed'
            ? (frame.message as { id?: number })
            : null;
      if (!msg || typeof msg.id !== 'number') {
        throw new Error('Missing numeric request id');
      }
      return msg.id;
    };

    const serverTask = (async () => {
      const initId = await readRequestId();
      serverTransport.send({
        jsonrpc: '2.0',
        id: initId,
        result: {
          protocolVersion: SUPPORTED_PROTOCOL_VERSIONS[0],
          serverSeq: 0,
          snapshots: [
            {
              resource: 'ahp-root://',
              state: { agents: [] },
              fromSeq: 0
            }
          ]
        }
      });

      const listId = await readRequestId();
      serverTransport.send({
        jsonrpc: '2.0',
        id: listId,
        result: { items: [] }
      });
    })();

    client.connect();
    const init = await client.initialize({
      clientId: 'vitest-client',
      protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
      initialSubscriptions: ['ahp-root://']
    });
    expect(init.protocolVersion).toBe(SUPPORTED_PROTOCOL_VERSIONS[0]);

    const sessions = await client.request('listSessions', { channel: 'ahp-root://' });
    expect(sessions.items).toEqual([]);

    await serverTask;
    await client.shutdown();
  });
});
