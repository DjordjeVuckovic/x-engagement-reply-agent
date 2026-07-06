import { describe, expect, it } from "vitest";
import type { WatchAuthor, XPost } from "@chatot/shared";
import { advanceCursor, detectNewPosts, selectBatch } from "./detect.js";

const mkAuthor = (handle: string): WatchAuthor => ({
  author: handle,
  handle,
  company: "",
  aliases: { handles: [], authors: [] },
  active: true,
  excludeFromTasking: false,
});

const mkPost = (statusId: string, createdAt?: string): XPost => ({
  sourceUri: `https://x.com/author/status/${statusId}`,
  statusId,
  header: `post ${statusId}`,
  text: `text ${statusId}`,
  contentType: "post",
  authorHandle: "author",
  references: [],
  createdAt,
});

const ids = (posts: XPost[]) => posts.map((p) => p.statusId);

describe("selectBatch", () => {
  const authors = [mkAuthor("a0"), mkAuthor("a1"), mkAuthor("a2")];

  it("selects a contiguous window from the cursor", () => {
    const { batch, startIndex } = selectBatch(authors, 0, 2);
    expect(batch.map((a) => a.handle)).toEqual(["a0", "a1"]);
    expect(startIndex).toBe(0);
  });

  it("wraps around the end of the watchlist", () => {
    const { batch, startIndex } = selectBatch(authors, 2, 2);
    expect(batch.map((a) => a.handle)).toEqual(["a2", "a0"]);
    expect(startIndex).toBe(2);
  });

  it("caps the batch at the watchlist size", () => {
    expect(selectBatch(authors, 0, 10).batch).toHaveLength(3);
  });

  it("normalizes an out-of-range or negative cursor", () => {
    expect(selectBatch(authors, -1, 1).startIndex).toBe(2);
    expect(selectBatch(authors, 7, 1).startIndex).toBe(1);
  });

  it("returns an empty batch for an empty watchlist", () => {
    expect(selectBatch([], 0, 5)).toEqual({ batch: [], startIndex: 0 });
  });
});

describe("advanceCursor", () => {
  it("advances past the authors actually processed, wrapping", () => {
    expect(advanceCursor(2, 2, 3)).toBe(1);
    expect(advanceCursor(0, 3, 3)).toBe(0);
    expect(advanceCursor(0, 0, 3)).toBe(0);
  });
});

describe("detectNewPosts", () => {
  // fetched is NEWEST first
  const fetched = [mkPost("5"), mkPost("4"), mkPost("3"), mkPost("2"), mkPost("1")];

  it("returns nothing for an empty fetch and keeps the cursor", () => {
    expect(detectNewPosts([], "3", { maxNewPerRun: 5 })).toMatchObject({
      newPosts: [],
      latestStatus: null,
      nextCursor: "3",
    });
  });

  it("bootstraps on first sighting: records newest, processes nothing", () => {
    const result = detectNewPosts(fetched, "", { maxNewPerRun: 5 });
    expect(result.bootstrapped).toBe(true);
    expect(result.newPosts).toEqual([]);
    expect(result.nextCursor).toBe("5");
  });

  it("detects posts newer than the cursor, oldest-first, and advances to the newest", () => {
    const result = detectNewPosts(fetched, "3", { maxNewPerRun: 10 });
    expect(ids(result.newPosts)).toEqual(["4", "5"]);
    expect(result.deferred).toBe(0);
    expect(result.nextCursor).toBe("5");
  });

  it("caps new posts and defers the newest overflow so nothing is lost", () => {
    const result = detectNewPosts(fetched, "1", { maxNewPerRun: 2 });
    expect(ids(result.newPosts)).toEqual(["2", "3"]); // oldest two processed
    expect(result.deferred).toBe(2); // 4 and 5 deferred
    expect(result.allNewCount).toBe(4);
    expect(result.nextCursor).toBe("3"); // cursor stops at newest processed
  });

  it("treats a drifted cursor (not in the fetched window) as all-new", () => {
    const result = detectNewPosts(fetched, "999", { maxNewPerRun: 10 });
    expect(ids(result.newPosts)).toEqual(["1", "2", "3", "4", "5"]);
    expect(result.nextCursor).toBe("5");
  });

  it("backfill mode replays all fetched posts newest-first, regardless of cursor", () => {
    const result = detectNewPosts(fetched, "3", { maxNewPerRun: 10, backfill: true });
    expect(ids(result.newPosts)).toEqual(["5", "4", "3", "2", "1"]);
  });

  it("backfill caps to the NEWEST posts, not the oldest (preview relevance)", () => {
    const result = detectNewPosts(fetched, "3", { maxNewPerRun: 2, backfill: true });
    expect(ids(result.newPosts)).toEqual(["5", "4"]); // newest two, not oldest
    expect(result.deferred).toBe(3);
  });

  describe("recent-window bounding", () => {
    const now = 1_000_000_000;
    const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();

    it("does not window the incremental path: posts newer than the cursor are new regardless of age", () => {
      // Cursor "1" is present, so this is the incremental path (not drift).
      const posts = [
        mkPost("3", iso(-100_000)), // recent
        mkPost("2", iso(-7_200_000)), // 2h old but newer than cursor "1"
        mkPost("1", iso(-200_000)), // = cursor
      ];
      const result = detectNewPosts(posts, "1", {
        maxNewPerRun: 10,
        backfillWindowMs: 3_600_000,
        nowMs: now,
      });
      expect(ids(result.newPosts)).toEqual(["2", "3"]); // "2" kept — not windowed on incremental
    });

    it("drops posts older than the backfill window", () => {
      const windowed = [
        mkPost("3", iso(-100_000)), // recent
        mkPost("2", iso(-7_200_000)), // 2h old — dropped (window 1h)
        mkPost("1", iso(-200_000)), // recent
      ];
      const result = detectNewPosts(windowed, "0", {
        maxNewPerRun: 10,
        backfillWindowMs: 3_600_000,
        nowMs: now,
      });
      expect(ids(result.newPosts)).toEqual(["1", "3"]); // "2" excluded, oldest-first
    });

    it("keeps posts with unknown timestamps (lenient for scraped data)", () => {
      const windowed = [mkPost("3"), mkPost("2", iso(-7_200_000)), mkPost("1")];
      const result = detectNewPosts(windowed, "0", {
        maxNewPerRun: 10,
        backfillWindowMs: 3_600_000,
        nowMs: now,
      });
      expect(ids(result.newPosts)).toEqual(["1", "3"]); // "2" dropped, undated kept
    });
  });
});
