import { describe, expect, it } from "vitest";
import type { ArticleMatch } from "@chatot/shared";
import { bestRawScoreOf, gateParentTask, qualifyArticles } from "./thresholds.js";

const mk = (rawScore: number): ArticleMatch => ({
  rawScore,
  score: 1,
  title: `t-${rawScore}`,
  sourceUri: `https://x.com/a/${rawScore}`,
  excerpt: "",
  contextExcerpt: "",
  supportingParagraphs: [],
});

describe("bestRawScoreOf", () => {
  it("returns null for no matches", () => {
    expect(bestRawScoreOf([])).toBeNull();
  });

  it("returns the maximum raw score", () => {
    expect(bestRawScoreOf([mk(0.5), mk(0.8), mk(0.3)])).toBe(0.8);
  });
});

describe("gateParentTask", () => {
  it("always passes when the threshold is disabled (0)", () => {
    expect(gateParentTask(null, 0)).toBe(true);
    expect(gateParentTask(0.1, 0)).toBe(true);
  });

  it("requires the best score to meet a positive threshold", () => {
    expect(gateParentTask(0.8, 0.7)).toBe(true);
    expect(gateParentTask(0.7, 0.7)).toBe(true);
    expect(gateParentTask(0.5, 0.7)).toBe(false);
    expect(gateParentTask(null, 0.7)).toBe(false);
  });
});

describe("qualifyArticles", () => {
  it("keeps only matches at or above the article threshold", () => {
    const result = qualifyArticles([mk(0.8), mk(0.7), mk(0.6)], 0.7);
    expect(result.map((m) => m.rawScore)).toEqual([0.8, 0.7]);
  });

  it("returns nothing when none qualify", () => {
    expect(qualifyArticles([mk(0.6), mk(0.5)], 0.7)).toEqual([]);
  });
});
