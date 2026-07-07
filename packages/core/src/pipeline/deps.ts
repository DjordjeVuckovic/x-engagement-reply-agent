import type { Env, RunTrigger, XPost } from "@chatot/shared";
import type { AsanaRouting, AsanaSink } from "../asana/index.js";
import type { ConfigSource } from "../config/index.js";
import type { DraftLlmClient } from "../draft/index.js";
import type { McpToolCaller } from "../mcp/index.js";
import type { StateStore } from "../state/index.js";
import type { XSource } from "../x/index.js";
import type { Clock } from "./clock.js";

/** Deploy/environment tunables for a run (derived from env, not config files). */
export interface PipelineLimits {
  /** New posts processed per author per run; the rest defer. */
  maxNewPerRun: number;
  /** Recent-window bound (ms) for detection; 0 disables. */
  backfillWindowMs: number;
  referencedDepthCap: number;
  referencedTotalCap: number;
  /** Total wall-clock budget for the run (ms). */
  runBudgetMs: number;
  /** Per-stage timeout (ms). */
  stageTimeoutMs: number;
  /** Distributed run-lock TTL (ms). */
  lockTtlMs: number;
  /** Schema cap for MCP topK. */
  mcpMaxTopK: number;
}

export function buildLimits(env: Env): PipelineLimits {
  return {
    maxNewPerRun: env.X_MAX_NEW_POSTS_PER_AUTHOR,
    backfillWindowMs: env.X_BACKFILL_WINDOW_HOURS * 3_600_000,
    referencedDepthCap: env.X_REFERENCED_DEPTH_CAP,
    referencedTotalCap: env.X_REFERENCED_TOTAL_CAP,
    runBudgetMs: env.RUN_BUDGET_MS,
    stageTimeoutMs: env.STAGE_TIMEOUT_MS,
    lockTtlMs: Math.max(env.RUN_BUDGET_MS + 30_000, 60_000),
    mcpMaxTopK: env.MCP_MAX_TOPK,
  };
}

/** Everything the orchestrator needs, injected so the pipeline stays testable. */
export interface PipelineDeps {
  configSource: ConfigSource;
  stateStore: StateStore;
  mcpCaller: McpToolCaller;
  xSource: XSource;
  draftClient: DraftLlmClient;
  asanaSink: AsanaSink;
  routing: AsanaRouting;
  clock: Clock;
  limits: PipelineLimits;
  /** MCP endpoint, echoed into the run summary for provenance. */
  mcpEndpoint: string;
  /** Identity holding the run lock (e.g. the run key). */
  lockOwner: string;
  /**
   * True only when drafting calls are actually traced to LangSmith (both
   * LANGSMITH_TRACING and LANGSMITH_API_KEY set). Gates whether PostOutcome
   * surfaces a traceId — never fabricate a trace reference when nothing is
   * actually tracing.
   */
  tracingEnabled: boolean;
}

export interface PipelineOptions {
  /** When true, no side effects: no state writes, no Asana tasks. */
  dryRun: boolean;
  /** Scope the run to a single author (by name, handle, or alias). */
  author?: string;
  /**
   * Process one supplied post instead of polling X. This exists for hosted
   * dry-run demos when public scraping is blocked; live side effects are never
   * allowed for synthetic request payloads.
   */
  demoPost?: XPost;
  /** Bypass the poll-interval gate. */
  force?: boolean;
  /** Replay recent posts ignoring the cursor. Defaults on for dry-run/single-author. */
  backfill?: boolean;
  trigger: RunTrigger;
  runKey: string;
}
