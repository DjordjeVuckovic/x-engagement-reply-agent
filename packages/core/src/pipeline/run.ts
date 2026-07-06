import {
  authorHandleSet,
  normalizeHandle,
  type AuthorPollResult,
  type PostOutcome,
  type ReasonCount,
  type RunSummary,
  type RunTotals,
  type Settings,
  type WatchAuthor,
} from "@chatot/shared";
import { loadConfig } from "../config/index.js";
import { trimRecent } from "../util/collections.js";
import {
  advanceCursor,
  detectNewPosts,
  fetchReferencedOriginals,
  selectBatch,
} from "../x/index.js";
import { dateOf, isoOf } from "./clock.js";
import type { PipelineDeps, PipelineOptions } from "./deps.js";
import { processPost, type ProcessPostContext } from "./process-post.js";
import { withTimeout } from "./timeout.js";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function matchesAuthorFilter(watch: WatchAuthor, filter: string): boolean {
  const lower = filter.trim().toLowerCase();
  const handle = normalizeHandle(filter);
  return (
    watch.author.toLowerCase() === lower ||
    watch.handle === handle ||
    watch.aliases.handles.includes(handle) ||
    watch.aliases.authors.some((a) => a.toLowerCase() === lower)
  );
}

function selectDemoWatch(
  activeAuthors: readonly WatchAuthor[],
  authorFilter: string | undefined
): WatchAuthor | undefined {
  if (authorFilter) {
    return activeAuthors.find((author) => matchesAuthorFilter(author, authorFilter));
  }
  return activeAuthors.find((author) => !author.excludeFromTasking) ?? activeAuthors[0];
}

function aggregateSkips(posts: readonly PostOutcome[], extra: readonly string[]): ReasonCount[] {
  const counts = new Map<string, number>();
  const bump = (reason: string) => counts.set(reason, (counts.get(reason) ?? 0) + 1);
  for (const post of posts) {
    if ((post.status === "skipped" || post.status === "failed") && post.reason) {
      // Collapse parameterized reasons (e.g. below-task-threshold:...) to a key.
      bump(post.reason.split(":")[0] ?? post.reason);
    }
  }
  for (const reason of extra) bump(reason);
  return [...counts.entries()].map(([reason, count]) => ({ reason, count }));
}

function computeTotals(
  authorsPolled: readonly AuthorPollResult[],
  posts: readonly PostOutcome[]
): RunTotals {
  return {
    authorsPolled: authorsPolled.length,
    postsFetched: authorsPolled.reduce((n, a) => n + a.fetched, 0),
    newPosts: authorsPolled.reduce((n, a) => n + a.newPosts, 0),
    deferred: authorsPolled.reduce((n, a) => n + a.deferred, 0),
    tasked: posts.filter((p) => p.status === "tasked").length,
    skipped: posts.filter((p) => p.status === "skipped").length,
    failed: posts.filter((p) => p.status === "failed").length,
    parentTasksRendered: posts.filter((p) => p.asana).length,
    subtasksRendered: posts.reduce((n, p) => n + (p.asana?.rendered.subtasks.length ?? 0), 0),
  };
}

/**
 * Run the full engagement pipeline once. Dry-run (default) performs zero side
 * effects — no state writes, no Asana tasks — but returns a complete renderable
 * snapshot. Live runs acquire a lock, dedupe, persist cursors, and create tasks.
 * Dry-run and single-author modes default to backfill so they surface recent
 * matches+drafts instead of bootstrapping to empty.
 */
export async function runPipeline(
  deps: PipelineDeps,
  options: PipelineOptions
): Promise<RunSummary> {
  const { clock, stateStore, limits } = deps;
  const live = !options.dryRun;
  const startMs = clock.now();
  const startedAt = isoOf(startMs);
  const todayDate = dateOf(startMs);
  const effectiveBackfill = options.backfill ?? (options.dryRun || Boolean(options.author));

  const config = await loadConfig(deps.configSource);
  const settings = config.settings;

  const posts: PostOutcome[] = [];
  const authorsPolled: AuthorPollResult[] = [];
  const warnings: string[] = [];
  const deferredAuthors: string[] = [];
  let truncated = false;

  const finalize = (extraSkips: string[] = []): RunSummary => ({
    runKey: options.runKey,
    startedAt,
    finishedAt: isoOf(clock.now()),
    dryRun: options.dryRun,
    live,
    trigger: options.trigger,
    singleAuthor: options.author,
    settings,
    mcpEndpoint: deps.mcpEndpoint,
    authorsPolled,
    posts,
    totals: computeTotals(authorsPolled, posts),
    skips: aggregateSkips(posts, extraSkips),
    warnings,
    truncated,
    deferredAuthors,
  });

  // Acquire the run lock for live runs; always release in finally.
  if (live) {
    const acquired = await stateStore.acquireLock(deps.lockOwner, limits.lockTtlMs, clock.now());
    if (!acquired) {
      const summary = finalize(["run-locked"]);
      await stateStore.saveRun(summary);
      return summary;
    }
  }

  try {
    const state = await stateStore.loadState();
    const activeAuthors = config.watchlist.authors.filter((a) => a.active);

    if (options.demoPost) {
      const watch = selectDemoWatch(activeAuthors, options.author);
      if (!watch) {
        const summary = finalize([options.author ? "author-not-found" : "watchlist-empty"]);
        await stateStore.saveRun(summary);
        return summary;
      }

      authorsPolled.push({
        author: watch.author,
        handle: watch.handle,
        active: watch.active,
        bootstrapped: false,
        cursorBefore: null,
        cursorAfter: options.demoPost.statusId || null,
        fetched: 1,
        newPosts: 1,
        deferred: 0,
        processed: 1,
      });

      const ctx: ProcessPostContext = {
        deps,
        options,
        settings,
        prompts: config.prompts,
        todayDate,
        taskedSourceUris: new Set(state.taskedSourceUris),
        taskedStatusIds: new Set(state.taskedStatusIds),
        warnings,
      };
      posts.push(await processPost(options.demoPost, watch, ctx));

      // A live demo post is an authenticated operator one-off: persist dedupe
      // keys so a re-run won't duplicate the Asana task, but never advance the
      // author poll cursors — it is not a real poll of the watchlist timeline.
      if (live) {
        state.taskedSourceUris = trimRecent([...ctx.taskedSourceUris], 2000);
        state.taskedStatusIds = trimRecent([...ctx.taskedStatusIds], 2000);
        state.lastRunStartedAt = startedAt;
        state.updatedAt = isoOf(clock.now());
        await stateStore.saveState(state);
      }

      const summary = finalize();
      await stateStore.saveRun(summary);
      return summary;
    }

    // Poll-interval gate (bypassed by dry-run, single-author, and force).
    if (!options.author && !options.dryRun && !options.force) {
      const lastRunMs = state.lastRunStartedAt ? Date.parse(state.lastRunStartedAt) : Number.NaN;
      const intervalMs = settings.pollIntervalMinutes * 60_000;
      if (Number.isFinite(lastRunMs) && clock.now() - lastRunMs < intervalMs) {
        const summary = finalize(["poll-interval-not-reached"]);
        await stateStore.saveRun(summary);
        return summary;
      }
    }
    // Paused halts scheduled runs, but a dry-run (or explicit author/force) is a
    // read-only preview and should still work, mirroring the poll-interval gate.
    if (settings.paused && !options.author && !options.force && !options.dryRun) {
      const summary = finalize(["paused"]);
      await stateStore.saveRun(summary);
      return summary;
    }

    const filtered = options.author
      ? activeAuthors.filter((a) => matchesAuthorFilter(a, options.author!))
      : activeAuthors;

    if (filtered.length === 0) {
      const summary = finalize([options.author ? "author-not-found" : "watchlist-empty"]);
      await stateStore.saveRun(summary);
      return summary;
    }

    // Handles that identify a watched author (for referenced task-only decisions).
    const watchedHandles = new Set<string>();
    for (const author of config.watchlist.authors) {
      for (const handle of authorHandleSet(author)) watchedHandles.add(handle);
    }

    const { batch, startIndex } = options.author
      ? { batch: filtered, startIndex: state.cursor }
      : selectBatch(filtered, state.cursor, settings.defaultBatchSize);

    const ctx: ProcessPostContext = {
      deps,
      options,
      settings,
      prompts: config.prompts,
      todayDate,
      taskedSourceUris: new Set(state.taskedSourceUris),
      taskedStatusIds: new Set(state.taskedStatusIds),
      warnings,
    };

    let processedAuthorCount = 0;
    for (let bi = 0; bi < batch.length; bi += 1) {
      if (clock.now() - startMs >= limits.runBudgetMs) {
        truncated = true;
        deferredAuthors.push(...batch.slice(bi).map((w) => w.handle));
        break;
      }
      const watch = batch[bi]!;
      const handleKey = watch.handle;
      const cursorBefore = state.lastSeenStatusIdByHandle[handleKey] ?? "";
      const pollResult: AuthorPollResult = {
        author: watch.author,
        handle: watch.handle,
        active: watch.active,
        bootstrapped: false,
        cursorBefore: cursorBefore || null,
        cursorAfter: cursorBefore || null,
        fetched: 0,
        newPosts: 0,
        deferred: 0,
        processed: 0,
      };

      try {
        const fetched = await withTimeout(
          deps.xSource.latestPosts(watch.handle, settings.defaultMaxPostsPerAuthor),
          limits.stageTimeoutMs,
          `fetch @${watch.handle}`
        );
        pollResult.fetched = fetched.length;

        const detection = detectNewPosts(fetched, cursorBefore, {
          maxNewPerRun: limits.maxNewPerRun,
          backfillWindowMs: limits.backfillWindowMs,
          nowMs: clock.now(),
          backfill: effectiveBackfill,
        });
        pollResult.newPosts = detection.allNewCount;
        pollResult.deferred = detection.deferred;

        if (detection.bootstrapped) {
          pollResult.bootstrapped = true;
          pollResult.cursorAfter = detection.nextCursor || null;
          if (live) state.lastSeenStatusIdByHandle[handleKey] = detection.nextCursor;
        } else {
          let referenced: Awaited<ReturnType<typeof fetchReferencedOriginals>> = [];
          try {
            referenced = await withTimeout(
              fetchReferencedOriginals(deps.xSource, detection.newPosts, watch, watchedHandles, {
                depthCap: limits.referencedDepthCap,
                totalCap: limits.referencedTotalCap,
              }),
              limits.stageTimeoutMs,
              `referenced @${watch.handle}`
            );
          } catch (error) {
            warnings.push(`Referenced fetch for @${watch.handle} failed: ${errorMessage(error)}`);
          }

          const postsToProcess = [...detection.newPosts, ...referenced];
          for (const post of postsToProcess) {
            posts.push(await processPost(post, watch, ctx));
          }
          pollResult.processed = postsToProcess.length;
          pollResult.cursorAfter = detection.nextCursor || null;
          if (live) state.lastSeenStatusIdByHandle[handleKey] = detection.nextCursor;
        }
      } catch (error) {
        pollResult.skippedReason = `error: ${errorMessage(error)}`;
        warnings.push(`Author @${watch.handle} failed: ${errorMessage(error)}`);
      }

      authorsPolled.push(pollResult);
      processedAuthorCount += 1; // advance past processed AND errored authors
    }

    // Persist state (live only): cursor rotation + tasked-key trimming + run stamp.
    if (live) {
      if (!options.author) {
        state.cursor = advanceCursor(startIndex, processedAuthorCount, filtered.length);
      }
      state.taskedSourceUris = trimRecent([...ctx.taskedSourceUris], 2000);
      state.taskedStatusIds = trimRecent([...ctx.taskedStatusIds], 2000);
      state.lastRunStartedAt = startedAt;
      state.updatedAt = isoOf(clock.now());
      await stateStore.saveState(state);
    }

    const summary = finalize();
    await stateStore.saveRun(summary);
    return summary;
  } finally {
    if (live) await stateStore.releaseLock(deps.lockOwner);
  }
}

export type { Settings };
