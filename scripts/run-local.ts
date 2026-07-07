/**
 * Local pipeline runner — exercises the full engagement pipeline against REAL
 * services with zero credentials: the jina scraper for X posts, the hosted
 * investors-mcp for article matching, a deterministic template draft client, and
 * the offline Asana sink. Dry-run only (no side effects).
 *
 *   node --import tsx scripts/run-local.ts --author=balajis --max=5
 *   BEDROCK live drafts: set ALLOW_LIVE=1 + AWS creds and pass --bedrock
 */
import { readFileSync } from "node:fs";
import {
  buildAsanaRouting,
  buildLimits,
  createBedrockDraftClient,
  FixtureXSource,
  loadEnv,
  MemoryStateStore,
  nodeConfigSource,
  OfflineAsanaSink,
  parseJinaProfile,
  runPipeline,
  SdkMcpToolCaller,
  selectXSource,
  systemClock,
  TemplateDraftClient,
  type DraftLlmClient,
  type PipelineDeps,
  type XSource,
} from "@chatot/core";
import { DEFAULT_MODEL_ID, type RunSummary } from "@chatot/shared";

const FIXTURE_PATH = "packages/core/src/x/drivers/__fixtures__/jina-x-balajis.md";

/** Build an X source seeded with the real captured jina posts (offline demo). */
function fixtureXSource(): XSource {
  const posts = parseJinaProfile(readFileSync(FIXTURE_PATH, "utf8"), "balajis");
  return new FixtureXSource({ postsByHandle: { balajis: posts } });
}

function arg(name: string, fallback = ""): string {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

function printSummary(summary: RunSummary): void {
  const line = "=".repeat(72);
  console.log(`\n${line}\nRUN ${summary.runKey}  (${summary.dryRun ? "DRY-RUN" : "LIVE"})`);
  console.log(
    `authors=${summary.totals.authorsPolled} fetched=${summary.totals.postsFetched} ` +
      `new=${summary.totals.newPosts} tasked=${summary.totals.tasked} ` +
      `skipped=${summary.totals.skipped} failed=${summary.totals.failed} ` +
      `subtasks=${summary.totals.subtasksRendered}`
  );
  console.log(line);

  for (const post of summary.posts) {
    console.log(
      `\n▸ @${post.authorHandle}  [${post.status}${post.reason ? `: ${post.reason}` : ""}]`
    );
    console.log(`  ${post.sourceUri}`);
    console.log(`  text: ${post.header}`);
    console.log(`  best match: ${post.bestRawScore ?? "none"}`);
    for (const m of post.matches) {
      console.log(`    · ${m.rawScore.toFixed(4)} [${m.score}] ${m.title}`);
    }
    if (post.asana) {
      const t = post.asana.rendered;
      console.log(`  would-be Asana task: "${t.name}"  (${t.subtasks.length} approval subtasks)`);
      const first = t.subtasks[0];
      if (first?.composeUrl) console.log(`    first draft: ${first.draftText}`);
      if (first?.composeUrl) console.log(`    compose: ${first.composeUrl}`);
    }
  }
  if (summary.warnings.length > 0) {
    console.log(`\nwarnings:\n${summary.warnings.map((w) => `  - ${w}`).join("\n")}`);
  }
}

async function main(): Promise<void> {
  const env = loadEnv(process.env);
  const author = arg("author");
  const useBedrock = flag("bedrock");

  const mcpCaller = new SdkMcpToolCaller({
    endpoint: env.INVESTORS_MCP_URL,
    bearer: env.INVESTORS_MCP_BEARER,
    timeoutMs: env.MCP_TIMEOUT_MS,
  });
  const warnings: string[] = [];
  const draftClient: DraftLlmClient = useBedrock
    ? createBedrockDraftClient(env, DEFAULT_MODEL_ID)
    : new TemplateDraftClient();

  const deps: PipelineDeps = {
    configSource: nodeConfigSource(env.CONFIG_DIR, env.PROMPTS_DIR),
    stateStore: new MemoryStateStore(),
    mcpCaller,
    xSource: flag("fixture") ? fixtureXSource() : selectXSource(env, (m) => warnings.push(m)),
    draftClient,
    asanaSink: new OfflineAsanaSink("dry-run"),
    routing: buildAsanaRouting(env),
    clock: systemClock,
    limits: buildLimits(env),
    mcpEndpoint: env.INVESTORS_MCP_URL,
    lockOwner: "local-cli",
    // This CLI never registers the LangSmith telemetry integration (that only
    // happens in the Lambda entry point), so nothing is ever actually traced
    // here regardless of env vars.
    tracingEnabled: false,
  };

  console.log(
    `Running pipeline (dry-run) — X source: ${env.X_SOURCE}, drafts: ${useBedrock ? "bedrock" : "template"}` +
      `${author ? `, author: ${author}` : ""}`
  );
  try {
    const summary = await runPipeline(deps, {
      dryRun: true,
      author: author || undefined,
      trigger: "cli",
      runKey: `local-${new Date().toISOString()}`,
    });
    printSummary(summary);
    if (flag("json")) console.log(`\n${JSON.stringify(summary, null, 2)}`);
  } finally {
    await mcpCaller.close();
  }
}

main().catch((error) => {
  console.error("run-local failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
