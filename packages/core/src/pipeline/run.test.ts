import { describe, expect, it } from "vitest";
import type { AsanaSink } from "../asana/index.js";
import { OfflineAsanaSink } from "../asana/index.js";
import { loadEnv, memoryConfigSource, type ConfigSource } from "../config/index.js";
import type { DraftLlmClient } from "../draft/index.js";
import type { McpToolCaller, McpToolResult } from "../mcp/index.js";
import { MemoryStateStore } from "../state/index.js";
import { FixtureXSource, type XSource } from "../x/index.js";
import type { XPost } from "@chatot/shared";
import { fixedClock, steppingClock } from "./clock.js";
import { buildLimits, type PipelineDeps, type PipelineOptions } from "./deps.js";
import { runPipeline } from "./run.js";
import mcpFixtureRaw from "../mcp/__fixtures__/queryInvestorContent.sample.json";

const mcpFixture = mcpFixtureRaw as unknown as {
  articleFull: McpToolResult;
  articleParagraph: McpToolResult;
};

const NOW = Date.parse("2026-07-06T12:00:00.000Z");

function mkPost(statusId: string, handle: string): XPost {
  return {
    sourceUri: `https://x.com/${handle}/status/${statusId}`,
    statusId,
    header: `Post ${statusId}`,
    text: "Verifiable on-chain property records make ownership programmable.",
    contentType: "post",
    authorHandle: handle,
    authorName: handle,
    references: [],
  };
}

function fixtureMcpCaller(): McpToolCaller {
  return {
    callTool: (_name, args) =>
      Promise.resolve(
        args.segmentType === "article_paragraph"
          ? mcpFixture.articleParagraph
          : mcpFixture.articleFull
      ),
    close: () => Promise.resolve(),
  };
}

function emptyMcpCaller(): McpToolCaller {
  const empty: McpToolResult = {
    content: [{ type: "text", text: JSON.stringify({ matches: [], matchCount: 0, topK: 20 }) }],
  };
  return { callTool: () => Promise.resolve(empty), close: () => Promise.resolve() };
}

function fakeDraftClient(): DraftLlmClient {
  return {
    generate: () =>
      Promise.resolve({
        whyRecommended: "Matches on verifiability.",
        responses: [1, 2].map((i) => ({
          promptIndex: i,
          suggestedResponse: `I note "programmable" here — will it scale? (${i})`,
        })),
      }),
  };
}

/** A sink that reports tasks as created (so live runs record dedupe keys). */
const createdSink: AsanaSink = {
  mode: "live",
  publish: (rendered) => Promise.resolve({ mode: "created", rendered: { ...rendered, gid: "T" } }),
};

function configSource(settingsYaml?: string): ConfigSource {
  return memoryConfigSource({
    config: {
      "settings.yaml":
        settingsYaml ??
        "defaultTopK: 20\narticleSimilarityThreshold: 0.7\nasanaTaskSimilarityThreshold: 0\ndefaultBatchSize: 5",
      "watchlist.yaml":
        'authors:\n  - author: "Alice"\n    handle: "alice"\n  - author: "Soofi Safavi"\n    handle: "soofi"\n    excludeFromTasking: true',
    },
    prompts: {
      "system.md": "You draft replies.",
      "constraints.md": "- Maximum of 280 characters.",
      "replies/01-a.md": "Recommend and draft.",
      "replies/02-b.md": "Agree and extend.",
    },
  });
}

function makeDeps(over: Partial<PipelineDeps> & { stateStore: MemoryStateStore }): PipelineDeps {
  return {
    configSource: over.configSource ?? configSource(),
    stateStore: over.stateStore,
    mcpCaller: over.mcpCaller ?? fixtureMcpCaller(),
    xSource:
      over.xSource ??
      new FixtureXSource({
        postsByHandle: {
          alice: [mkPost("100", "alice"), mkPost("99", "alice")],
          soofi: [mkPost("200", "soofi")],
        },
      }),
    draftClient: over.draftClient ?? fakeDraftClient(),
    asanaSink: over.asanaSink ?? new OfflineAsanaSink(),
    routing: over.routing ?? { baseUrl: "https://api" },
    clock: over.clock ?? fixedClock(NOW),
    limits: over.limits ?? buildLimits(loadEnv({})),
    mcpEndpoint: "https://investors-mcp.vercel.app/mcp",
    lockOwner: "run",
    tracingEnabled: over.tracingEnabled ?? false,
  };
}

const opts = (over: Partial<PipelineOptions> = {}): PipelineOptions => ({
  dryRun: true,
  trigger: "api",
  runKey: "r1",
  ...over,
});

describe("runPipeline — dry run", () => {
  it("surfaces matches and drafts on a fresh store, with zero side effects", async () => {
    const stateStore = new MemoryStateStore();
    const summary = await runPipeline(makeDeps({ stateStore }), opts({ dryRun: true }));

    expect(summary.dryRun).toBe(true);
    const tasked = summary.posts.filter((p) => p.status === "tasked");
    expect(tasked.length).toBeGreaterThan(0);
    const post = tasked[0]!;
    expect(post.qualifiedArticles.length).toBeGreaterThan(0);
    expect(post.asana?.mode).toBe("offline");
    expect(post.asana?.rendered.subtasks.length).toBeGreaterThan(0);

    // The corpus author's own post is polled but skipped from tasking.
    const excluded = summary.posts.find((p) => p.authorHandle === "soofi");
    expect(excluded?.status).toBe("skipped");
    expect(excluded?.reason).toBe("excluded-author");

    // Zero side effects: state untouched, no run lock lingering.
    const state = await stateStore.loadState();
    expect(state.cursor).toBe(0);
    expect(state.lastSeenStatusIdByHandle).toEqual({});
    expect(state.taskedSourceUris).toEqual([]);
  });
});

describe("runPipeline — live, two sequential runs", () => {
  it("tasks on run 1, then dedupes and advances the cursor on run 2", async () => {
    const stateStore = new MemoryStateStore();
    const deps = makeDeps({ stateStore, asanaSink: createdSink });

    const run1 = await runPipeline(
      deps,
      opts({ dryRun: false, force: true, backfill: true, runKey: "run-1" })
    );
    const tasked1 = run1.posts.filter((p) => p.status === "tasked");
    expect(tasked1.length).toBeGreaterThan(0);

    const afterRun1 = await stateStore.loadState();
    expect(afterRun1.taskedSourceUris.length).toBeGreaterThan(0);
    expect(afterRun1.lastSeenStatusIdByHandle.alice).toBe("100"); // newest processed
    expect(afterRun1.lastRunStartedAt).toBeTruthy(); // live run persisted state

    const run2 = await runPipeline(
      deps,
      opts({ dryRun: false, force: true, backfill: true, runKey: "run-2" })
    );
    const dedupeSkips = run2.posts.filter(
      (p) => p.status === "skipped" && p.reason === "already-tasked"
    );
    expect(dedupeSkips.length).toBe(tasked1.length);
    expect(run2.posts.some((p) => p.status === "tasked")).toBe(false);
  });

  it("records run history for both dry-run and live runs", async () => {
    const stateStore = new MemoryStateStore();
    await runPipeline(makeDeps({ stateStore }), opts({ runKey: "dry" }));
    await runPipeline(
      makeDeps({ stateStore, asanaSink: createdSink }),
      opts({ dryRun: false, force: true, backfill: true, runKey: "live" })
    );
    const runs = await stateStore.listRuns();
    expect(runs.map((r) => r.runKey)).toEqual(["live", "dry"]);
  });
});

describe("runPipeline — gates", () => {
  it("skips every post below the parent-task threshold", async () => {
    const stateStore = new MemoryStateStore();
    const deps = makeDeps({
      stateStore,
      configSource: configSource(
        "asanaTaskSimilarityThreshold: 0.99\narticleSimilarityThreshold: 0.7"
      ),
    });
    const summary = await runPipeline(deps, opts());
    const alicePosts = summary.posts.filter((p) => p.authorHandle === "alice");
    expect(alicePosts.length).toBeGreaterThan(0);
    for (const post of alicePosts) {
      expect(post.status).toBe("skipped");
      expect(post.reason?.startsWith("below-task-threshold")).toBe(true);
    }
  });

  it("scopes a run to a single author", async () => {
    const stateStore = new MemoryStateStore();
    const summary = await runPipeline(makeDeps({ stateStore }), opts({ author: "alice" }));
    expect(summary.singleAuthor).toBe("alice");
    expect(summary.posts.every((p) => p.authorHandle === "alice")).toBe(true);
  });

  it("reports author-not-found for an unknown author filter", async () => {
    const stateStore = new MemoryStateStore();
    const summary = await runPipeline(makeDeps({ stateStore }), opts({ author: "nobody" }));
    expect(summary.posts).toEqual([]);
    expect(summary.skips).toContainEqual({ reason: "author-not-found", count: 1 });
  });

  it("skips posts with no article match instead of creating an empty parent task", async () => {
    const stateStore = new MemoryStateStore();
    const deps = makeDeps({ stateStore, mcpCaller: emptyMcpCaller() });
    const summary = await runPipeline(deps, opts({ author: "alice" }));
    const alicePosts = summary.posts.filter((p) => p.authorHandle === "alice");
    expect(alicePosts.length).toBeGreaterThan(0);
    for (const post of alicePosts) {
      expect(post.status).toBe("skipped");
      expect(post.reason).toBe("no-article-match");
      expect(post.asana).toBeUndefined();
    }
  });

  it("processes a supplied demo post without polling X", async () => {
    const stateStore = new MemoryStateStore();
    const noPollSource: XSource = {
      latestPosts: () => {
        throw new Error("demo post mode should not poll X");
      },
      postsByIds: () => Promise.resolve([]),
    };
    const demoPost = mkPost("900", "external");

    const summary = await runPipeline(
      makeDeps({ stateStore, xSource: noPollSource }),
      opts({ author: "alice", demoPost })
    );

    expect(summary.posts).toHaveLength(1);
    expect(summary.authorsPolled).toEqual([
      {
        author: "Alice",
        handle: "alice",
        active: true,
        bootstrapped: false,
        cursorBefore: null,
        cursorAfter: "900",
        fetched: 1,
        newPosts: 1,
        deferred: 0,
        processed: 1,
      },
    ]);
    expect(summary.posts[0]?.sourceUri).toBe(demoPost.sourceUri);
  });

  it("creates a live task for an authenticated demo post, recording dedupe without advancing cursors", async () => {
    const stateStore = new MemoryStateStore();
    const deps = makeDeps({ stateStore, asanaSink: createdSink });

    const summary = await runPipeline(
      deps,
      opts({ dryRun: false, force: true, demoPost: mkPost("901", "external") })
    );

    expect(summary.posts).toHaveLength(1);
    expect(summary.posts[0]?.status).toBe("tasked");
    expect(summary.posts[0]?.asana?.mode).toBe("created");

    // Dedupe keys recorded so a re-run does not duplicate the task...
    const state = await stateStore.loadState();
    expect(state.taskedStatusIds).toContain("901");
    expect(state.taskedSourceUris.length).toBeGreaterThan(0);
    // ...but a demo post never advances the polling cursors.
    expect(state.cursor).toBe(0);
    expect(state.lastSeenStatusIdByHandle).toEqual({});

    // Re-running the same demo post live dedupes instead of re-tasking.
    const rerun = await runPipeline(
      deps,
      opts({ dryRun: false, force: true, demoPost: mkPost("901", "external"), runKey: "r2" })
    );
    expect(rerun.posts[0]?.status).toBe("skipped");
    expect(rerun.posts[0]?.reason).toBe("already-tasked");
  });
});

describe("runPipeline — run budget", () => {
  it("truncates and records deferred authors when the wall-clock budget is exhausted", async () => {
    const stateStore = new MemoryStateStore();
    const summary = await runPipeline(
      // Each clock read advances a full budget, so the first author trips the budget.
      makeDeps({ stateStore, clock: steppingClock(NOW, 120_000) }),
      opts()
    );
    expect(summary.truncated).toBe(true);
    expect(summary.deferredAuthors.length).toBeGreaterThan(0);
  });
});
