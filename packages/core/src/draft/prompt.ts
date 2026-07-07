import type { ArticleMatch, ReplyPrompt } from "@chatot/shared";

export interface DraftPromptInput {
  postText: string;
  article: ArticleMatch;
  /** The reply slots to draft for (all qualified slots, or one for repair). */
  slots: ReplyPrompt[];
  /** Global response constraints from prompts/constraints.md. */
  constraints: string[];
  /** Optional corrective note prepended for repair retries. */
  note?: string;
}

/**
 * Build the user prompt for reply drafting. Ported from the reference
 * buildSoofiArticleRecommendationsForAsana prompt, generalized to N file-managed
 * slots with per-slot end-with-question overrides. Grounding, first-person
 * voice, the verbatim double-quote requirement, and no-hashtag/emoji rules are
 * preserved. Structured output is enforced by the schema, not prose.
 */
export function buildDraftPrompt(input: DraftPromptInput): string {
  const { postText, article, slots, constraints, note } = input;
  const articleContext = article.contextExcerpt || article.excerpt || "(none)";
  const supportBlock = article.supportingParagraphs.length
    ? article.supportingParagraphs.map((p, i) => `[${i + 1}] ${p}`).join("\n")
    : "(none)";
  const constraintsBlock = constraints.length
    ? constraints.map((c) => `- ${c}`).join("\n")
    : "(none)";
  const promptBlock = slots
    .map((slot) => {
      const questionRule = slot.endWithQuestion
        ? "End with one thought-provoking question."
        : "Do not force a trailing question for this slot.";
      return `promptIndex ${slot.index} — ${slot.label}:\n${slot.body}\n(${questionRule})`;
    })
    .join("\n\n");

  return [
    ...(note ? [note, ""] : []),
    "You are preparing reply drafts for one matched Soofi Safavi article.",
    "Produce one drafted response for EACH promptIndex listed below, plus a single whyRecommended sentence.",
    "",
    "Output requirements:",
    "1) whyRecommended: one concise sentence (under 35 words) on why this article fits the target post.",
    `2) responses: exactly ${slots.length} item(s), one per promptIndex below.`,
    "",
    "Every response MUST:",
    "- Reflect its specific prompt instruction, not a generic reply.",
    "- Target 220-250 characters, and NEVER exceed 280 — the quote itself counts",
    "  against this budget, so keep your own commentary to one short sentence",
    "  before or after it. If a full response would run long, shorten your own",
    "  words first; never shorten or drop the required quote.",
    "- Be written in the first person singular ('I', 'my', 'me'); never third person about Soofi.",
    "- Be grounded in a concrete point from the article context below.",
    "- Include one short quote (4+ words) inside double quotes, copied EXACTLY",
    "  character-for-character from the Matched Soofi article context or",
    "  Supporting passages text below — not paraphrased, not reworded, not",
    "  assembled from memory. Find an exact phrase in that text and copy it verbatim.",
    "- Not restate or paraphrase the target post.",
    "- Not mention article titles, URLs, or that a source, article, or thread exists.",
    "- Use no hashtags and no emojis.",
    "",
    "Shared response constraints:",
    constraintsBlock,
    "",
    "Target post text:",
    postText || "(none)",
    "",
    "Matched Soofi article context:",
    articleContext,
    "",
    "Supporting passages:",
    supportBlock,
    "",
    "Prompt instructions (one response per promptIndex):",
    promptBlock,
  ].join("\n");
}
