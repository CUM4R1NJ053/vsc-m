import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import {
  createRateLimiter,
  loadOrCreateHostAuth,
  secureCompare,
  startLocalHost
} from './server.mjs';

function wsHandshakeStatus(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers });
    let settled = false;
    socket.on('unexpected-response', (_req, res) => {
      settled = true;
      socket.terminate();
      resolve(res.statusCode ?? 0);
    });
    socket.on('open', () => {
      if (!settled) {
        settled = true;
        socket.terminate();
        resolve(101);
      }
    });
    socket.on('error', (err) => {
      if (!settled) reject(err);
    });
  });
}

describe('host security primitives', () => {
  it('secureCompare checks equality strictly across lengths and types', () => {
    expect(secureCompare('12345678', '12345678')).toBe(true);
    expect(secureCompare('12345678', '12345679')).toBe(false);
    expect(secureCompare('1234', '12345678')).toBe(false);
    expect(secureCompare('', '12345678')).toBe(false);
    expect(secureCompare(null, '12345678')).toBe(false);
    expect(secureCompare('12345678', undefined)).toBe(false);
  });

  it('createRateLimiter bans with exponential backoff, resets on clear, and prunes stale entries', () => {
    let clock = 1_000;
    const limiter = createRateLimiter({
      maxAttempts: 3,
      baseBanMs: 1_000,
      maxBanMs: 4_000,
      maxEntries: 2,
      now: () => clock
    });

    expect(limiter.recordFailure('10.0.0.1').banned).toBe(false);
    expect(limiter.recordFailure('10.0.0.1').banned).toBe(false);
    const ban1 = limiter.recordFailure('10.0.0.1');
    expect(ban1.banned).toBe(true);
    expect(ban1.retryAfterMs).toBe(1_000);

    clock += 999;
    expect(limiter.isBanned('10.0.0.1').banned).toBe(true);
    clock += 1;
    expect(limiter.isBanned('10.0.0.1').banned).toBe(false);

    // Next failure escalates backoff (2s)
    const ban2 = limiter.recordFailure('10.0.0.1');
    expect(ban2.banned).toBe(true);
    expect(ban2.retryAfterMs).toBe(2_000);

    // Clear resets attempts cleanly
    limiter.clear('10.0.0.1');
    expect(limiter.isBanned('10.0.0.1').banned).toBe(false);
    expect(limiter.recordFailure('10.0.0.1').banned).toBe(false);

    // Bounded size prevents unbounded memory growth
    limiter.recordFailure('10.0.0.2');
    limiter.recordFailure('10.0.0.3');
    expect(limiter.size()).toBeLessThanOrEqual(2);

    // Prune drops idle entries
    clock += 10_000;
    limiter.prune();
    expect(limiter.size()).toBe(0);
  });

  it('loadOrCreateHostAuth enforces minimum length on custom AHP_HOST_TOKEN', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vscm-sec-auth-'));
    const authFile = path.join(dir, 'host-auth.json');
    try {
      await expect(loadOrCreateHostAuth({ authFile, envToken: 'short' })).rejects.toThrow(/16/);
      const ok = await loadOrCreateHostAuth({ authFile, envToken: 'a'.repeat(32) });
      expect(ok.source).toBe('env');
      expect(ok.token).toBe('a'.repeat(32));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('host live security gate', () => {
  it('enforces Origin check on HTTP and WS, bans brute-force attempts with 429, and accepts valid token after expiry', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vscm-sec-live-'));
    const events = [];
    let clock = 10_000;
    const rateLimiter = createRateLimiter({
      maxAttempts: 5,
      baseBanMs: 2_000,
      maxBanMs: 8_000,
      now: () => clock
    });

    const running = await startLocalHost({
      port: 0,
      host: '127.0.0.1',
      authFile: path.join(dir, 'auth.json'),
      workspaceDir: dir,
      enableVsc: false,
      enableTerminals: false,
      autoDetectFreeLlm: false,
      rateLimiter,
      onSecurityEvent: (event, ip, _token, detail) => events.push({ event, ip, detail })
    });

    try {
      // Evil origin rejected on plain HTTP and WS upgrade before token check
      const httpOrigin = await fetch(`http://127.0.0.1:${running.port}/?tkn=${running.token}`, {
        headers: { Origin: 'https://evil.example' }
      });
      expect(httpOrigin.status).toBe(403);
      expect(
        await wsHandshakeStatus(`${running.wsUrl}?tkn=${running.token}`, {
          Origin: 'https://evil.example'
        })
      ).toBe(403);

      // 5 bad tokens trigger ban (401 -> 429 on 6th attempt even with valid token)
      for (let i = 0; i < 5; i += 1) {
        const res = await fetch(`http://127.0.0.1:${running.port}/?tkn=00000000`);
        expect(res.status).toBe(401);
      }

      const bannedHttp = await fetch(`http://127.0.0.1:${running.port}/?tkn=${running.token}`);
      expect(bannedHttp.status).toBe(429);
      expect(Number(bannedHttp.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
      expect(await wsHandshakeStatus(`${running.wsUrl}?tkn=${running.token}`)).toBe(429);

      // Wait past ban window and verify valid token works again and clears attempts
      clock += 2_001;
      const okHttp = await fetch(`http://127.0.0.1:${running.port}/?tkn=${running.token}`);
      expect(okHttp.status).toBe(426);
      expect(
        await wsHandshakeStatus(`${running.wsUrl}?tkn=${running.token}`, {
          Origin: 'capacitor://localhost'
        })
      ).toBe(101);
      expect(
        await wsHandshakeStatus(`${running.wsUrl}?tkn=${running.token}`, {
          Origin: 'https://localhost'
        })
      ).toBe(101);

      expect(events.some((e) => e.event === 'AUTH_FAIL_BANNED')).toBe(true);
      expect(events.some((e) => e.event === 'AUTH_BANNED')).toBe(true);
      expect(events.some((e) => e.event === 'FOREIGN_ORIGIN')).toBe(true);
    } finally {
      await running.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
