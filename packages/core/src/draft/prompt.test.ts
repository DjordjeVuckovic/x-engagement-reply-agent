import { describe, expect, it } from "vitest";
import type { ArticleMatch, ReplyPrompt } from "@chatot/shared";
import { buildDraftPrompt } from "./prompt.js";

const article: ArticleMatch = {
  rawScore: 0.75,
  score: 75,
  title: "T",
  sourceUri: "https://x.com/ssafavi/status/1",
  excerpt: "e",
  contextExcerpt: "Truth becomes programmable.",
  supportingParagraphs: ["Liens are verifiable."],
};

const slots: ReplyPrompt[] = [
  {
    index: 1,
    slot: "01-a.md",
    label: "Recommend",
    body: "Recommend and draft.",
    endWithQuestion: true,
  },
  {
    index: 2,
    slot: "02-b.md",
    label: "Challenge",
    body: "Challenge a claim.",
    endWithQuestion: false,
  },
];

describe("buildDraftPrompt", () => {
  const prompt = buildDraftPrompt({
    postText: "the target post",
    article,
    slots,
    constraints: ["Maximum of 280 characters."],
  });

  it("includes each slot's index, label, and instruction", () => {
    expect(prompt).toContain("promptIndex 1 — Recommend:");
    expect(prompt).toContain("Recommend and draft.");
    expect(prompt).toContain("promptIndex 2 — Challenge:");
  });

  it("encodes the per-slot end-with-question rule", () => {
    expect(prompt).toContain("End with one thought-provoking question.");
    expect(prompt).toContain("Do not force a trailing question for this slot.");
  });

  it("includes the constraints, post text, article context, and supporting passages", () => {
    expect(prompt).toContain("Maximum of 280 characters.");
    expect(prompt).toContain("the target post");
    expect(prompt).toContain("Truth becomes programmable.");
    expect(prompt).toContain("Liens are verifiable.");
  });

  it("states the exact number of expected responses", () => {
    expect(prompt).toContain("responses: exactly 2 item(s)");
  });

  it("prepends a repair note when provided", () => {
    const repair = buildDraftPrompt({
      postText: "p",
      article,
      slots: [slots[0]!],
      constraints: [],
      note: "Fix the previous draft.",
    });
    expect(repair.startsWith("Fix the previous draft.")).toBe(true);
    expect(repair).toContain("responses: exactly 1 item(s)");
  });
});
