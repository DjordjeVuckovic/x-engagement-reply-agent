# chatot-agent — X Engagement Reply Agent

Monitors a watchlist of X authors, matches each new post against Soofi Safavi's
article corpus via the hosted **investors-mcp**, drafts prompt-driven reply
suggestions with an LLM, and files **Asana approval tasks** for a human to review
and post. Humans approve and post — the agent never posts to X.

All operational behaviour — watched authors, thresholds, prompts, tones, model —
lives in **version-controlled files**, not an admin UI or database. Evolve the
agent by editing files and redeploying.

> The original assignment brief is preserved verbatim in [ASSIGNMENT.md](./ASSIGNMENT.md).
> Step-by-step operator guide (verify, run, demo, deploy, troubleshoot): [RUNBOOK.md](./RUNBOOK.md).

## Live runtime

**https://34yx6kcbo3txmlb3goqadebgte0khoib.lambda-url.us-east-2.on.aws/** — hosted on AWS Lambda Function URL, public, no login, no setup. Also see `GET /status` and `GET /runs/:runKey`.

## Pipeline

```
schedule / POST /run
  → load config + prompts (files)          config/*.yaml, prompts/**
  → acquire run lock, poll-interval gate    (live runs only)
  → select author batch (cursor rotation)
  → per author: fetch posts, detect new     x/detect.ts
      → enrich referenced originals          x/referenced.ts
  → per post:
      exclude corpus author · dedupe
      → match vs Soofi articles (MCP)        mcp/matcher.ts  (read-only)
      → gate on similarity thresholds        mcp/thresholds.ts
      → draft one reply per prompt file      draft/ (Bedrock via AI SDK)
      → render Asana parent + approval subtasks  asana/
      → publish (live) or render offline (dry-run)
  → persist cursors + dedupe keys + run summary   state/
```

Everything the run produces — match scores, drafts, would-be/created Asana tasks,
compose links, thresholds, skip reasons, trace refs — is a first-class field on
the structured **run summary** (the surface the dashboard renders).

## Status

The framework-free **domain core is complete, tested, and validated end to end**:

- **178 tests** (Vitest), `lint` + `typecheck` clean, ~91% statement coverage.
- The credential-free path is **live-validated**: real posts scraped from x.com →
  real Soofi matches from the live MCP → grounded drafts → rendered Asana tasks
  with working X compose links (`pnpm run:local --fixture`).

Deploy phase now has a lean CDK-backed slice: one Lambda serving both the
dashboard and API through a public Function URL, DynamoDB state table,
EventBridge Scheduler, DLQ, and self-resolving DLQ alarm. LangSmith tracing is
wired for real (see below) and cross-account Bedrock invocation is supported
via `BEDROCK_ASSUME_ROLE_ARN`. Pending before submission: hosted deploy smoke,
live Asana sandbox credentials, Bedrock prompt-cache wrapper, and an
Amplify/Next dashboard if strict stack conformance is required.

## Repository layout

```
packages/shared   Zod config schemas + the run-summary/domain contract (pure)
packages/core     framework-free domain:
  config/         file-managed settings, watchlist, and prompt loaders
  mcp/            investors-mcp article-matching client (read-only allowlist)
  x/              polling, detection, state; scraper + X-API + fixture drivers
  draft/          LLM reply drafting via the Vercel AI SDK (Bedrock)
  asana/          parent + approval-subtask rendering, offline + live sinks
  pipeline/       the run orchestrator + injected dependencies
scripts/          mcp-probe + run-local (local pipeline runner)
infra/            CDK app (Lambda Function URL, DynamoDB, scheduler, DLQ alarm)
config/, prompts/ the version-controlled operational config
```

### Kit conformance & deviations

Built to the repo's `AGENTS.md` (a scheduled, write-only cron pipeline: EventBridge
Scheduler → Lambda, DynamoDB state, Bedrock via the Vercel AI SDK, LangSmith
tracing, Powertools). This is intentionally **not** the `ash`/`build-ai-agents`
Chat-SDK reactive-chatbot shape — that pattern (webhook ingress + AgentCore
conversation memory) does not apply to a poll-driven agent that only writes Asana
tasks. The transferable mandates are kept; Chat-SDK ingress is not.

## Configuration (file-managed)

### `config/settings.yaml`

| Field | Bounds | Shipped | Purpose |
|---|---|---|---|
| `paused` | bool | `false` | Whole-agent kill switch (scheduled runs skip). |
| `pollIntervalMinutes` | 1–1440 | 15 | Minimum minutes between scheduled runs. |
| `defaultBatchSize` | 1–20 | 5 | Authors processed per run (cursor rotation). |
| `defaultMaxPostsPerAuthor` | 1–100 | 20 | Posts fetched per author. |
| `defaultTopK` | 1–20 | 20 | MCP `topK` (README says 40 — clamped to 20). |
| `asanaTaskSimilarityThreshold` | 0–1 | 0 | Parent-task gate on best raw score (0 = off). |
| `articleSimilarityThreshold` | 0–1 | 0.7 | Per-article subtask gate on raw score. |
| `modelId` | ≤120 chars | Claude Sonnet 4.5 (Bedrock) | Drafting model / inference profile. |

Out-of-range values are clamped, not rejected (mirrors the reference).

### `config/watchlist.yaml`

`author`, `handle`, `company`, `aliases{handles,authors}`, `active`, and
`excludeFromTasking` (the corpus author is polled and matched but never tasked).

### `prompts/`

- `system.md` — the drafting system prompt (Soofi voice).
- `constraints.md` — global response constraints, one per line.
- `replies/NN-<slug>.md` — one reply slot per file, ordered by filename.
  Optional YAML frontmatter: `label`, `endWithQuestion: false`.

**Add / remove / reorder reply slots by editing files only** — no code change, no
migration. ≥6 slots supported. Edit a prompt's tone and the next run's draft
changes.

### Environment

Deploy/environment tunables (endpoints, caps, budgets, timeouts) and secrets live
in env — see [`.env.example`](./.env.example) for every variable with defaults.
Missing credentials degrade to dry-run + fixtures, never errors.

| Credential | Used for | Notes |
|---|---|---|
| — (none) | Article matching | investors-mcp read tools are open; no token needed. |
| `X_BEARER_TOKEN` | Live X polling | Optional. Without it, the credential-free scraper is used. |
| `ASANA_PAT` + `ASANA_WORKSPACE_GID` + `ASANA_PROJECT_GID` | Creating Asana tasks | Without them, tasks render offline (dry-run). |
| AWS creds + `AWS_REGION` | Bedrock drafting | Required for real LLM drafts. Set `BEDROCK_ASSUME_ROLE_ARN` (+ optional `BEDROCK_ASSUME_ROLE_EXTERNAL_ID`, `BEDROCK_REGION`) to invoke Bedrock in a different account when the home account's quota is exhausted. |
| `LANGSMITH_TRACING=true` + `LANGSMITH_API_KEY` + `LANGSMITH_PROJECT` | LLM run tracing | Optional; both `LANGSMITH_TRACING` and the key must be set to enable observable traces. |

## Running locally

```bash
pnpm install
pnpm check                 # format:check + lint + typecheck + test (178 tests)

# Exercise the full pipeline against REAL services, dry-run, zero credentials:
X_SOURCE=scraper pnpm run:local -- --author=balajis            # live scrape + live MCP
pnpm run:local -- --author=balajis --fixture                   # offline, over a captured page
pnpm run:local -- --author=balajis --fixture --bedrock         # real LLM drafts (needs AWS)
pnpm serve:local                                               # dashboard/API at http://localhost:3000
```

`run:local` uses the real jina scraper for posts, the live investors-mcp for
matching, a deterministic template draft client (or Bedrock with `--bedrock`), and
the offline Asana sink — printing the structured run summary (matches, scores,
would-be tasks, compose links).

## Operations

- **Dry-run** (default everywhere public): full pipeline, live MCP scores and
  drafts, **zero side effects** — no state writes, no Asana tasks.
- **Single author**: `--author=<name|handle>` for isolated testing.
- **Backfill**: dry-run and single-author replay recent posts (newest-first) so
  previews surface fresh matches instead of bootstrapping to empty.
- **Scheduled**: live runs respect the poll-interval gate and a distributed lock.

## Access boundary

Article retrieval goes **only** through the hosted investors-mcp read tools
(`queryInvestorContent`, `listInvestorContent`). `SdkMcpToolCaller` enforces a
hard allowlist — any other tool (e.g. the write tool `addInvestorParagraph`) throws
before a network call. No direct vector-store, blob, or database access anywhere.
LLM calls go only through the Vercel AI SDK — no direct provider SDKs.

## Known limitations

- **Credential-free scraper is rate-limited upstream.** `X_SOURCE=scraper` reads
  x.com through the public jina.ai reader; specific handles — including the
  corpus author `ssafavi` — may intermittently return HTTP 403 from jina.ai/x.com
  bot-detection or rate-limiting. This is expected and non-fatal: the per-author
  try/catch in `pipeline/run.ts` isolates the failure to that author and the run
  summary surfaces a specific "Scraper blocked (HTTP 403)…" warning rather than a
  bare HTTP code. Configure `X_BEARER_TOKEN` for reliable live polling via the X API.

## Demo scenarios

| Scenario | How it's exercised |
|---|---|
| Config from files, not a DB | Edit `config/*.yaml` / `prompts/**`; re-run shows the change. `origins` in the run summary reports which files were read. |
| Poll + process a new post end to end | `run:local --author=<h>`; a detected post flows through match → draft → task. |
| Visible similarity scores | Every post's `matches[]` carries raw + 1-100 scores, shown even when below threshold. |
| Above-threshold → multiple subtasks | A qualifying post yields one approval subtask per reply prompt (article × prompt). |
| Below-threshold → no subtasks | A post under the article threshold creates a parent with 0 subtasks (or is skipped when the task threshold gates it). |
| Referenced-post handling | A watched author's reply/quote pulls the referenced original, attributed to the watcher. |
| Edit prompt tone → changed draft | Edit a `replies/*.md`; the next run re-reads it (needs `--bedrock` for LLM tone). |
| Add a 6th prompt → extra subtask | Add `replies/06-*.md`; the next run drafts an extra slot with no code change. |
| Compose link | Each subtask carries `https://twitter.com/intent/tweet?in_reply_to=…&text=…`. |
| Threshold assignee + due-today | When articles qualify and a threshold assignee is configured, the parent is assigned and due today. |
| Dry-run, no side effects | Dry-run renders would-be tasks and persists nothing. |
| Traceable LLM runs | When `LANGSMITH_TRACING=true` and `LANGSMITH_API_KEY` are set, every drafting call is traced to LangSmith (AI SDK 7's `registerTelemetry` + `langsmith/experimental/vercel`, flushed before the Lambda returns); `traceId` — the LangSmith run name — surfaces on each tasked post. Without a key, drafting behaves identically and `traceId` is simply omitted (never a fabricated placeholder). |

## Local Dashboard

```bash
pnpm serve:local
```

Open `http://localhost:3000`. This invokes the same Lambda handler used in AWS,
but with local environment values. For local browser pipeline testing with real
public X scrape + live MCP scores but no AWS/Asana side effects, use:

```bash
STATE_STORE=memory X_SOURCE=scraper DRAFT_MODE=template pnpm serve:local
```

`POST /run` still defaults to dry-run, so it creates no Asana tasks and does not
advance live cursors. Use `pnpm run:local -- --author=balajis --fixture` for the
fastest terminal-only fixture check. `X_SOURCE=fixture pnpm serve:local` is useful
for loading the dashboard shell without network, but it will not have seeded
fixture posts.

The dashboard also supports a single-post dry-run fallback: paste post text plus
an optional X URL/handle when public scraping is rate-limited. The request is
forced to dry-run and still exercises MCP matching, drafting, thresholding,
Asana task rendering, and run history.

## Deployment

AWS `us-east-2`, CDK-only, optimized for assignment speed and cost: EventBridge
Scheduler → pipeline Lambda; the same Lambda exposes a public Function URL
(`GET /`, `POST /run`, `GET /status`, run history); DynamoDB single-table state;
Secrets Manager ARN support; SQS DLQ + a self-resolving alarm. The first operator
dashboard is served by the Lambda at `GET /` so the hosted runtime is immediately
browser-drivable; a dedicated Amplify/Next app remains the stricter follow-up.

## Testing

Deterministic by construction — injected clocks, mocked I/O boundaries (AWS SDK,
AI SDK mock provider, fixture X/Asana), and real captured fixtures for the MCP and
scraper parsers. Network-touching smokes (`RUN_LIVE_MCP=1`, `RUN_LIVE_SCRAPE=1`)
are opt-in and excluded from CI.
