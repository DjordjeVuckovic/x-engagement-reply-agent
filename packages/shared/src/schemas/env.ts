import { z } from "zod";
import { asString } from "./clamp.js";

/** Parse common truthy/falsey env strings; undefined/empty → the default. */
const envBool = (fallback: boolean) =>
  z.preprocess((v) => {
    const t = asString(v).trim().toLowerCase();
    if (t === "") return fallback;
    if (["1", "true", "yes", "y", "on"].includes(t)) return true;
    if (["0", "false", "no", "n", "off"].includes(t)) return false;
    return fallback;
  }, z.boolean());

const envInt = (fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  z.preprocess((v) => {
    const n = Number.parseInt(asString(v), 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }, z.number().int());

const optionalStr = z.preprocess((v) => {
  const text = asString(v).trim();
  return text === "" ? undefined : text;
}, z.string().optional());

/**
 * Deploy/environment configuration. Operational behavior (watchlist, thresholds,
 * prompts, model id) lives in versioned config files, NOT here. Secrets have no
 * default; their absence degrades the agent to dry-run + fixtures, never errors.
 * See .env.example for documentation of every field.
 */
export const EnvSchema = z.object({
  // Runtime safety
  ALLOW_LIVE: envBool(false),
  RUN_TOKEN: optionalStr,
  RUN_BUDGET_MS: envInt(120_000, 1_000, 900_000),
  STAGE_TIMEOUT_MS: envInt(30_000, 1_000, 600_000),

  // Config locations
  CONFIG_DIR: z.string().default("./config"),
  PROMPTS_DIR: z.string().default("./prompts"),

  // investors-mcp (article matching)
  INVESTORS_MCP_URL: z.string().url().default("https://investors-mcp.vercel.app/mcp"),
  INVESTORS_MCP_BEARER: optionalStr,
  MCP_TIMEOUT_MS: envInt(30_000, 1_000, 120_000),
  MCP_MAX_TOPK: envInt(20, 1, 20),

  // X polling
  X_SOURCE: z.enum(["api", "scraper", "fixture"]).default("fixture"),
  X_BEARER_TOKEN: optionalStr,
  X_API_BASE_URL: z.string().url().default("https://api.twitter.com"),
  X_FIXTURE_DIR: z.string().default("./fixtures/x"),
  // jina.ai reader base for the credential-free scraper (proxies x.com pages).
  X_SCRAPER_JINA_BASE: z.string().url().default("https://r.jina.ai"),
  X_MAX_NEW_POSTS_PER_AUTHOR: envInt(5, 1, 100),
  X_BACKFILL_WINDOW_HOURS: envInt(8, 0, 720),
  X_REFERENCED_DEPTH_CAP: envInt(2, 0, 5),
  X_REFERENCED_TOTAL_CAP: envInt(50, 0, 500),

  // LLM (Amazon Bedrock via Vercel AI SDK)
  AWS_REGION: z.string().default("us-east-2"),
  DRAFT_MODE: z.enum(["bedrock", "template"]).default("bedrock"),
  // Cross-account Bedrock invocation: unset (default) calls Bedrock in
  // AWS_REGION with the ambient credential chain. Set BEDROCK_ASSUME_ROLE_ARN
  // to have that ambient identity assume a role in another account and call
  // Bedrock in BEDROCK_REGION instead — for when the home account has no
  // on-demand Bedrock quota left.
  BEDROCK_ASSUME_ROLE_ARN: optionalStr,
  BEDROCK_ASSUME_ROLE_EXTERNAL_ID: optionalStr,
  BEDROCK_REGION: optionalStr,

  // LangSmith tracing
  LANGSMITH_TRACING: envBool(false),
  LANGSMITH_API_KEY: optionalStr,
  LANGSMITH_PROJECT: z.string().default("chatot-agent"),
  LANGSMITH_ENDPOINT: z.string().url().default("https://api.smith.langchain.com"),

  // Asana
  ASANA_BASE_URL: z.string().url().default("https://app.asana.com/api/1.0"),
  ASANA_PAT: optionalStr,
  ASANA_WORKSPACE_GID: optionalStr,
  ASANA_PROJECT_GID: optionalStr,
  ASANA_SECTION_GID: optionalStr,
  ASANA_DEFAULT_ASSIGNEE_GID: optionalStr,
  ASANA_THRESHOLD_ASSIGNEE_GID: optionalStr,
  ASANA_TASK_SIMILARITY_FIELD_GID: optionalStr,
  ASANA_SUBTASK_SIMILARITY_FIELD_GID: optionalStr,

  // State store
  STATE_STORE: z.enum(["memory", "file", "dynamodb"]).default("memory"),
  STATE_DIR: z.string().default("./.state"),
  DYNAMODB_TABLE_NAME: optionalStr,
});

export type Env = z.infer<typeof EnvSchema>;
