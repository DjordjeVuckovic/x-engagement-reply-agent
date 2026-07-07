# X Engagement Reply Agent — Agent Guidance

Standalone agent that polls a watchlist of X authors, matches new posts against the Soofi article corpus via the hosted investors-mcp, drafts prompt-driven replies with an LLM, and files Asana approval tasks. Humans approve and post; the agent never posts to X.

## Hard rules

- Article retrieval goes through the hosted investors-mcp read tools only: `queryInvestorContent` / `listInvestorContent` at `https://investors-mcp.vercel.app/mcp`. No direct vector-store, blob, or database access. Never call write tools (`addInvestorParagraph`) — not even in tests.
- All operational config lives in version-controlled files; no admin UI, no DB settings. Reply prompts are one Markdown file per slot; adding/removing/reordering slots is a file change only (≥6 slots supported).
- Dry-run executes the full pipeline with zero side effects (no state writes, no Asana tasks). Public and demo surfaces default to dry-run.
- Secrets via env only; never logged, never committed. Missing credentials degrade to dry-run + fixtures, never to errors.
- The agent deploys to a public hosted URL with a dashboard (config, run trigger, matches, drafts, task results); no feature is done until it works there.
- Reuse before rebuilding. Official `@modelcontextprotocol/sdk` for MCP, published elephant-xyz/soofi packages where they fit, and the investors-mcp reference for pipeline logic — port its threshold/cursor/dedupe/note-building semantics rather than inventing parallel ones. Never duplicate logic that already exists; import or port it, with a source pointer.

## Pipeline contract (behavioral reference: `prismteam-ai/investors-mcp`, `app/api/automation/monitor-x/route.ts`)

- **Polling:** per-handle last-seen status-id cursors; batch rotation `authors[(cursor + i) % n]`, cursor advances only past processed authors. First sighting of a handle bootstraps the cursor without processing. Cap new posts per author per run; defer the rest.
- **Referenced posts:** replies/quotes by watched authors pull the referenced original (X API v2 `GET /2/tweets` with `referenced_tweets` expansions); originals from non-watched authors are task-only, attributed to the watcher.
- **Dedupe:** by source URI and status id across runs; Asana creation deduped against prior tasks; the corpus author's own posts are excluded.
- **Matching:** `queryInvestorContent` with full post text, `author: "Soofi Safavi"`, `contentType: "article"`, `segmentType: "article_full"`; clamp `topK` to the schema max of 20. Two gates on raw scores: `asanaTaskSimilarityThreshold` (parent task; 0 = disabled) and `articleSimilarityThreshold` (per-article subtasks; default 0.7).
- **Drafting:** one draft per qualified article × prompt file. Grounded in the article, quotes a phrase from it, respects `prompts/constraints.md` (≤280 chars), ends with a question unless the prompt overrides. Output: prompt label, prompt text, draft, whyRecommended.
- **Asana:** parent task per qualifying post (source URI, thresholds, top matches with scores) + one approval subtask per article × prompt with the draft and a compose link `https://twitter.com/intent/tweet?in_reply_to=<statusId>&text=<draft>`. Threshold met + threshold-assignee configured → assign + due date today.
- **Runs:** structured summaries (authors polled, posts fetched/new/deferred, per-post outcome + reason, tasks created) persisted as run history.

## Config surface

```
config/watchlist.yaml         # author, handle, company, aliases, active
config/settings.yaml          # poll interval, batch size, max posts/author, topK, thresholds, modelId
prompts/system.md
prompts/constraints.md
prompts/replies/NN-<slug>.md  # one slot per file, ordered by filename
```

All YAML/env Zod-validated at load. Reference shapes: `examples/reference/`.

## Stack

- Turborepo + pnpm workspaces: `packages/core` (pure-TS domain — polling, matching, drafting, tasking), `apps/agent-handler` (Lambda entry; one handler serves both the JSON API and a server-rendered public dashboard — config, prompt slots, run trigger, run history, matches, drafts, task results), `packages/shared` (Zod config schemas, contracts).
- AWS `us-east-2`, CDK is the only IaC (`cdk deploy`; every resource tagged `project_name`): EventBridge Scheduler → pipeline Lambda, exposed via a public Lambda Function URL (`GET /` dashboard, `GET /status`, `POST /run`, `GET /runs/:runKey`), DynamoDB single-table state (cursors, dedupe keys, run summaries), Secrets Manager for X/Asana/Bedrock/LangSmith credentials, SQS DLQ on the scheduled target with one self-resolving CloudWatch alarm.
- TypeScript ESM, strict; no `any`/`as any`. Zod for config and structured LLM outputs.
- No hardcoded values. Configuration hierarchy: operational behavior (watchlist, thresholds, prompts, model id) → versioned config files; deploy/environment tunables (timeouts, budgets, caps, endpoints, queue/table names) → Zod-validated env with documented defaults in `.env.example`; credentials → env/Secrets Manager only, never in code or logs. Risky paths ship behind feature flags defaulting to safe (live mode is armed by explicit env + `RUN_TOKEN`; everything else defaults to dry-run).
- LLM calls only through the Vercel AI SDK (`ai` + `@ai-sdk/amazon-bedrock`); direct provider SDKs are forbidden. Prompt caching is not yet wired (tracked as pending in README). `BEDROCK_ASSUME_ROLE_ARN` (+ `BEDROCK_ASSUME_ROLE_EXTERNAL_ID`, `BEDROCK_REGION`) supports invoking Bedrock cross-account when the home account's quota is exhausted; unset, behavior is unchanged. When `LANGSMITH_TRACING=true` and `LANGSMITH_API_KEY` are set, every generation is traced to LangSmith via AI SDK 7's `registerTelemetry` (`apps/agent-handler/src/observability/langsmith.ts`), flushed before the Lambda returns, and the run name surfaces as `traceId` in run output; without a key, generation is unaffected and `traceId` is omitted (never fabricated).
- Powertools Logger/Tracer/Metrics on every Lambda (no `console.log`); business metrics `PostsProcessed`, `PostsFailed`, `TasksCreated`, `ProcessingDuration`.
- MCP client speaks streamable HTTP JSON-RPC; handle both plain-JSON and SSE `event: message` response bodies.
- Single-author/single-post modes for isolated testing; in-memory state only in tests.
- Vitest colocated `*.test.ts`; `aws-sdk-client-mock` for AWS; mocked X/Asana adapters; one opt-in live-MCP smoke test. Prettier + ESLint.

## Testing

- No flaky tests — deterministic by construction. Inject clocks (fake timers for cursors/backfill windows/due dates), no unseeded randomness, mock every I/O boundary (`aws-sdk-client-mock` for AWS, AI SDK mock provider for drafting, fixture drivers for X and Asana).
- No sleeps, no wall-clock or duration assertions, no order-dependent tests; every test builds its own fresh state (fresh `MemoryStateStore` per test).
- Assert exact behavior and values (cursor positions, skip reasons, note contents). Never assert counts/sizes of variable data (live feeds, LLM output length).
- Network-touching tests (live MCP smoke, live scrape) are opt-in behind env flags (`RUN_LIVE_MCP=1`) and excluded from CI.

## Verification

1. `pnpm test`, `pnpm lint`, `pnpm typecheck`.
2. Dry-run against a real author returns live MCP scores and drafts, writes nothing.
3. Threshold pass and fail paths both behave; prompt-file edits change output on the next run without code changes.
4. Grep the diff for forbidden access (vector/blob clients, MCP write calls).
5. Exercise the change on the deployed runtime, not localhost.

## Commits

Conventional commits, lowercase subjects (`feat:`, `fix:`, `docs:`, `chore:`).

## References

- `README.md` — product requirements, MCP usage rules, candidate dependencies.
- `docs/reference-architecture.md`, `examples/reference/`.
- Reference implementation: `prismteam-ai/investors-mcp` (`app/api/automation/monitor-x/route.ts`, `lib/automation/monitor-settings.ts`).
- Engineering baseline: `soofi-xyz/soofi-xyz-team-kit` → `skills/apply-engineering-guidelines/`, `skills/build-ai-agents/`.
