import type {
  ArticleRecommendation,
  DraftReply,
  RenderedAsanaParentTask,
  RenderedAsanaSubtask,
  XPost,
} from "@chatot/shared";
import { truncateToHeader } from "../util/text.js";
import { buildComposeUrl } from "./compose.js";
import type { AsanaRouting } from "./config.js";
import {
  buildParentNotes,
  buildSubtaskNotes,
  isFailurePlaceholder,
  shouldOmitComposeLink,
} from "./notes.js";

export interface RenderParentInput {
  /** Watched author display name (for the parent task title). */
  authorName: string;
  post: XPost;
  /** Threshold-qualified articles with their per-slot drafts. */
  recommendations: ArticleRecommendation[];
  /** Best raw score across all matches (before thresholding). */
  bestRawScore: number | null;
  thresholds: { asanaTaskSimilarityThreshold: number; articleSimilarityThreshold: number };
  routing: AsanaRouting;
  /** Today's date as YYYY-MM-DD (injected clock). */
  today: string;
}

/** Render one approval subtask for a (matched article × reply prompt) pair. */
export function renderSubtask(
  recommendation: ArticleRecommendation,
  draft: DraftReply,
  post: XPost
): RenderedAsanaSubtask {
  const articleLabel = recommendation.title || recommendation.sourceUri || "Soofi article";
  const placeholder = isFailurePlaceholder(draft);
  const omitCompose = shouldOmitComposeLink(draft);
  return {
    name: `Approve X Reply - ${truncateToHeader(`${draft.promptLabel}: ${articleLabel}`, 110)}`,
    notes: buildSubtaskNotes({ recommendation, post, draft }),
    composeUrl: buildComposeUrl({ statusId: post.statusId, text: omitCompose ? "" : draft.text }),
    promptLabel: draft.promptLabel,
    promptText: draft.promptText,
    draftText: draft.text,
    whyRecommended: recommendation.whyRecommended,
    articleTitle: recommendation.title,
    articleSourceUri: recommendation.sourceUri,
    rawScore: recommendation.rawScore,
    score: recommendation.score,
    isPlaceholder: placeholder,
    valid: draft.valid,
    validationIssues: draft.validationIssues,
  };
}

/**
 * Render the full parent task + approval subtasks for a qualifying post. Pure —
 * both the offline sink (dry-run) and the live client render identically, so a
 * dry-run summary is a complete snapshot of what a live run would create.
 * Applies the threshold-assignee + due-today rule from the reference.
 */
export function renderParentTask(input: RenderParentInput): RenderedAsanaParentTask {
  const { authorName, post, recommendations, bestRawScore, thresholds, routing, today } = input;
  const articlesMetThreshold = recommendations.length > 0;
  const header = post.header || truncateToHeader(post.text);

  let assigneeGid: string | null = null;
  let dueOn: string | null = null;
  if (articlesMetThreshold && routing.thresholdAssigneeGid) {
    assigneeGid = routing.thresholdAssigneeGid;
    dueOn = today;
  } else if (routing.defaultAssigneeGid) {
    assigneeGid = routing.defaultAssigneeGid;
  }

  const subtasks = recommendations.flatMap((rec) =>
    rec.drafts.map((draft) => renderSubtask(rec, draft, post))
  );

  return {
    name: `Draft response: ${authorName} - ${header}`,
    notes: buildParentNotes({
      post,
      recommendations,
      asanaTaskSimilarityThreshold: thresholds.asanaTaskSimilarityThreshold,
      articleSimilarityThreshold: thresholds.articleSimilarityThreshold,
      bestRawScore,
    }),
    sourceUri: post.sourceUri,
    statusId: post.statusId,
    assigneeGid,
    dueOn,
    thresholds: {
      asanaTaskSimilarityThreshold: thresholds.asanaTaskSimilarityThreshold,
      articleSimilarityThreshold: thresholds.articleSimilarityThreshold,
      articlesMetThreshold,
    },
    bestRawScore,
    topMatches: recommendations,
    subtasks,
  };
}
