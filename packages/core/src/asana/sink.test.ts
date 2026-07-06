import { describe, expect, it } from "vitest";
import type { RenderedAsanaParentTask } from "@chatot/shared";
import { OfflineAsanaSink } from "./sink.js";

const rendered: RenderedAsanaParentTask = {
  name: "Draft response: Balaji - x",
  notes: "n",
  sourceUri: "https://x.com/balajis/status/9",
  statusId: "9",
  assigneeGid: null,
  dueOn: null,
  thresholds: {
    asanaTaskSimilarityThreshold: 0,
    articleSimilarityThreshold: 0.7,
    articlesMetThreshold: false,
  },
  bestRawScore: null,
  topMatches: [],
  subtasks: [],
};

describe("OfflineAsanaSink", () => {
  it("returns the rendered would-be task without side effects", async () => {
    const outcome = await new OfflineAsanaSink().publish(rendered);
    expect(outcome).toEqual({ mode: "offline", reason: "dry-run", rendered });
  });

  it("carries a custom skip reason", async () => {
    const outcome = await new OfflineAsanaSink("no-pat").publish(rendered);
    expect(outcome.reason).toBe("no-pat");
  });
});
