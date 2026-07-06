import { normalizeWhitespace } from "../util/text.js";
import type { DraftLlmClient, DraftLlmRequest, DraftLlmResult } from "./contract.js";

/** Pull a labeled section out of a built draft prompt. */
function extractSection(prompt: string, header: string, nextHeader: string): string {
  const start = prompt.indexOf(header);
  if (start === -1) return "";
  const from = start + header.length;
  const end = prompt.indexOf(nextHeader, from);
  return prompt.slice(from, end === -1 ? undefined : end).trim();
}

/** A short phrase from the article context, grounded so drafts pass validation. */
function firstGroundedPhrase(context: string): string {
  const words = normalizeWhitespace(context).split(" ").filter(Boolean);
  const phrase = words
    .slice(0, 5)
    .join(" ")
    .replace(/[^\w\s]+$/, "")
    .trim();
  return phrase || "verifiable property data";
}

const TEMPLATES: Array<(phrase: string) => string> = [
  (p) => `I keep returning to "${p}" as the core idea. What changes if we make it the default?`,
  (p) => `The phrase "${p}" captures it for me. How far does this scale in practice?`,
  (p) => `On "${p}": the framing matters more than the tooling. Where would you push back?`,
  (p) => `"${p}" is the crux. What would it take to make this verifiable end to end?`,
  (p) => `I'd anchor this on "${p}". Which incentive has to change first?`,
  (p) => `Start from "${p}" and the rest follows. What breaks at scale?`,
];

/**
 * Deterministic, credential-free drafting client for local runs and demos
 * without a Bedrock model. It grounds each reply in a real phrase from the
 * matched article context and ends with a question, so drafts pass validation —
 * but it is NOT an LLM. Use createBedrockDraftClient for production quality.
 */
export class TemplateDraftClient implements DraftLlmClient {
  generate(req: DraftLlmRequest): Promise<DraftLlmResult> {
    const context = extractSection(
      req.prompt,
      "Matched Soofi article context:",
      "Supporting passages:"
    );
    const phrase = firstGroundedPhrase(context);
    const indices = [
      ...new Set([...req.prompt.matchAll(/promptIndex (\d+)/g)].map((m) => Number(m[1]))),
    ];
    const responses = indices.map((promptIndex, position) => {
      const template = TEMPLATES[position % TEMPLATES.length]!;
      return { promptIndex, suggestedResponse: template(phrase) };
    });
    return Promise.resolve({
      whyRecommended:
        "This article is the closest thematic match to the post and offers reusable framing.",
      responses,
    });
  }
}
