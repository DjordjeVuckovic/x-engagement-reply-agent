import type {
  ArticleMatch,
  ArticleRecommendation,
  DraftReply,
  ReplyPrompt,
  XPost,
} from "@chatot/shared";
import { normalizeWhitespace } from "../util/text.js";
import type { DraftLlmClient } from "./contract.js";
import { buildDraftPrompt } from "./prompt.js";
import { validateDraft, type DraftValidation } from "./validate.js";

const DEFAULT_WHY =
  "This article is one of the closest thematic matches to the post and offers reusable framing for a reply.";

export interface DraftArticleInput {
  client: DraftLlmClient;
  system: string;
  post: XPost;
  article: ArticleMatch;
  slots: ReplyPrompt[];
  constraints: string[];
  telemetry?: { functionId: string };
  onWarning?: (message: string) => void;
}

function articleContextText(article: ArticleMatch): string {
  return [article.contextExcerpt || article.excerpt, ...article.supportingParagraphs]
    .filter(Boolean)
    .join("\n");
}

function toDraft(slot: ReplyPrompt, text: string, validation: DraftValidation): DraftReply {
  return {
    promptIndex: slot.index,
    promptLabel: slot.label,
    promptText: slot.body,
    text,
    endWithQuestion: slot.endWithQuestion,
    quotedPhrase: validation.quotedPhrase,
    isPlaceholder: false,
    valid: validation.valid,
    validationIssues: validation.issues,
    length: validation.length,
  };
}

function placeholderDraft(slot: ReplyPrompt, reason: string): DraftReply {
  return {
    promptIndex: slot.index,
    promptLabel: slot.label,
    promptText: slot.body,
    text: `LLM generation failed for ${slot.label.toLowerCase()}: ${reason}.`,
    endWithQuestion: slot.endWithQuestion,
    isPlaceholder: true,
    valid: false,
    validationIssues: ["generation-failed"],
    length: 0,
  };
}

/**
 * Draft one reply per configured slot for a single matched article. Runs one
 * batch generation, then a single-slot repair retry for any slot that is
 * missing or fails validation; a slot that still cannot be produced becomes a
 * failure placeholder (excluded from compose links downstream). Returns an
 * ArticleRecommendation with per-slot drafts and validation metadata.
 */
export async function draftRepliesForArticle(
  input: DraftArticleInput
): Promise<ArticleRecommendation> {
  const { client, system, post, article, slots, constraints, telemetry, onWarning } = input;
  const context = articleContextText(article);

  const byIndex = new Map<number, string>();
  let whyRecommended = "";
  try {
    const result = await client.generate({
      system,
      prompt: buildDraftPrompt({ postText: post.text, article, slots, constraints }),
      telemetry,
    });
    whyRecommended = normalizeWhitespace(result.whyRecommended).slice(0, 300);
    for (const row of result.responses) {
      const text = normalizeWhitespace(row.suggestedResponse);
      if (text) byIndex.set(row.promptIndex, text);
    }
  } catch (error) {
    onWarning?.(
      `Draft generation failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (!whyRecommended) whyRecommended = DEFAULT_WHY;

  const drafts: DraftReply[] = [];
  for (const slot of slots) {
    const initial = byIndex.get(slot.index) ?? "";
    let text = initial;
    let validation = initial
      ? validateDraft(initial, { endWithQuestion: slot.endWithQuestion, context })
      : undefined;

    // Up to 2 repair attempts: some models (e.g. Nova) need more than one
    // shot to land the exact-verbatim-quote constraint.
    for (let attempt = 0; attempt < 2 && (!text || (validation && !validation.valid)); attempt++) {
      const repaired = await repairSlot({ input, slot, context, previous: text, validation });
      if (repaired) {
        const repairedValidation = validateDraft(repaired.text, {
          endWithQuestion: slot.endWithQuestion,
          context,
        });
        // Accept the repair when the original was missing, or the repair is
        // valid, or it is at least not worse (fewer issues).
        const better =
          !text ||
          repairedValidation.valid ||
          repairedValidation.issues.length < (validation?.issues.length ?? Infinity);
        if (better) {
          text = repaired.text;
          validation = repairedValidation;
        }
      }
    }

    if (!text) {
      drafts.push(placeholderDraft(slot, "no response produced"));
      continue;
    }
    drafts.push(
      toDraft(
        slot,
        text,
        validation ?? validateDraft(text, { endWithQuestion: slot.endWithQuestion, context })
      )
    );
  }

  return { ...article, whyRecommended, drafts };
}

/**
 * Build issue-specific repair guidance instead of a generic "fix everything"
 * note — models converge faster on a concrete correction ("cut 40 characters
 * from your own commentary, not the quote") than a restated list of rules
 * they already saw once and violated.
 */
function repairNote(previous: string, validation: DraftValidation | undefined): string {
  if (!previous) return "Generate the missing draft for this slot, satisfying every constraint.";
  const issues = validation?.issues ?? [];
  const parts: string[] = [];
  const overLength = issues.find((i) => i.startsWith("over-"));
  if (overLength) {
    const maxChars = Number(overLength.match(/^over-(\d+)-chars$/)?.[1] ?? 280);
    const over = validation ? validation.length - maxChars : 0;
    parts.push(
      `Your previous draft was ${validation?.length ?? "too many"} characters, ${over} over the ${maxChars}-character limit. Cut your own commentary — never the quoted phrase — until the WHOLE reply is under ${maxChars} characters.`
    );
  }
  if (issues.includes("no-grounded-quote")) {
    parts.push(
      'The quoted phrase in your previous draft was not found verbatim in the article context. Pick a short (4-8 word) phrase and copy it EXACTLY, character-for-character, from the "Matched Soofi article context" or "Supporting passages" text below — do not paraphrase, reword, or reconstruct it from memory.'
    );
  }
  if (issues.includes("missing-question")) {
    parts.push("Your previous draft must end with a question mark and did not.");
  }
  if (parts.length === 0) {
    parts.push(
      `A previous draft for this slot violated the constraints (${issues.join(", ") || "no response produced"}). Rewrite it to satisfy every constraint.`
    );
  }
  return parts.join(" ");
}

async function repairSlot(params: {
  input: DraftArticleInput;
  slot: ReplyPrompt;
  context: string;
  previous: string;
  validation: DraftValidation | undefined;
}): Promise<{ text: string } | null> {
  const { input, slot } = params;
  const note = repairNote(params.previous, params.validation);
  try {
    const result = await input.client.generate({
      system: input.system,
      prompt: buildDraftPrompt({
        postText: input.post.text,
        article: input.article,
        slots: [slot],
        constraints: input.constraints,
        note,
      }),
      telemetry: input.telemetry,
    });
    const text = normalizeWhitespace(
      result.responses.find((r) => r.promptIndex === slot.index)?.suggestedResponse ??
        result.responses[0]?.suggestedResponse ??
        ""
    );
    return text ? { text } : null;
  } catch (error) {
    input.onWarning?.(
      `Repair for slot ${slot.index} failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return null;
  }
}

/** Draft replies for every qualified article (in parallel). */
export function draftRepliesForArticles(
  base: Omit<DraftArticleInput, "article">,
  articles: readonly ArticleMatch[]
): Promise<ArticleRecommendation[]> {
  return Promise.all(articles.map((article) => draftRepliesForArticle({ ...base, article })));
}
