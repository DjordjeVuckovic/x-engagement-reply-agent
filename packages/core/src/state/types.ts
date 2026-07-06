import type { RunSummary } from "@chatot/shared";

/**
 * Externally-persisted polling state (mirrors the reference automation state,
 * minus DB specifics). Held in DynamoDB when deployed, in memory in tests.
 */
export interface PollState {
  /** Batch-rotation cursor over the active watchlist. */
  cursor: number;
  /** Per-handle last-seen status id (the polling cursor). */
  lastSeenStatusIdByHandle: Record<string, string>;
  /** Source URIs already turned into Asana tasks (global dedupe, trimmed). */
  taskedSourceUris: string[];
  /** Status ids already tasked (global dedupe, trimmed). */
  taskedStatusIds: string[];
  /** ISO timestamp of the last run start (poll-interval gate). */
  lastRunStartedAt?: string;
  /** ISO timestamp of the last state write. */
  updatedAt?: string;
}

export function emptyPollState(): PollState {
  return {
    cursor: 0,
    lastSeenStatusIdByHandle: {},
    taskedSourceUris: [],
    taskedStatusIds: [],
  };
}

/**
 * Persistence boundary for polling state and run history. A single distributed
 * lock guards against overlapping scheduled runs.
 */
export interface StateStore {
  loadState(): Promise<PollState>;
  saveState(state: PollState): Promise<void>;
  /** Persist a completed run summary (for the dashboard's run history). */
  saveRun(summary: RunSummary): Promise<void>;
  /** List run summaries newest-first, up to `limit`. */
  listRuns(limit?: number): Promise<RunSummary[]>;
  getRun(runKey: string): Promise<RunSummary | null>;
  /** Acquire the run lock for `owner`; returns false if held by another owner. */
  acquireLock(owner: string, ttlMs: number, nowMs: number): Promise<boolean>;
  releaseLock(owner: string): Promise<void>;
}
