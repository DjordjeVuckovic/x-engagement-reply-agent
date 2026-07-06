import { describe, expect, it } from "vitest";
import { parseSettings, type RunSummary } from "@chatot/shared";
import { MemoryStateStore } from "./memory.js";
import { emptyPollState } from "./types.js";

function mkRun(runKey: string): RunSummary {
  return {
    runKey,
    startedAt: "2026-07-06T00:00:00.000Z",
    finishedAt: "2026-07-06T00:00:01.000Z",
    dryRun: true,
    live: false,
    trigger: "api",
    settings: parseSettings({}),
    mcpEndpoint: "https://investors-mcp.vercel.app/mcp",
    authorsPolled: [],
    posts: [],
    totals: {
      authorsPolled: 0,
      postsFetched: 0,
      newPosts: 0,
      deferred: 0,
      tasked: 0,
      skipped: 0,
      failed: 0,
      parentTasksRendered: 0,
      subtasksRendered: 0,
    },
    skips: [],
    warnings: [],
    truncated: false,
    deferredAuthors: [],
  };
}

describe("MemoryStateStore poll state", () => {
  it("returns a fresh empty state and round-trips saved state", async () => {
    const store = new MemoryStateStore();
    expect(await store.loadState()).toEqual(emptyPollState());

    const next = emptyPollState();
    next.cursor = 3;
    next.lastSeenStatusIdByHandle.balajis = "111";
    await store.saveState(next);

    const loaded = await store.loadState();
    expect(loaded.cursor).toBe(3);
    expect(loaded.lastSeenStatusIdByHandle.balajis).toBe("111");
  });

  it("clones on save and load so external mutation cannot corrupt state", async () => {
    const store = new MemoryStateStore();
    const written = emptyPollState();
    written.cursor = 1;
    await store.saveState(written);
    written.cursor = 99; // mutate after save

    const loaded = await store.loadState();
    expect(loaded.cursor).toBe(1);
    loaded.cursor = 42; // mutate the returned copy
    expect((await store.loadState()).cursor).toBe(1);
  });
});

describe("MemoryStateStore run history", () => {
  it("stores runs newest-first and fetches by key", async () => {
    const store = new MemoryStateStore();
    await store.saveRun(mkRun("run-1"));
    await store.saveRun(mkRun("run-2"));

    const runs = await store.listRuns();
    expect(runs.map((r) => r.runKey)).toEqual(["run-2", "run-1"]);
    expect((await store.getRun("run-1"))?.runKey).toBe("run-1");
    expect(await store.getRun("missing")).toBeNull();
  });

  it("caps run history to maxRuns", async () => {
    const store = new MemoryStateStore(2);
    await store.saveRun(mkRun("run-1"));
    await store.saveRun(mkRun("run-2"));
    await store.saveRun(mkRun("run-3"));
    expect((await store.listRuns()).map((r) => r.runKey)).toEqual(["run-3", "run-2"]);
  });
});

describe("MemoryStateStore run lock", () => {
  it("grants, blocks contenders, and refreshes for the same owner", async () => {
    const store = new MemoryStateStore();
    expect(await store.acquireLock("owner-a", 1000, 100)).toBe(true);
    expect(await store.acquireLock("owner-b", 1000, 200)).toBe(false);
    expect(await store.acquireLock("owner-a", 1000, 200)).toBe(true); // same owner refreshes
  });

  it("grants after the lock expires or is released", async () => {
    const store = new MemoryStateStore();
    await store.acquireLock("owner-a", 1000, 100);
    expect(await store.acquireLock("owner-b", 1000, 1200)).toBe(true); // a expired at 1100

    await store.acquireLock("owner-b", 1000, 1200);
    await store.releaseLock("owner-b");
    expect(await store.acquireLock("owner-c", 1000, 1300)).toBe(true);
  });
});
