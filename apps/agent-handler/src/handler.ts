import type { Context } from "aws-lambda";
import { Logger } from "@aws-lambda-powertools/logger";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import { Tracer } from "@aws-lambda-powertools/tracer";
import { loadConfig, runPipeline } from "@chatot/core";
import { normalizeHandle, type PostContentType, type XPost } from "@chatot/shared";
import { createHash } from "node:crypto";
import { z } from "zod";
import { renderDashboardHtml } from "./api/dashboard.js";
import {
  empty,
  header,
  html,
  isHttpEvent,
  isRecord,
  json,
  methodOf,
  parseBody,
  pathOf,
  stringHeaders,
  type HttpEvent,
  type HttpResponse,
} from "./api/http.js";
import { loadRuntimeEnv } from "./config/env.js";
import { flushLangSmithTraces } from "./observability/langsmith.js";
import { buildRuntimeDeps } from "./runtime/deps.js";

const SERVICE_NAME = "chatot-agent";
const logger = new Logger({ serviceName: SERVICE_NAME });
const tracer = new Tracer({ serviceName: SERVICE_NAME });
const metrics = new Metrics({ namespace: "ChatotAgent", serviceName: SERVICE_NAME });

const RunRequestSchema = z.object({
  author: z.string().trim().min(1).optional(),
  backfill: z.boolean().optional(),
  demoPost: z
    .object({
      text: z.string().trim().min(1),
      sourceUri: z.string().trim().url().optional(),
      statusId: z.string().trim().min(1).optional(),
      authorHandle: z.string().trim().min(1).optional(),
      authorName: z.string().trim().min(1).optional(),
      header: z.string().trim().min(1).optional(),
      contentType: z.enum(["post", "article", "reply", "quote", "reference"]).optional(),
    })
    .optional(),
  dryRun: z.boolean().optional(),
  force: z.boolean().optional(),
  runToken: z.string().trim().optional(),
});

function nowRunKey(prefix: string): string {
  return `${prefix}-${new Date().toISOString()}`;
}

function isScheduleEvent(event: unknown): boolean {
  return isRecord(event) && event.source === "aws.scheduler";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Start a tracing subsegment defensively. `tracer.getSegment()` throws when the
 * function has no active X-Ray context (the default without Active Tracing), so
 * a bare call would crash the whole invocation into a plain 500 before the
 * handler's try/catch can run.
 */
function startSegment() {
  try {
    return tracer.getSegment()?.addNewSubsegment("chatot-handler");
  } catch {
    return undefined;
  }
}

function truncateHeader(text: string): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= 92) return compact;
  return `${compact.slice(0, 89).trimEnd()}...`;
}

function hashStatusId(text: string): string {
  const hex = createHash("sha256").update(text).digest("hex").slice(0, 15);
  return BigInt(`0x${hex}`).toString(10);
}

function parseXUrl(value: string | undefined): {
  readonly sourceUri?: string;
  readonly statusId?: string;
  readonly authorHandle?: string;
} {
  if (!value) return {};
  try {
    const url = new URL(value);
    const parts = url.pathname.split("/").filter(Boolean);
    const statusIndex = parts.findIndex((part) => part === "status");
    const statusId = statusIndex >= 0 ? parts[statusIndex + 1] : undefined;
    const authorHandle = parts[0] ? normalizeHandle(parts[0]) : undefined;
    return {
      sourceUri: url.toString(),
      statusId,
      authorHandle,
    };
  } catch {
    return {};
  }
}

function buildDemoPost(input: z.infer<typeof RunRequestSchema>["demoPost"]): XPost | undefined {
  if (!input) return undefined;
  const parsedUrl = parseXUrl(input.sourceUri);
  const authorHandle = normalizeHandle(
    input.authorHandle ?? parsedUrl.authorHandle ?? "demo-author"
  );
  const statusId = input.statusId ?? parsedUrl.statusId ?? hashStatusId(input.text);
  const sourceUri = input.sourceUri ?? `https://x.com/${authorHandle}/status/${statusId}`;
  const contentType: PostContentType = input.contentType ?? "post";

  return {
    sourceUri,
    statusId,
    header: input.header ?? truncateHeader(input.text),
    text: input.text,
    contentType,
    authorHandle,
    authorName: input.authorName ?? authorHandle,
    references: [],
  };
}

async function executeRun(input: {
  readonly runKey: string;
  readonly dryRun: boolean;
  readonly trigger: "api" | "schedule";
  readonly author?: string;
  readonly demoPost?: XPost;
  readonly force?: boolean;
  readonly backfill?: boolean;
}) {
  const env = await loadRuntimeEnv();
  const started = Date.now();
  const runtime = await buildRuntimeDeps(env, {
    runKey: input.runKey,
    dryRun: input.dryRun,
    onWarn: (message) => logger.warn(message),
  });

  try {
    const run = await runPipeline(runtime.deps, {
      dryRun: input.dryRun,
      author: input.author,
      demoPost: input.demoPost,
      force: input.force,
      backfill: input.backfill,
      trigger: input.trigger,
      runKey: input.runKey,
    });

    metrics.addMetric("PostsProcessed", MetricUnit.Count, run.totals.newPosts);
    metrics.addMetric("PostsFailed", MetricUnit.Count, run.totals.failed);
    metrics.addMetric(
      "TasksCreated",
      MetricUnit.Count,
      run.posts.filter((post) => post.asana?.mode === "created").length
    );
    metrics.addMetric("ProcessingDuration", MetricUnit.Milliseconds, Date.now() - started);
    logger.info("Pipeline run completed.", {
      runKey: run.runKey,
      dryRun: run.dryRun,
      trigger: run.trigger,
      totals: run.totals,
    });
    return run;
  } finally {
    await runtime.mcpCaller.close();
    // LangSmith batches spans client-side; flush before the Lambda execution
    // environment freezes post-response, or a short-lived invocation can lose
    // its trace entirely. No-op when tracing was never activated.
    await flushLangSmithTraces();
  }
}

async function statusResponse(): Promise<HttpResponse> {
  const env = await loadRuntimeEnv();
  const runtime = await buildRuntimeDeps(env, {
    runKey: "status",
    dryRun: true,
    onWarn: (message) => logger.warn(message),
  });
  const config = await loadConfig(runtime.configSource);
  const runs = await runtime.stateStore.listRuns(50);
  await runtime.mcpCaller.close();

  return json(200, {
    service: SERVICE_NAME,
    mode: {
      stateStore: env.STATE_STORE,
      xSource: env.X_SOURCE,
      draftMode: env.DRAFT_MODE,
      liveArmed: Boolean(env.ALLOW_LIVE && env.RUN_TOKEN),
      mcpEndpoint: env.INVESTORS_MCP_URL,
    },
    config: {
      settings: config.settings,
      origins: config.origins,
      authors: config.watchlist.authors.map((author) => ({
        author: author.author,
        handle: author.handle,
        company: author.company,
        active: author.active,
        excludeFromTasking: author.excludeFromTasking,
      })),
      prompts: config.prompts.replies.map((prompt) => ({
        index: prompt.index,
        slot: prompt.slot,
        label: prompt.label,
        endWithQuestion: prompt.endWithQuestion,
      })),
    },
    runs,
  });
}

async function runResponse(event: HttpEvent): Promise<HttpResponse> {
  const env = await loadRuntimeEnv();
  const parsed = RunRequestSchema.safeParse(parseBody(event));
  if (!parsed.success) {
    return json(400, { error: "invalid-run-request", issues: parsed.error.issues });
  }

  const token = parsed.data.runToken ?? header(event, "x-run-token");
  const demoPost = buildDemoPost(parsed.data.demoPost);
  // A run goes live only when the caller explicitly opts out of dry-run AND
  // authenticates with the secret run token (with live armed). This holds for
  // both a polled watchlist run and an operator-injected demo post — the public
  // dashboard has no token, so it is always forced to a safe dry-run.
  const liveRequested = parsed.data.dryRun === false;
  const liveAllowed = Boolean(env.ALLOW_LIVE && env.RUN_TOKEN && token === env.RUN_TOKEN);
  const dryRun = liveRequested ? !liveAllowed : true;
  const run = await executeRun({
    runKey: nowRunKey("api"),
    dryRun,
    trigger: "api",
    author: parsed.data.author,
    demoPost,
    force: parsed.data.force,
    backfill: parsed.data.backfill,
  });

  return json(200, {
    run,
    liveRequestDenied: liveRequested && !liveAllowed,
    demoPostDryRunForced: Boolean(demoPost && parsed.data.dryRun === false && dryRun),
  });
}

async function getRunResponse(path: string): Promise<HttpResponse> {
  const runKey = decodeURIComponent(path.slice("/runs/".length));
  if (!runKey) return json(400, { error: "missing-run-key" });

  const env = await loadRuntimeEnv();
  const runtime = await buildRuntimeDeps(env, {
    runKey: "get-run",
    dryRun: true,
    onWarn: (message) => logger.warn(message),
  });
  const run = await runtime.stateStore.getRun(runKey);
  await runtime.mcpCaller.close();
  if (!run) return json(404, { error: "run-not-found", runKey });
  return json(200, { run });
}

async function handleHttp(event: HttpEvent): Promise<HttpResponse> {
  const method = methodOf(event);
  const path = pathOf(event);

  if (method === "OPTIONS") return empty();
  if (method === "GET" && path === "/") return html(200, renderDashboardHtml());
  if (method === "GET" && path === "/status") return statusResponse();
  if (method === "POST" && path === "/run") return runResponse(event);
  if (method === "GET" && path.startsWith("/runs/")) return getRunResponse(path);

  return json(404, { error: "not-found", method, path });
}

export async function handler(event: unknown, context: Context): Promise<HttpResponse> {
  logger.addContext(context);
  const segment = startSegment();

  try {
    if (isHttpEvent(event)) {
      logger.info("HTTP request received.", {
        method: methodOf(event),
        path: pathOf(event),
        headers: Object.keys(stringHeaders(event.headers)),
      });
      return await handleHttp(event);
    }

    if (isScheduleEvent(event)) {
      const env = await loadRuntimeEnv();
      const run = await executeRun({
        runKey: nowRunKey("schedule"),
        dryRun: !env.ALLOW_LIVE,
        trigger: "schedule",
      });
      return json(200, { run });
    }

    return json(400, { error: "unsupported-event" });
  } catch (error) {
    segment?.addError(error instanceof Error ? error : new Error(errorMessage(error)));
    logger.error("Handler failed.", { error: errorMessage(error) });
    metrics.addMetric("PostsFailed", MetricUnit.Count, 1);
    return json(500, { error: "handler-failed", message: errorMessage(error) });
  } finally {
    segment?.close();
    metrics.publishStoredMetrics();
  }
}
