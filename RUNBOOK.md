# chatot-agent — Runbook

Operational guide: verify, run, demo, configure, deploy, and troubleshoot the X
Engagement Reply Agent. All commands run from the repo root unless noted.

- Product overview & architecture: [README.md](./README.md)
- Original assignment brief: [ASSIGNMENT.md](./ASSIGNMENT.md)

---

## 0. Quick start (≈2 min, zero credentials)

```bash
cd x-engagement-reply-agent
pnpm install                                   # node 22+, pnpm 10
pnpm test                                      # 178 tests pass (2 live smokes skipped)
pnpm run:local -- --author=balajis --fixture   # full pipeline on real data, dry-run
```

The last command scrapes-from-a-captured-page + hits the **live** investors-mcp and
prints per-post match scores and would-be Asana tasks. No API keys required.

---

## 1. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | ≥ 22 | `.nvmrc` pins 22. |
| pnpm | 10.x | `corepack enable` or `npm i -g pnpm`. |
| (optional) AWS creds | — | Only for `--bedrock` real LLM drafts. |
| (optional) Asana PAT | — | Only for live task creation (deploy phase). |

No credentials are needed for the core, tests, or the local runner.

---

## 2. Verify the build

```bash
pnpm install
pnpm check          # format:check + lint + typecheck + test  (exactly what CI runs)

# or individually:
pnpm lint
pnpm typecheck
pnpm test
pnpm test:coverage  # ~91% statements
```

Expected: `pnpm check` exits 0; `Tests  178 passed | 2 skipped`.

---

## 3. Run the pipeline locally

`scripts/run-local.ts` (aliased `pnpm run:local`) wires the real jina scraper +
live investors-mcp + a draft client + the offline Asana sink, and runs a **dry-run**
(no side effects). Flags:

| Flag | Effect |
|---|---|
| `--author=<name\|handle>` | Scope to one watched author. |
| `--fixture` | Use a real **captured** x.com page (offline, rate-limit-proof). |
| `--bedrock` | Use Amazon Bedrock for real LLM drafts (needs AWS creds). |
| `--json` | Also print the full run-summary JSON. |
| env `X_SOURCE=scraper` | Live-scrape x.com instead of fixtures. |

```bash
# Recommended (reliable, real MCP scores over a real captured page):
pnpm run:local -- --author=balajis --fixture

# Live scrape (credential-free, but jina rate-limits):
X_SOURCE=scraper pnpm run:local -- --author=balajis

# Full JSON run summary:
pnpm run:local -- --author=balajis --fixture --json

# Local browser dashboard/API, same Lambda handler as deployed.
# Uses public scraping + live MCP, but no AWS/Asana side effects:
STATE_STORE=memory X_SOURCE=scraper DRAFT_MODE=template pnpm serve:local
```

Output per post: source URI, text, **best raw + 1-100 match scores**, status
(`tasked` / `skipped: <reason>`), and the would-be Asana parent task + subtask
count (with the first draft + compose link when subtasks exist).

If public X scraping is blocked during a hosted demo, use the dashboard's
single-post fields or call `POST /run` with a `demoPost` payload. This still runs
the same MCP matching, drafting, threshold, Asana rendering, and run-summary path,
but the server forces the request to dry-run:

```bash
curl -sS -X POST "$RUNTIME_URL/run" \
  -H 'content-type: application/json' \
  -d '{"author":"balajis","demoPost":{"text":"Property records become more useful when ownership, permits, and business activity can be verified together.","sourceUri":"https://x.com/example/status/1234567890","authorHandle":"example"}}'
```

---

## 4. Demo scenarios — reproduce each one locally

> The default watchlist (balajis / naval / pmarca) posts general tech, which
> scores ~0.6–0.66 vs Soofi's **property-data** corpus — below the 0.7 article
> threshold, so parent tasks render with **0 subtasks** by default. Lower the
> threshold (below) to exercise the drafting + compose-link path.

**A. Config comes from files (not a DB/UI)**
```bash
# The run summary echoes the EFFECTIVE settings it loaded from config/settings.yaml.
pnpm run:local -- --author=balajis --fixture --json | grep -A9 '"settings"'
# Now edit config/settings.yaml (e.g. articleSimilarityThreshold) and re-run — the
# echoed value changes, proving behavior is file-driven, not from a DB/UI.
```

**B. Poll + process a post end to end + visible similarity scores**
```bash
pnpm run:local -- --author=balajis --fixture   # each post shows raw + 1-100 scores
```

**C. Above-threshold → multiple approval subtasks (one per prompt file)**
```bash
# temporarily set config/settings.yaml:  articleSimilarityThreshold: 0.5
pnpm run:local -- --author=balajis --fixture
# → qualifying articles yield N subtasks (N = reply prompt files); revert to 0.7 after
```

**D. Below-threshold → no subtasks**
```bash
# with the default 0.7, balajis posts are tasked with 0 subtasks (below-article-threshold)
pnpm run:local -- --author=balajis --fixture
```

**E. Add a 6th reply prompt → extra subtask (no code change)**
```bash
printf -- '---\nlabel: Contrarian Question\n---\nRespectfully take the contrarian angle grounded in the article, then ask one sharp question.\n' \
  > prompts/replies/06-contrarian-question.md
# (with threshold at 0.5) re-run → one extra subtask per matched article
pnpm run:local -- --author=balajis --fixture
rm prompts/replies/06-contrarian-question.md   # clean up
```

**F. Edit a prompt's tone → changed draft**
```bash
# edit any prompts/replies/*.md, then re-run. Tone changes are visible with real LLM:
AWS_REGION=us-east-2 pnpm run:local -- --author=balajis --fixture --bedrock
```

**G. X compose link**
```bash
# with subtasks present (threshold 0.5), the output shows:
#   compose: https://twitter.com/intent/tweet?in_reply_to=<id>&text=<url-encoded draft>
# paste it into a browser to preview the reply composer.
```

**H. Dry-run, zero side effects** — every local run is dry-run: it renders would-be
tasks and writes nothing (no Asana calls, no state persisted). Verified by
`packages/core/src/pipeline/run.test.ts` ("zero side effects").

**I. Referenced-post handling** — a watched author's reply/quote pulls the
referenced original, attributed to the watcher. Proven by
`packages/core/src/x/referenced.test.ts`; live reproduction uses the X API
(`postsByIds`), since the scraper's referenced fetch is best-effort/rate-limited.

**J. Threshold assignee + due-today** — when articles qualify and
`ASANA_THRESHOLD_ASSIGNEE_GID` is set, the parent is assigned and dated today.
Proven by `packages/core/src/asana/render.test.ts`.

---

## 5. Live smoke tests (opt-in, real network, excluded from CI)

```bash
RUN_LIVE_MCP=1    pnpm exec vitest run packages/core/src/mcp/live-smoke.test.ts
RUN_LIVE_SCRAPE=1 pnpm exec vitest run packages/core/src/x/drivers/scraper.live.test.ts
```

The scrape smoke logs a line like `scraped N posts; matched "…" → best raw score X`.

---

## 6. Operations reference

| Mode | How |
|---|---|
| Dry-run (default) | Every local run; the API's `POST /run` defaults to dry-run when deployed. |
| Single author | `--author=<name\|handle>` (isolated testing). |
| Backfill preview | dry-run/single-author replay recent posts newest-first automatically. |
| Live run | Deployed only: armed by `ALLOW_LIVE=1` + `RUN_TOKEN`; respects the poll-interval gate + run lock. |
| Pause | `config/settings.yaml: paused: true` skips scheduled runs (dry-runs still preview). |

---

## 7. Configuration cheat-sheet

- `config/settings.yaml` — thresholds, batch/poll sizes, `modelId` (clamped to bounds).
- `config/watchlist.yaml` — authors, handles, aliases, `active`, `excludeFromTasking`.
- `prompts/system.md`, `prompts/constraints.md`, `prompts/replies/NN-*.md` — drafting.
- `.env.example` — every deploy/env variable with documented defaults.

Add/remove/reorder reply slots by editing files in `prompts/replies/` only.

---

## 8. Deployment

CDK is wired for AWS `us-east-2`.

1. Provision optional secrets in Secrets Manager and export their ARNs:
   `ASANA_PAT_SECRET_ARN`, `RUN_TOKEN_SECRET_ARN`, `X_BEARER_TOKEN_SECRET_ARN`,
   `LANGSMITH_API_KEY_SECRET_ARN`.
2. Export non-secret routing/config values: `ASANA_WORKSPACE_GID`,
   `ASANA_PROJECT_GID`, optional assignee/custom-field GIDs, `ALLOW_LIVE=false`
   for public demos, and `X_SOURCE=scraper`.
3. `pnpm synth`, then `pnpm deploy`. These delegate to the CDK app in `infra/`.
4. Open the Lambda Function URL. `GET /` is the operator dashboard; `POST /run`
   defaults to dry-run. `GET /status` returns config provenance and run history.
5. Enable the Bedrock model in the account/region for real drafting, or set
   `DRAFT_MODE=template` only as a deterministic fallback.
6. Smoke: trigger a dry-run from the dashboard, confirm live MCP scores render,
   and verify no Asana tasks are created.

Credentials needed and what each unlocks are tabled in the README.

---

## 9. Troubleshooting

| Symptom                                       | Cause / fix                                                                                                                     |
|-----------------------------------------------|---------------------------------------------------------------------------------------------------------------------------------|
| `Scraper blocked (HTTP 403)`                  | jina.ai/x.com rate-limited or bot-detected the session. Use `--fixture`, or wait and retry with `X_SOURCE=scraper`.             |
| Hosted demo blocked by scraping               | Paste the post text/URL into the dashboard single-post fields, or use `POST /run` with `demoPost`; it is always dry-run.        |
| Posts show `tasked` but `0 approval subtasks` | Real posts scored below `articleSimilarityThreshold` (0.7). Lower it to 0.5 to see drafts, or use a property-themed post.       |
| `skipped: no-article-match`                   | The post text returned no Soofi matches (empty/off-topic). Expected.                                                            |
| `skipped: below-task-threshold`               | `asanaTaskSimilarityThreshold` gated the parent task. Set it to 0 to always create parents.                                     |
| `match-failed: …` on every post               | investors-mcp unreachable. The caller now self-heals on transient failures; re-run.                                             |
| `--bedrock` errors                            | Missing AWS creds or the model isn't enabled in the region. Drop `--bedrock` to use the template client.                        |
| `pnpm install` fails                          | Ensure Node ≥ 22 and pnpm 10 (`corepack enable`).                                                                               |
| Empty run (`authors=0`)                       | `--author` didn't match the watchlist, or `X_SOURCE=fixture` (default) with no fixture — use `--fixture` or `X_SOURCE=scraper`. |
