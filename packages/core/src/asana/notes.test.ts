import { describe, expect, it } from "vitest";
import type { ArticleRecommendation, DraftReply, XPost } from "@chatot/shared";
import { buildParentNotes, buildSubtaskNotes } from "./notes.js";

const mkDraft = (index: number, label: string, over: Partial<DraftReply> = {}): DraftReply => ({
  promptIndex: index,
  promptLabel: label,
  promptText: `Instruction ${index}`,
  text: `I say "programmable" here — why not verify? (${index})`,
  endWithQuestion: true,
  quotedPhrase: "programmable",
  isPlaceholder: false,
  valid: true,
  validationIssues: [],
  length: 40,
  ...over,
});

const mkRec = (over: Partial<ArticleRecommendation> = {}): ArticleRecommendation => ({
  rawScore: 0.75,
  score: 75,
  title: "Verifiable Property Data",
  sourceUri: "https://x.com/ssafavi/status/1",
  excerpt: "e",
  contextExcerpt: "Truth becomes programmable.",
  supportingParagraphs: ["Liens are verifiable."],
  whyRecommended: "Matches on verifiability.",
  drafts: [mkDraft(1, "Recommend"), mkDraft(2, "Challenge")],
  ...over,
});

const mkPost = (over: Partial<XPost> = {}): XPost => ({
  sourceUri: "https://x.com/balajis/status/9",
  statusId: "9",
  header: "Verifiable records",
  text: "post text",
  contentType: "post",
  authorHandle: "balajis",
  references: [],
  ...over,
});

describe("buildSubtaskNotes", () => {
  it("includes the approval instruction, prompt, draft, and X compose link", () => {
    const notes = buildSubtaskNotes({
      recommendation: mkRec(),
      post: mkPost(),
      draft: mkDraft(1, "Recommend"),
    });
    expect(notes).toContain("Approval action:");
    expect(notes).toContain("Prompt:\nRecommend");
    expect(notes).toContain("Open in X:");
    expect(notes).toContain("https://twitter.com/intent/tweet?in_reply_to=9");
    expect(notes).toContain("Similarity: raw=0.7500 | score=75");
    expect(notes).toContain("Supporting article passages:");
  });

  it("omits the compose link for a failure placeholder", () => {
    const placeholder = mkDraft(1, "Recommend", {
      text: "LLM generation failed for recommend: no response produced.",
      isPlaceholder: true,
    });
    const notes = buildSubtaskNotes({
      recommendation: mkRec(),
      post: mkPost(),
      draft: placeholder,
    });
    expect(notes).not.toContain("Open in X:");
  });
});

describe("buildParentNotes", () => {
  const commonThresholds = { asanaTaskSimilarityThreshold: 0, articleSimilarityThreshold: 0.7 };

  it("lists thresholds, best score, and each qualified article with drafts", () => {
    const notes = buildParentNotes({
      post: mkPost(),
      recommendations: [mkRec()],
      bestRawScore: 0.75,
      ...commonThresholds,
    });
    expect(notes).toContain("Task creation threshold (raw similarity): 0.0000");
    expect(notes).toContain("Recommendation threshold (raw similarity): 0.7000");
    expect(notes).toContain("Best article match before thresholding: 0.7500");
    expect(notes).toContain("1. [raw=0.7500 | score=75] Verifiable Property Data");
    expect(notes).toContain("Suggested Soofi responses:");
    expect(notes).toContain("- Recommend:");
  });

  it("notes when no article met the threshold", () => {
    const notes = buildParentNotes({
      post: mkPost(),
      recommendations: [],
      bestRawScore: 0.4,
      ...commonThresholds,
    });
    expect(notes).toContain("- none met the similarity threshold");
    expect(notes).toContain("Best article match before thresholding: 0.4000");
  });

  it("renders referenced-post attribution for a referenced trigger", () => {
    const post = mkPost({
      referenceIngestOnly: true,
      references: [
        {
          author: "Naval",
          handle: "naval",
          sourceUri: "https://x.com/naval/status/5",
          statusId: "5",
        },
      ],
    });
    const notes = buildParentNotes({
      post,
      recommendations: [mkRec()],
      bestRawScore: 0.75,
      ...commonThresholds,
    });
    expect(notes).toContain("Trigger: Targeted author replied/referenced another post");
    expect(notes).toContain("Targeted author linked post(s):");
    expect(notes).toContain("- Naval (@naval): https://x.com/naval/status/5");
  });
});
