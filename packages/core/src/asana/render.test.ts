import { describe, expect, it } from "vitest";
import type { ArticleRecommendation, DraftReply, XPost } from "@chatot/shared";
import type { AsanaRouting } from "./config.js";
import { renderParentTask, renderSubtask } from "./render.js";

const mkDraft = (index: number, label: string, over: Partial<DraftReply> = {}): DraftReply => ({
  promptIndex: index,
  promptLabel: label,
  promptText: `Instruction ${index}`,
  text: `I say "programmable" — verify? (${index})`,
  endWithQuestion: true,
  quotedPhrase: "programmable",
  isPlaceholder: false,
  valid: true,
  validationIssues: [],
  length: 30,
  ...over,
});

const mkRec = (over: Partial<ArticleRecommendation> = {}): ArticleRecommendation => ({
  rawScore: 0.75,
  score: 75,
  title: "Verifiable Property Data",
  sourceUri: "https://x.com/ssafavi/status/1",
  excerpt: "e",
  contextExcerpt: "Truth becomes programmable.",
  supportingParagraphs: [],
  whyRecommended: "Matches on verifiability.",
  drafts: [mkDraft(1, "Recommend"), mkDraft(2, "Challenge")],
  ...over,
});

const post: XPost = {
  sourceUri: "https://x.com/balajis/status/9",
  statusId: "9",
  header: "Verifiable records",
  text: "post text",
  contentType: "post",
  authorHandle: "balajis",
  authorName: "Balaji",
  references: [],
};

const thresholds = { asanaTaskSimilarityThreshold: 0, articleSimilarityThreshold: 0.7 };
const routing = (over: Partial<AsanaRouting> = {}): AsanaRouting => ({
  baseUrl: "https://api",
  ...over,
});

describe("renderParentTask", () => {
  it("names the task, renders one subtask per (article × draft), and assigns no one by default", () => {
    const rendered = renderParentTask({
      authorName: "Balaji",
      post,
      recommendations: [mkRec()],
      bestRawScore: 0.75,
      thresholds,
      routing: routing(),
      today: "2026-07-06",
    });
    expect(rendered.name).toBe("Draft response: Balaji - Verifiable records");
    expect(rendered.subtasks).toHaveLength(2);
    expect(rendered.assigneeGid).toBeNull();
    expect(rendered.dueOn).toBeNull();
    expect(rendered.thresholds.articlesMetThreshold).toBe(true);
    expect(rendered.topMatches).toHaveLength(1);
  });

  it("assigns the threshold assignee and due-today when articles qualified", () => {
    const rendered = renderParentTask({
      authorName: "Balaji",
      post,
      recommendations: [mkRec()],
      bestRawScore: 0.75,
      thresholds,
      routing: routing({ thresholdAssigneeGid: "T", defaultAssigneeGid: "D" }),
      today: "2026-07-06",
    });
    expect(rendered.assigneeGid).toBe("T");
    expect(rendered.dueOn).toBe("2026-07-06");
  });

  it("falls back to the default assignee with no due date when nothing qualified", () => {
    const rendered = renderParentTask({
      authorName: "Balaji",
      post,
      recommendations: [],
      bestRawScore: 0.4,
      thresholds,
      routing: routing({ thresholdAssigneeGid: "T", defaultAssigneeGid: "D" }),
      today: "2026-07-06",
    });
    expect(rendered.assigneeGid).toBe("D");
    expect(rendered.dueOn).toBeNull();
    expect(rendered.subtasks).toEqual([]);
    expect(rendered.thresholds.articlesMetThreshold).toBe(false);
  });
});

describe("renderSubtask", () => {
  it("truncates a long subtask name to the 110-char budget", () => {
    const rec = mkRec({ title: "T".repeat(200) });
    const sub = renderSubtask(rec, mkDraft(1, "Recommend"), post);
    expect(sub.name.startsWith("Approve X Reply - ")).toBe(true);
    expect(sub.name.endsWith("...")).toBe(true);
  });

  it("omits the compose link for a placeholder draft", () => {
    const placeholder = mkDraft(1, "Recommend", {
      text: "LLM generation failed for recommend: no response produced.",
      isPlaceholder: true,
    });
    const sub = renderSubtask(mkRec(), placeholder, post);
    expect(sub.composeUrl).toBe("");
    expect(sub.isPlaceholder).toBe(true);
  });

  it("omits the compose link for real text that still fails validation (e.g. over 280 chars)", () => {
    const tooLong = mkDraft(1, "Recommend", {
      text: "x".repeat(300),
      isPlaceholder: false,
      valid: false,
      validationIssues: ["too-long"],
      length: 300,
    });
    const sub = renderSubtask(mkRec(), tooLong, post);
    expect(sub.composeUrl).toBe("");
    expect(sub.isPlaceholder).toBe(false);
    expect(sub.valid).toBe(false);
    // The draft text itself is still surfaced for a human to edit.
    expect(sub.draftText).toBe("x".repeat(300));
  });
});
