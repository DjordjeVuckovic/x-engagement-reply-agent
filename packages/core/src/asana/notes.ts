import type { ArticleRecommendation, DraftReply, PostReference, XPost } from "@chatot/shared";
import { buildComposeUrl } from "./compose.js";

function dedupeReferences(references: readonly PostReference[]): PostReference[] {
  const seen = new Set<string>();
  const out: PostReference[] = [];
  for (const ref of references) {
    const key = `${ref.sourceUri.toLowerCase()}|${ref.statusId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

/** Whether a draft is a failure placeholder (no compose link should be built). */
export function isFailurePlaceholder(draft: DraftReply): boolean {
  return draft.isPlaceholder || draft.text.startsWith("LLM generation failed");
}

/**
 * Whether a draft should get no compose link: either it's a failure placeholder,
 * or it's real generated text that still violates a hard constraint (>280 chars,
 * no quoted phrase, doesn't end in a question) — posting it as a one-click
 * "ready" reply would misrepresent it, since X itself would reject an over-limit
 * tweet.
 */
export function shouldOmitComposeLink(draft: DraftReply): boolean {
  return isFailurePlaceholder(draft) || !draft.valid;
}

/**
 * Build the notes body for an approval subtask. Ported from the reference
 * buildAsanaRecommendationSubtaskNotes: approval instruction, source, prompt,
 * draft, X compose link (omitted for placeholders), why-recommended, supporting
 * passages, article, and similarity line.
 */
export function buildSubtaskNotes(params: {
  recommendation: ArticleRecommendation;
  post: XPost;
  draft: DraftReply;
}): string {
  const { recommendation, post, draft } = params;
  const omitCompose = shouldOmitComposeLink(draft);
  const composeUrl = buildComposeUrl({
    statusId: post.statusId,
    text: omitCompose ? "" : draft.text,
  });
  const invalidNotPlaceholder = omitCompose && !isFailurePlaceholder(draft);

  return [
    "Approval action:",
    "Approve this task when the drafted reply is ready for manual posting.",
    "",
    "Source post/article:",
    post.sourceUri || "(none)",
    "",
    "Source status ID:",
    post.statusId || "(none)",
    "",
    "Prompt:",
    draft.promptLabel,
    draft.promptText || "(none)",
    "",
    "Draft response:",
    draft.text || "(none)",
    ...(composeUrl ? ["", "Open in X:", composeUrl] : []),
    ...(invalidNotPlaceholder
      ? [
          "",
          `Compose link withheld — draft fails constraints (${draft.validationIssues.join(", ")}). Edit before posting.`,
        ]
      : []),
    "",
    "Why recommended:",
    recommendation.whyRecommended || "(none)",
    "",
    ...(recommendation.supportingParagraphs.length
      ? [
          "Supporting article passages:",
          ...recommendation.supportingParagraphs.map((r) => `- ${r}`),
          "",
        ]
      : []),
    "Soofi article:",
    recommendation.title || "(untitled)",
    recommendation.sourceUri || "(no source)",
    "",
    `Similarity: raw=${recommendation.rawScore.toFixed(4)} | score=${recommendation.score}`,
  ].join("\n");
}

/**
 * Build the notes body for the parent task. Ported from the reference
 * buildAsanaSimilarityTaskNotes: source metadata, referenced-trigger attribution,
 * both thresholds, best raw score before thresholding, and the qualified
 * articles with scores, why-recommended, and per-prompt drafts.
 */
export function buildParentNotes(params: {
  post: XPost;
  recommendations: readonly ArticleRecommendation[];
  asanaTaskSimilarityThreshold: number;
  articleSimilarityThreshold: number;
  bestRawScore: number | null;
}): string {
  const { post, recommendations, asanaTaskSimilarityThreshold, articleSimilarityThreshold } =
    params;
  const uniqueReferences = dedupeReferences(post.references);

  const lines: string[] = [
    "Source post/article:",
    post.sourceUri,
    "",
    `Type: ${post.contentType}`,
    ...(post.referenceIngestOnly
      ? ["Trigger: Targeted author replied/referenced another post"]
      : []),
    ...(uniqueReferences.length
      ? [
          "",
          "Targeted author linked post(s):",
          ...uniqueReferences.slice(0, 8).map((row) => {
            const by = row.author
              ? `${row.author} (@${row.handle})`
              : row.handle
                ? `@${row.handle}`
                : "(unknown)";
            return `- ${by}: ${row.sourceUri}`;
          }),
        ]
      : []),
    "",
    `Task creation threshold (raw similarity): ${asanaTaskSimilarityThreshold.toFixed(4)}`,
    `Recommendation threshold (raw similarity): ${articleSimilarityThreshold.toFixed(4)}`,
    params.bestRawScore !== null
      ? `Best article match before thresholding: ${params.bestRawScore.toFixed(4)}`
      : "Best article match before thresholding: (none)",
    "",
    "Top 3 similar Soofi Safavi articles (similarity score: raw + 1-100):",
  ];

  if (recommendations.length === 0) {
    lines.push("- none met the similarity threshold");
  } else {
    for (const [index, row] of recommendations.entries()) {
      lines.push(
        `${index + 1}. [raw=${row.rawScore.toFixed(4)} | score=${row.score}] ${row.title}`
      );
      lines.push(`   ${row.sourceUri}`);
      lines.push(`   Why recommended: ${row.whyRecommended}`);
      if (row.drafts.length > 0) {
        lines.push("   Suggested Soofi responses:");
        for (const draft of row.drafts) {
          lines.push(`   - ${draft.promptLabel}: ${draft.text}`);
        }
      }
    }
  }

  return lines.join("\n");
}
