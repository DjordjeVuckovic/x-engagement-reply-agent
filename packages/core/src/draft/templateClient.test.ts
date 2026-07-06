import { describe, expect, it } from "vitest";
import { buildDraftPrompt } from "./prompt.js";
import { TemplateDraftClient } from "./templateClient.js";
import { validateDraft } from "./validate.js";
import type { ArticleMatch, ReplyPrompt } from "@chatot/shared";

const article: ArticleMatch = {
  rawScore: 0.75,
  score: 75,
  title: "Verifiable Property Data",
  sourceUri: "https://x.com/ssafavi/status/1",
  excerpt: "e",
  contextExcerpt: "Truth becomes programmable when property records leave their silos.",
  supportingParagraphs: [],
};

const slots: ReplyPrompt[] = [
  { index: 1, slot: "01-a.md", label: "A", body: "Recommend.", endWithQuestion: true },
  { index: 2, slot: "02-b.md", label: "B", body: "Extend.", endWithQuestion: true },
];

describe("TemplateDraftClient", () => {
  it("produces one deterministic, grounded, valid draft per slot", async () => {
    const client = new TemplateDraftClient();
    const prompt = buildDraftPrompt({ postText: "post", article, slots, constraints: [] });
    const result = await client.generate({ system: "s", prompt });

    expect(result.responses.map((r) => r.promptIndex)).toEqual([1, 2]);
    for (const response of result.responses) {
      const v = validateDraft(response.suggestedResponse, {
        endWithQuestion: true,
        context: article.contextExcerpt,
      });
      expect(v.valid).toBe(true);
    }
    // Deterministic: same prompt → same output.
    const again = await client.generate({ system: "s", prompt });
    expect(again).toEqual(result);
  });
});
