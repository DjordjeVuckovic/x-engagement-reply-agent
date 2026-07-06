import type { RunSummary } from "@chatot/shared";
import { emptyPollState, type PollState, type StateStore } from "./types.js";

/** Deep-clone plain JSON data so callers cannot mutate stored state. */
function clone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * In-memory StateStore for tests and single-process/local runs. Each accessor
 * clones so a test cannot accidentally mutate persisted state through a
 * returned reference. Run history is capped to the most recent `maxRuns`.
 */
export class MemoryStateStore implements StateStore {
  private state: PollState = emptyPollState();
  private runs: RunSummary[] = [];
  private lock: { owner: string; expiresAt: number } | null = null;

  constructor(private readonly maxRuns = 100) {}

  loadState(): Promise<PollState> {
    return Promise.resolve(clone(this.state));
  }

  saveState(state: PollState): Promise<void> {
    this.state = clone(state);
    return Promise.resolve();
  }

  saveRun(summary: RunSummary): Promise<void> {
    this.runs.unshift(clone(summary));
    if (this.runs.length > this.maxRuns) this.runs.length = this.maxRuns;
    return Promise.resolve();
  }

  listRuns(limit?: number): Promise<RunSummary[]> {
    const slice = limit === undefined ? this.runs : this.runs.slice(0, limit);
    return Promise.resolve(slice.map(clone));
  }

  getRun(runKey: string): Promise<RunSummary | null> {
    const found = this.runs.find((r) => r.runKey === runKey);
    return Promise.resolve(found ? clone(found) : null);
  }

  acquireLock(owner: string, ttlMs: number, nowMs: number): Promise<boolean> {
    if (this.lock && this.lock.owner !== owner && this.lock.expiresAt > nowMs) {
      return Promise.resolve(false);
    }
    this.lock = { owner, expiresAt: nowMs + ttlMs };
    return Promise.resolve(true);
  }

  releaseLock(owner: string): Promise<void> {
    if (this.lock?.owner === owner) this.lock = null;
    return Promise.resolve();
  }
}
