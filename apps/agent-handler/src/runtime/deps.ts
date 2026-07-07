import {
  buildAsanaRouting,
  buildLimits,
  canPublishLive,
  createBedrockDraftClient,
  createInvestorsMcpCaller,
  LiveAsanaSink,
  loadConfig,
  MemoryStateStore,
  nodeConfigSource,
  OfflineAsanaSink,
  selectXSource,
  systemClock,
  TemplateDraftClient,
  type ConfigSource,
  type McpToolCaller,
  type PipelineDeps,
  type StateStore,
} from "@chatot/core";
import type { Env } from "@chatot/shared";
import { ensureLangSmithTracing, isLangSmithTracingActive } from "../observability/langsmith.js";
import { DynamoStateStore } from "../state/dynamodb.js";

let memoryStore: MemoryStateStore | null = null;
let dynamoStore: DynamoStateStore | null = null;

function stateStoreFor(env: Env): StateStore {
  if (env.STATE_STORE === "dynamodb" && env.DYNAMODB_TABLE_NAME) {
    dynamoStore ??= new DynamoStateStore(env.DYNAMODB_TABLE_NAME);
    return dynamoStore;
  }

  memoryStore ??= new MemoryStateStore();
  return memoryStore;
}

export type RuntimeDeps = {
  readonly configSource: ConfigSource;
  readonly stateStore: StateStore;
  readonly mcpCaller: McpToolCaller;
  readonly deps: PipelineDeps;
};

export async function buildRuntimeDeps(
  env: Env,
  input: {
    readonly runKey: string;
    readonly dryRun: boolean;
    readonly onWarn?: (message: string) => void;
  }
): Promise<RuntimeDeps> {
  ensureLangSmithTracing(env);
  const configSource = nodeConfigSource(env.CONFIG_DIR, env.PROMPTS_DIR);
  const config = await loadConfig(configSource);
  const routing = buildAsanaRouting(env);
  const liveAsanaEnabled = !input.dryRun && canPublishLive(routing);
  const stateStore = stateStoreFor(env);
  const mcpCaller = createInvestorsMcpCaller(env);

  const deps: PipelineDeps = {
    configSource,
    stateStore,
    mcpCaller,
    xSource: selectXSource(env, input.onWarn),
    draftClient:
      env.DRAFT_MODE === "template"
        ? new TemplateDraftClient()
        : createBedrockDraftClient(env, config.settings.modelId),
    asanaSink: liveAsanaEnabled
      ? new LiveAsanaSink(routing)
      : new OfflineAsanaSink(input.dryRun ? "dry-run" : "asana-not-configured"),
    routing,
    clock: systemClock,
    limits: buildLimits(env),
    mcpEndpoint: env.INVESTORS_MCP_URL,
    lockOwner: input.runKey,
    tracingEnabled: isLangSmithTracingActive(env),
  };

  return { configSource, stateStore, mcpCaller, deps };
}
