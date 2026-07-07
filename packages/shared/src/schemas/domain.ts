// ============================================================================
// Domain / run-summary contract — the product surface.
//
// The dashboard renders a RunSummary and the evaluator drives it in a browser,
// so every fact the pipeline produces (match scores, drafts, would-be Asana
// tasks, compose links, thresholds, skip reasons, trace refs) is a first-class
// field here. A dry-run summary is a COMPLETE snapshot of what a live run would
// do — the offline Asana sink renders the same tasks it would otherwise create.
//
// These are plain TypeScript types (data the agent produces about itself, not
// untrusted input). Untrusted boundaries — config files, env, MCP responses,
// LLM output, API requests — are validated with Zod elsewhere.
// ============================================================================

import type { Settings } from "./settings.js";

/** How a post surfaced relative to the watched author. */
export type PostContentType = "post" | "article" | "reply" | "quote" | "reference";

/** A post referenced by a watched author's reply/quote (the original). */
export interface PostReference {
  author: string;
  handle: string;
  sourceUri: string;
  statusId: string;
}

/** A normalized X post (mirrors the reference ParsedPost). */
export interface XPost {
  sourceUri: string;
  statusId: string;
  /** Short header derived from the text, for task names/labels. */
  header: string;
  /** Full post text used as the article-matching query. */
  text: string;
  contentType: PostContentType;
  authorHandle: string;
  authorName?: string;
  /** ISO timestamp when known (X API created_at or snowflake-derived). */
  createdAt?: string;
  /** Originals this post replies to / quotes (attribution links). */
  references: PostReference[];
  /** Raw status IDs of originals this post references, for enrichment fetching. */
  referencedStatusIds?: string[];
  /**
   * True when this post itself is a referenced original from a NON-watched
   * author, surfaced only because a watched author engaged it. Task-only.
   */
  referenceIngestOnly?: boolean;
  /** Long-form article / note_tweet body when enriched. */
  longFormText?: string;
}

/** A matched Soofi article with similarity (mirrors SoofiArticleSimilarity). */
export interface ArticleMatch {
  /** Raw similarity as returned by the MCP (used for threshold gating). */
  rawScore: number;
  /** Normalized 1-100 score for display. */
  score: number;
  title: string;
  sourceUri: string;
  /** ~320-char excerpt for compact display. */
  excerpt: string;
  /** ~1600-char excerpt used as drafting context. */
  contextExcerpt: string;
  /** Supporting passages (article_paragraph matches) for this article. */
  supportingParagraphs: string[];
}

/** One drafted reply for a (matched article × reply prompt) pair. */
export interface DraftReply {
  promptIndex: number;
  promptLabel: string;
  /** The prompt instruction text that produced this draft. */
  promptText: string;
  /** The drafted reply (or a placeholder when generation failed). */
  text: string;
  endWithQuestion: boolean;
  /** A phrase quoted from the article context, when detected. */
  quotedPhrase?: string;
  /** False when this is a failure placeholder (excluded from compose links). */
  isPlaceholder: boolean;
  /** Post-validation results against constraints (<=280, quote, question). */
  valid: boolean;
  validationIssues: string[];
  /** Character length of the draft (for the dashboard's 280 gauge). */
  length: number;
}

/** A threshold-qualified article with its "why" and per-prompt drafts. */
export interface ArticleRecommendation extends ArticleMatch {
  whyRecommended: string;
  drafts: DraftReply[];
}

/** A rendered approval subtask — created live OR shown as a would-be task. */
export interface RenderedAsanaSubtask {
  name: string;
  notes: string;
  /** twitter.com/intent/tweet compose link ("" for failure placeholders or drafts that fail validation — a >280-char or unquoted draft has no ready-to-post link). */
  composeUrl: string;
  promptLabel: string;
  promptText: string;
  draftText: string;
  whyRecommended: string;
  articleTitle: string;
  articleSourceUri: string;
  rawScore: number;
  score: number;
  isPlaceholder: boolean;
  /** Whether draftText satisfies the reply constraints (<=280 chars, quote, question). */
  valid: boolean;
  validationIssues: string[];
  /** Set when created live. */
  gid?: string;
  permalinkUrl?: string;
}

/** A rendered parent task — created live OR shown as a would-be task. */
export interface RenderedAsanaParentTask {
  name: string;
  notes: string;
  sourceUri: string;
  statusId: string;
  /** Assignee GID applied (threshold override or default), or null when none. */
  assigneeGid: string | null;
  /** Due date (today) when threshold-assignee rules applied, else null. */
  dueOn: string | null;
  thresholds: {
    asanaTaskSimilarityThreshold: number;
    articleSimilarityThreshold: number;
    articlesMetThreshold: boolean;
  };
  bestRawScore: number | null;
  topMatches: ArticleMatch[];
  subtasks: RenderedAsanaSubtask[];
  /** Set when created live. */
  gid?: string;
  permalinkUrl?: string;
}

/** Whether the Asana step created tasks, rendered offline, or was skipped. */
export type AsanaMode = "created" | "offline" | "skipped";

export interface AsanaOutcome {
  mode: AsanaMode;
  /** Machine-readable reason when skipped/offline (e.g. "dry-run", "no-pat"). */
  reason?: string;
  rendered: RenderedAsanaParentTask;
}

/** Terminal disposition of a single post in a run. */
export type PostStatus = "tasked" | "skipped" | "failed" | "reference-only";

export interface PostOutcome {
  sourceUri: string;
  statusId: string;
  authorHandle: string;
  authorName?: string;
  header: string;
  contentType: PostContentType;
  status: PostStatus;
  /** Machine-readable reason for skipped/failed (e.g. "below-task-threshold"). */
  reason?: string;
  /** Top matched articles with scores (visible even when below threshold). */
  matches: ArticleMatch[];
  bestRawScore: number | null;
  parentTaskThresholdMet: boolean;
  /** Articles above the recommendation threshold, with their drafts. */
  qualifiedArticles: ArticleRecommendation[];
  asana?: AsanaOutcome;
  /**
   * Set only when drafting calls were actually traced to LangSmith (both
   * LANGSMITH_TRACING and LANGSMITH_API_KEY configured) — the LangSmith run
   * name for this post's drafting call(s). Undefined whenever tracing isn't
   * active; never a fabricated placeholder.
   */
  traceId?: string;
  /** Reserved for a clickable LangSmith run URL; unset today (see AGENTS.md). */
  traceUrl?: string;
  references: PostReference[];
}

/** Per-author polling result for the run summary. */
export interface AuthorPollResult {
  author: string;
  handle: string;
  active: boolean;
  /** True when this run only bootstrapped the cursor (first sighting). */
  bootstrapped: boolean;
  cursorBefore: string | null;
  cursorAfter: string | null;
  fetched: number;
  newPosts: number;
  /** New posts beyond the per-author cap, deferred to a later run. */
  deferred: number;
  processed: number;
  /** Set when the author was not polled (e.g. "inactive", "not-in-batch"). */
  skippedReason?: string;
}

export type RunTrigger = "schedule" | "api" | "cli";

export interface RunTotals {
  authorsPolled: number;
  postsFetched: number;
  newPosts: number;
  deferred: number;
  tasked: number;
  skipped: number;
  failed: number;
  parentTasksRendered: number;
  subtasksRendered: number;
}

/** Aggregate skip/failure reason counts, for at-a-glance dashboards. */
export interface ReasonCount {
  reason: string;
  count: number;
}

/** Top-level run summary — the renderable product surface. */
export interface RunSummary {
  runKey: string;
  startedAt: string;
  finishedAt: string;
  /** True when no side effects were performed (state writes, Asana tasks). */
  dryRun: boolean;
  /** True when the run was armed for live side effects. */
  live: boolean;
  trigger: RunTrigger;
  /** Set when the run was scoped to a single author (isolated testing). */
  singleAuthor?: string;
  /** The effective settings this run used (echoed for provenance). */
  settings: Settings;
  mcpEndpoint: string;
  authorsPolled: AuthorPollResult[];
  posts: PostOutcome[];
  totals: RunTotals;
  skips: ReasonCount[];
  warnings: string[];
  /** True if the run was truncated by the wall-clock budget. */
  truncated: boolean;
  /** Authors deferred because the run budget was exhausted. */
  deferredAuthors: string[];
}
