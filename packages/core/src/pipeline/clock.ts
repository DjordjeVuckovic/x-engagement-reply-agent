/** Injected clock so runs are deterministic in tests (no wall-clock reads). */
export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** A fixed clock for tests. */
export function fixedClock(ms: number): Clock {
  return { now: () => ms };
}

/** A clock that advances by `stepMs` on each read (for budget/truncation tests). */
export function steppingClock(startMs: number, stepMs: number): Clock {
  let current = startMs;
  return {
    now: () => {
      const value = current;
      current += stepMs;
      return value;
    },
  };
}

export function isoOf(ms: number): string {
  return new Date(ms).toISOString();
}

export function dateOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
