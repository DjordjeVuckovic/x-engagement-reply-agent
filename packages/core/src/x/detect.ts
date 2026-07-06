import type { WatchAuthor, XPost } from "@chatot/shared";
import { compareStatusIdsDesc } from "./snowflake.js";

// Polling detection ported faithfully from the investors-mcp reference
// (handleMonitor in route.ts). Pure functions over fetched posts + saved
// cursor, so every branch (bootstrap, drift, cap+defer) is deterministically
// testable.

export interface BatchSelection {
  batch: WatchAuthor[];
  /** Index in `active` the batch started at (for cursor advancement). */
  startIndex: number;
}

/**
 * Select the next author batch by cursor rotation:
 * `active[(cursor + i) % n]` for i in [0, min(batchSize, n)). Mirrors the
 * reference batch construction.
 */
export function selectBatch(
  active: readonly WatchAuthor[],
  cursor: number,
  batchSize: number
): BatchSelection {
  const n = active.length;
  if (n === 0) return { batch: [], startIndex: 0 };
  const startIndex = ((Math.trunc(cursor) % n) + n) % n;
  const count = Math.min(Math.max(1, Math.trunc(batchSize)), n);
  const batch: WatchAuthor[] = [];
  for (let i = 0; i < count; i += 1) {
    const author = active[(startIndex + i) % n];
    if (author) batch.push(author);
  }
  return { batch, startIndex };
}

/** Advance the rotation cursor past the authors actually processed. */
export function advanceCursor(startIndex: number, processedCount: number, total: number): number {
  if (total <= 0) return 0;
  return (startIndex + processedCount) % total;
}

export interface DetectOptions {
  /** Cap of new posts processed per author per run; the rest defer. */
  maxNewPerRun: number;
  /** Recent-window bound in ms; 0/undefined disables windowing. */
  backfillWindowMs?: number;
  /** Current time in ms; required when backfillWindowMs > 0 (injected clock). */
  nowMs?: number;
  /** Replay mode: ignore the saved cursor and consider all fetched posts. */
  backfill?: boolean;
}

export interface DetectionResult {
  /** True when this was a first-sighting bootstrap (cursor set, nothing processed). */
  bootstrapped: boolean;
  /**
   * New posts to process this run, capped at maxNewPerRun: OLDEST first for the
   * live incremental path (so the cursor advances safely), NEWEST first for
   * backfill/replay previews.
   */
  newPosts: XPost[];
  /** New posts beyond the cap, deferred to a later run. */
  deferred: number;
  /** Total new posts detected (before the cap). */
  allNewCount: number;
  /** The cursor to persist for this handle after the run. */
  nextCursor: string;
  /** The newest fetched status id, or null when nothing was fetched. */
  latestStatus: string | null;
}

function timestampMs(post: XPost): number {
  return post.createdAt ? Date.parse(post.createdAt) : Number.NaN;
}

/** The newest (max snowflake) status id among posts, or "" when none. */
function newestOf(posts: readonly XPost[]): string {
  let best = "";
  for (const post of posts) {
    if (best === "" || compareStatusIdsDesc(post.statusId, best) < 0) best = post.statusId;
  }
  return best;
}

/**
 * Detect new posts for one handle given the fetched posts (NEWEST first) and the
 * saved cursor. On the live incremental path it processes the OLDEST new posts up
 * to the cap and advances the cursor to the newest PROCESSED post, so deferred
 * (newer) posts survive to the next run — nothing is lost. Backfill/replay
 * (dry-run, single-author) previews the NEWEST posts instead. The recent-window
 * bound applies only when the cursor has drifted out of the fetched window, so a
 * very stale cursor can't replay a huge backlog.
 */
export function detectNewPosts(
  fetchedNewestFirst: readonly XPost[],
  lastSeen: string,
  opts: DetectOptions
): DetectionResult {
  const first = fetchedNewestFirst[0];
  if (!first) {
    return {
      bootstrapped: false,
      newPosts: [],
      deferred: 0,
      allNewCount: 0,
      nextCursor: lastSeen,
      latestStatus: null,
    };
  }
  const latestStatus = first.statusId;
  const backfill = opts.backfill ?? false;

  // First sighting of this handle: record the newest post, process nothing.
  if (!lastSeen && !backfill) {
    return {
      bootstrapped: true,
      newPosts: [],
      deferred: 0,
      allNewCount: 0,
      nextCursor: latestStatus,
      latestStatus,
    };
  }

  const windowMs = opts.backfillWindowMs ?? 0;
  const nowMs = opts.nowMs ?? 0;
  const cutoff = windowMs > 0 && nowMs > 0 ? nowMs - windowMs : null;
  // Lenient: keep posts whose timestamp is unknown (scraped data may lack one).
  const withinWindow = (post: XPost): boolean => {
    if (cutoff === null) return true;
    const ts = timestampMs(post);
    return !Number.isFinite(ts) || ts >= cutoff;
  };

  let candidateNewestFirst: XPost[];
  let drifted = false;
  if (!lastSeen || backfill) {
    // Backfill (or no cursor) replays every fetched post, ignoring the cursor.
    candidateNewestFirst = [...fetchedNewestFirst];
  } else {
    const idx = fetchedNewestFirst.findIndex((post) => post.statusId === lastSeen);
    if (idx === -1) {
      // Cursor drifted out of the fetched window — bound the catch-up to the
      // recent window so a very stale cursor doesn't replay a huge backlog.
      candidateNewestFirst = [...fetchedNewestFirst];
      drifted = true;
    } else {
      // Normal incremental path: everything strictly newer than the cursor. No
      // window filter here — a post newer than the cursor is new regardless of
      // age, so nothing is silently dropped.
      candidateNewestFirst = fetchedNewestFirst.slice(0, idx);
    }
  }
  const newestFirst =
    drifted && cutoff !== null ? candidateNewestFirst.filter(withinWindow) : candidateNewestFirst;

  const allNewCount = newestFirst.length;
  const cap = Math.max(0, opts.maxNewPerRun);
  // Live incremental processes the OLDEST new posts first and advances the cursor
  // to the newest processed, so deferred (newer) posts are caught next run —
  // nothing is lost. Backfill/replay (no cursor persistence) instead previews the
  // NEWEST posts, which are the most relevant to surface.
  const newPosts = backfill ? newestFirst.slice(0, cap) : [...newestFirst].reverse().slice(0, cap);
  const deferred = Math.max(0, allNewCount - newPosts.length);
  const newestProcessed = newestOf(newPosts);

  return {
    bootstrapped: false,
    newPosts,
    deferred,
    allNewCount,
    nextCursor: newestProcessed || latestStatus,
    latestStatus,
  };
}
