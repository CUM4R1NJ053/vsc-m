import { describe, expect, it } from 'vitest';
import {
  detectLowEndDevice,
  getPerfProfile,
  parsePerfMode,
  resolveEffectivePerf
} from './perf.js';

describe('adaptive performance mode', () => {
  it('parses stored modes safely and defaults to auto', () => {
    expect(parsePerfMode('lite')).toBe('lite');
    expect(parsePerfMode('full')).toBe('full');
    expect(parsePerfMode('auto')).toBe('auto');
    expect(parsePerfMode('invalid')).toBe('auto');
    expect(parsePerfMode(null)).toBe('auto');
  });

  it('detects budget vs capable devices accurately', () => {
    expect(detectLowEndDevice({ deviceMemory: 3, hardwareConcurrency: 8 })).toBe(true);
    expect(detectLowEndDevice({ deviceMemory: 8, hardwareConcurrency: 4 })).toBe(true);
    expect(detectLowEndDevice({ deviceMemory: 8, hardwareConcurrency: 8, saveData: true })).toBe(true);
    expect(
      detectLowEndDevice({ deviceMemory: 8, hardwareConcurrency: 8, prefersReducedMotion: true })
    ).toBe(true);
    expect(detectLowEndDevice({ deviceMemory: 8, hardwareConcurrency: 8 })).toBe(false);
  });

  it('honors manual overrides over auto detection', () => {
    expect(resolveEffectivePerf('full', { deviceMemory: 2, hardwareConcurrency: 4 })).toBe('full');
    expect(resolveEffectivePerf('lite', { deviceMemory: 12, hardwareConcurrency: 8 })).toBe('lite');
    expect(resolveEffectivePerf('auto', { deviceMemory: 2, hardwareConcurrency: 4 })).toBe('lite');
    expect(resolveEffectivePerf('auto', { deviceMemory: 8, hardwareConcurrency: 8 })).toBe('full');
  });

  it('returns distinct polling, window, and step expansion profiles', () => {
    const lite = getPerfProfile('lite');
    const full = getPerfProfile('full');
    expect(lite.overviewPollMs).toBeGreaterThan(full.overviewPollMs);
    expect(lite.initialVisibleTurns).toBeLessThan(full.initialVisibleTurns);
    expect(lite.expandLiveSteps).toBe(false);
    expect(full.expandLiveSteps).toBe(true);
  });
});
