import { describe, expect, it } from "vitest";
import type { ArticleMatch, ReplyPrompt, XPost } from "@chatot/shared";
import type { DraftLlmClient, DraftLlmRequest, DraftLlmResult } from "./contract.js";
import { draftRepliesForArticle, draftRepliesForArticles } from "./generate.js";

const mkArticle = (): ArticleMatch => ({
  rawScore: 0.75,
  score: 75,
  title: "Verifiable Property Data",
  sourceUri: "https://x.com/ssafavi/status/1",
  excerpt: "Truth becomes programmable when records leave silos.",
  contextExcerpt: "Truth becomes programmable when property records leave their silos.",
  supportingParagraphs: ["Verifiable liens change everything."],
});

const mkSlot = (index: number, label: string, endWithQuestion = true): ReplyPrompt => ({
  index,
  slot: `0${index}-${label}.md`,
  label,
  body: `Instruction ${index}`,
  endWithQuestion,
});

const post: XPost = {
  sourceUri: "https://x.com/author/status/9",
  statusId: "9",
  header: "h",
  text: "post text",
  contentType: "post",
  authorHandle: "author",
  references: [],
};

const VALID_1 = 'I keep saying "truth becomes programmable" — what breaks if liens are verifiable?';
const VALID_2 = 'Building on "Verifiable liens change everything" — how far does that scale?';

function scriptedClient(results: Array<DraftLlmResult | Error>) {
  let i = 0;
  const calls: DraftLlmRequest[] = [];
  const client: DraftLlmClient = {
    generate(req) {
      calls.push(req);
      const r = results[Math.min(i, results.length - 1)];
      i += 1;
      if (r === undefined) return Promise.reject(new Error("no scripted result"));
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    },
  };
  return { client, calls };
}

const base = (client: DraftLlmClient, slots: ReplyPrompt[], onWarning?: (m: string) => void) => ({
  client,
  system: "You draft replies.",
  post,
  slots,
  constraints: ["Maximum of 280 characters."],
  onWarning,
});

describe("draftRepliesForArticle", () => {
  it("maps one valid draft per slot without repair", async () => {
    const { client, calls } = scriptedClient([
      {
        whyRecommended: "Closely related on verifiability.",
        responses: [
          { promptIndex: 1, suggestedResponse: VALID_1 },
          { promptIndex: 2, suggestedResponse: VALID_2 },
        ],
      },
    ]);
    const rec = await draftRepliesForArticle({
      ...base(client, [mkSlot(1, "a"), mkSlot(2, "b")]),
      article: mkArticle(),
    });

    expect(rec.whyRecommended).toBe("Closely related on verifiability.");
    expect(rec.drafts).toHaveLength(2);
    expect(rec.drafts.every((d) => d.valid && !d.isPlaceholder)).toBe(true);
    expect(rec.drafts[0]?.quotedPhrase).toBe("truth becomes programmable");
    expect(calls).toHaveLength(1); // no repair needed
  });

  it("recovers a missing slot via a single-slot repair", async () => {
    const { client, calls } = scriptedClient([
      { whyRecommended: "Why.", responses: [{ promptIndex: 1, suggestedResponse: VALID_1 }] },
      { whyRecommended: "", responses: [{ promptIndex: 2, suggestedResponse: VALID_2 }] },
    ]);
    const rec = await draftRepliesForArticle({
      ...base(client, [mkSlot(1, "a"), mkSlot(2, "b")]),
      article: mkArticle(),
    });

    expect(rec.drafts[1]?.isPlaceholder).toBe(false);
    expect(rec.drafts[1]?.text).toBe(VALID_2);
    expect(rec.drafts[1]?.valid).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("repairs an invalid slot", async () => {
    const { client } = scriptedClient([
      {
        whyRecommended: "Why.",
        responses: [
          { promptIndex: 1, suggestedResponse: VALID_1 },
          { promptIndex: 2, suggestedResponse: "generic reply with no quote and no question" },
        ],
      },
      { whyRecommended: "", responses: [{ promptIndex: 2, suggestedResponse: VALID_2 }] },
    ]);
    const rec = await draftRepliesForArticle({
      ...base(client, [mkSlot(1, "a"), mkSlot(2, "b")]),
      article: mkArticle(),
    });
    expect(rec.drafts[1]?.text).toBe(VALID_2);
    expect(rec.drafts[1]?.valid).toBe(true);
  });

  it("falls back to a placeholder when a slot cannot be produced", async () => {
    const { client } = scriptedClient([
      { whyRecommended: "Why.", responses: [{ promptIndex: 1, suggestedResponse: VALID_1 }] },
      { whyRecommended: "", responses: [] }, // repair yields nothing
    ]);
    const rec = await draftRepliesForArticle({
      ...base(client, [mkSlot(1, "a"), mkSlot(2, "b")]),
      article: mkArticle(),
    });
    expect(rec.drafts[1]?.isPlaceholder).toBe(true);
    expect(rec.drafts[1]?.text).toMatch(/^LLM generation failed/);
    expect(rec.drafts[1]?.valid).toBe(false);
  });

  it("uses a default whyRecommended and placeholders when generation fails entirely", async () => {
    const warnings: string[] = [];
    const client: DraftLlmClient = { generate: () => Promise.reject(new Error("provider down")) };
    const rec = await draftRepliesForArticle({
      ...base(client, [mkSlot(1, "a")], (m) => warnings.push(m)),
      article: mkArticle(),
    });
    expect(rec.whyRecommended).toContain("closest thematic");
    expect(rec.drafts[0]?.isPlaceholder).toBe(true);
    expect(warnings.length).toBeGreaterThan(0);
  });

  it("gives issue-specific repair guidance for an over-length draft", async () => {
    const tooLong = `I keep saying "truth becomes programmable" — ${"x".repeat(260)}?`;
    const { client, calls } = scriptedClient([
      { whyRecommended: "Why.", responses: [{ promptIndex: 1, suggestedResponse: tooLong }] },
      { whyRecommended: "", responses: [{ promptIndex: 1, suggestedResponse: VALID_1 }] },
    ]);
    await draftRepliesForArticle({ ...base(client, [mkSlot(1, "a")]), article: mkArticle() });

    expect(calls).toHaveLength(2);
    const repairPrompt = calls[1]?.prompt ?? "";
    expect(repairPrompt).toMatch(/characters, \d+ over the 280-character limit/);
    expect(repairPrompt).toContain("Cut your own commentary");
  });

  it("gives issue-specific repair guidance for a missing verbatim quote", async () => {
    const { client, calls } = scriptedClient([
      {
        whyRecommended: "Why.",
        responses: [{ promptIndex: 1, suggestedResponse: "A generic reply with no real quote?" }],
      },
      { whyRecommended: "", responses: [{ promptIndex: 1, suggestedResponse: VALID_1 }] },
    ]);
    await draftRepliesForArticle({ ...base(client, [mkSlot(1, "a")]), article: mkArticle() });

    const repairPrompt = calls[1]?.prompt ?? "";
    expect(repairPrompt).toContain("copy it EXACTLY, character-for-character");
  });

  it("honors a slot that overrides the end-with-question rule", async () => {
    const { client } = scriptedClient([
      {
        whyRecommended: "Why.",
        responses: [{ promptIndex: 1, suggestedResponse: 'I note "verifiable" here.' }],
      },
    ]);
    const rec = await draftRepliesForArticle({
      ...base(client, [mkSlot(1, "noq", false)]),
      article: mkArticle(),
    });
    expect(rec.drafts[0]?.valid).toBe(true);
    expect(rec.drafts[0]?.endWithQuestion).toBe(false);
  });
});

describe("draftRepliesForArticles", () => {
  it("drafts for every qualified article", async () => {
    const { client } = scriptedClient([
      { whyRecommended: "Why.", responses: [{ promptIndex: 1, suggestedResponse: VALID_1 }] },
    ]);
    const recs = await draftRepliesForArticles(base(client, [mkSlot(1, "a")]), [
      mkArticle(),
      { ...mkArticle(), sourceUri: "https://x.com/ssafavi/status/2" },
    ]);
    expect(recs).toHaveLength(2);
    expect(recs.every((r) => r.drafts.length === 1)).toBe(true);
  });
});
