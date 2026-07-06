import type { Context } from "aws-lambda";
import { Logger } from "@aws-lambda-powertools/logger";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import { Tracer } from "@aws-lambda-powertools/tracer";
import { loadConfig, runPipeline } from "@chatot/core";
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
import { buildRuntimeDeps } from "./runtime/deps.js";

const SERVICE_NAME = "chatot-agent";
const logger = new Logger({ serviceName: SERVICE_NAME });
const tracer = new Tracer({ serviceName: SERVICE_NAME });
const metrics = new Metrics({ namespace: "ChatotAgent", serviceName: SERVICE_NAME });

const RunRequestSchema = z.object({
  author: z.string().trim().min(1).optional(),
  backfill: z.boolean().optional(),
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

async function executeRun(input: {
  readonly runKey: string;
  readonly dryRun: boolean;
  readonly trigger: "api" | "schedule";
  readonly author?: string;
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
  const runs = await runtime.stateStore.listRuns(10);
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
  const liveRequested = parsed.data.dryRun === false;
  const liveAllowed = Boolean(env.ALLOW_LIVE && env.RUN_TOKEN && token === env.RUN_TOKEN);
  const dryRun = liveRequested ? !liveAllowed : true;
  const run = await executeRun({
    runKey: nowRunKey("api"),
    dryRun,
    trigger: "api",
    author: parsed.data.author,
    force: parsed.data.force,
    backfill: parsed.data.backfill,
  });

  return json(200, {
    run,
    liveRequestDenied: liveRequested && !liveAllowed,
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
  const segment = tracer.getSegment()?.addNewSubsegment("chatot-handler");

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
