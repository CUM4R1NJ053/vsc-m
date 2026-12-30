export type PerfMode = 'auto' | 'lite' | 'full';
export type EffectivePerf = 'lite' | 'full';

export const PERF_MODE_KEY = 'vsc-mobile-ahp.perf-mode.v1';

export interface DeviceHints {
  deviceMemory?: number;
  hardwareConcurrency?: number;
  saveData?: boolean;
  prefersReducedMotion?: boolean;
}

export function detectLowEndDevice(hints?: DeviceHints): boolean {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          deviceMemory?: number;
          connection?: { saveData?: boolean };
        })
      : undefined;

  const mem = hints?.deviceMemory ?? nav?.deviceMemory;
  const cores = hints?.hardwareConcurrency ?? nav?.hardwareConcurrency;
  const saveData = hints?.saveData ?? Boolean(nav?.connection?.saveData);
  const reducedMotion =
    hints?.prefersReducedMotion ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false);

  if (saveData || reducedMotion) return true;
  if (typeof mem === 'number' && mem > 0 && mem <= 4) return true;
  if (typeof cores === 'number' && cores > 0 && cores <= 4) return true;
  return false;
}

export function parsePerfMode(raw?: string | null): PerfMode {
  return raw === 'lite' || raw === 'full' ? raw : 'auto';
}

export function resolveEffectivePerf(mode: PerfMode, hints?: DeviceHints): EffectivePerf {
  if (mode === 'lite' || mode === 'full') return mode;
  return detectLowEndDevice(hints) ? 'lite' : 'full';
}

export function getPerfProfile(effective: EffectivePerf) {
  return effective === 'lite'
    ? { overviewPollMs: 6_500, initialVisibleTurns: 10, expandLiveSteps: false }
    : { overviewPollMs: 2_500, initialVisibleTurns: 40, expandLiveSteps: true };
}
