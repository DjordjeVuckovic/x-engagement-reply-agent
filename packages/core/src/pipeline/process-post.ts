import type {
  ArticleRecommendation,
  PostOutcome,
  PromptSet,
  Settings,
  WatchAuthor,
  XPost,
} from "@chatot/shared";
import { renderParentTask } from "../asana/index.js";
import { draftRepliesForArticles } from "../draft/index.js";
import { gateParentTask, matchArticles, qualifyArticles } from "../mcp/index.js";
import type { PipelineDeps, PipelineOptions } from "./deps.js";
import { withTimeout } from "./timeout.js";

export interface ProcessPostContext {
  deps: PipelineDeps;
  options: PipelineOptions;
  settings: Settings;
  prompts: PromptSet;
  todayDate: string;
  /** Per-run dedupe accumulators (handle + global merged, live only). */
  taskedSourceUris: Set<string>;
  taskedStatusIds: Set<string>;
  warnings: string[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Process one post end to end: exclusion → dedupe → article match → parent gate
 * → qualify → draft → render → publish → track. Returns a PostOutcome that
 * carries everything the dashboard renders (matches, drafts, would-be/created
 * Asana task, skip/failure reason).
 */
export async function processPost(
  post: XPost,
  watch: WatchAuthor,
  ctx: ProcessPostContext
): Promise<PostOutcome> {
  const { deps, options, settings, prompts, warnings } = ctx;
  const dryRun = options.dryRun;
  const sourceKey = post.sourceUri.toLowerCase();
  const statusKey = post.statusId.trim();

  const base = {
    sourceUri: post.sourceUri,
    statusId: post.statusId,
    authorHandle: post.authorHandle,
    authorName: post.authorName,
    header: post.header,
    contentType: post.contentType,
    matches: [],
    bestRawScore: null,
    parentTaskThresholdMet: false,
    qualifiedArticles: [],
    references: post.references,
  } satisfies Omit<PostOutcome, "status">;

  // Excluded author (corpus author's own direct posts are never tasked).
  if (!post.referenceIngestOnly && watch.excludeFromTasking) {
    return { ...base, status: "skipped", reason: "excluded-author" };
  }

  // Dedupe against prior runs — live only; dry-run always re-renders for display.
  if (
    !dryRun &&
    (ctx.taskedSourceUris.has(sourceKey) ||
      (statusKey !== "" && ctx.taskedStatusIds.has(statusKey)))
  ) {
    return { ...base, status: "skipped", reason: "already-tasked" };
  }

  // Article match via the hosted MCP.
  let matches;
  let bestRawScore: number | null;
  try {
    const result = await withTimeout(
      matchArticles(deps.mcpCaller, post.text, {
        topK: settings.defaultTopK,
        maxTopK: deps.limits.mcpMaxTopK,
        onWarning: (m) => warnings.push(m),
      }),
      deps.limits.stageTimeoutMs,
      "article-match"
    );
    matches = result.matches;
    bestRawScore = result.bestRawScore;
  } catch (error) {
    return { ...base, status: "failed", reason: `match-failed: ${errorMessage(error)}` };
  }

  // No article matched at all (empty post text, or nothing in the corpus is
  // relevant) — skip rather than create an empty parent task. Distinct from
  // matches that exist but fell below the recommendation threshold.
  if (matches.length === 0) {
    return { ...base, matches, bestRawScore, status: "skipped", reason: "no-article-match" };
  }

  // Parent-task gate on the best raw score.
  if (!gateParentTask(bestRawScore, settings.asanaTaskSimilarityThreshold)) {
    return {
      ...base,
      matches,
      bestRawScore,
      status: "skipped",
      reason: `below-task-threshold:${bestRawScore ?? "none"}<${settings.asanaTaskSimilarityThreshold.toFixed(4)}`,
    };
  }

  // Draft one reply per slot for each article above the recommendation threshold.
  const qualified = qualifyArticles(matches, settings.articleSimilarityThreshold);
  let recommendations: ArticleRecommendation[] = [];
  if (qualified.length > 0) {
    try {
      recommendations = await draftRepliesForArticles(
        {
          client: deps.draftClient,
          system: prompts.system,
          post,
          slots: prompts.replies,
          constraints: prompts.constraints,
          telemetry: { functionId: `chatot-draft:${statusKey || sourceKey}` },
          onWarning: (m) => warnings.push(m),
        },
        qualified
      );
    } catch (error) {
      warnings.push(`Drafting failed for ${post.sourceUri}: ${errorMessage(error)}`);
      recommendations = [];
    }
  }

  // Render the parent task + approval subtasks (identical for dry-run and live).
  const authorName = post.referenceIngestOnly ? post.authorName || post.authorHandle : watch.author;
  const rendered = renderParentTask({
    authorName,
    post,
    recommendations,
    bestRawScore,
    thresholds: {
      asanaTaskSimilarityThreshold: settings.asanaTaskSimilarityThreshold,
      articleSimilarityThreshold: settings.articleSimilarityThreshold,
    },
    routing: deps.routing,
    today: ctx.todayDate,
  });

  // Publish (offline sink in dry-run / when unconfigured; live client otherwise).
  let asana;
  try {
    asana = await withTimeout(
      deps.asanaSink.publish(rendered),
      deps.limits.stageTimeoutMs,
      "asana-publish"
    );
  } catch (error) {
    return {
      ...base,
      matches,
      bestRawScore,
      parentTaskThresholdMet: true,
      qualifiedArticles: recommendations,
      status: "failed",
      reason: `asana-failed: ${errorMessage(error)}`,
    };
  }

  // Track tasked keys so future runs dedupe (live + actually created only).
  if (!dryRun && asana.mode === "created") {
    ctx.taskedSourceUris.add(sourceKey);
    if (statusKey !== "") ctx.taskedStatusIds.add(statusKey);
  }

  // Surface a LangSmith trace reference only when drafting calls are actually
  // traced (deps.tracingEnabled — see runtime/deps.ts). This functionId string
  // is the exact value passed as `telemetry.functionId` to generateObject
  // above, which LangSmith uses as the run name when tracing is active — never
  // fabricate a trace reference when there is no tracing infrastructure behind it.
  const traceId =
    deps.tracingEnabled && recommendations.length > 0
      ? `chatot-draft:${statusKey || sourceKey}`
      : undefined;

  return {
    ...base,
    matches,
    bestRawScore,
    parentTaskThresholdMet: true,
    qualifiedArticles: recommendations,
    asana,
    traceId,
    status: "tasked",
  };
}
