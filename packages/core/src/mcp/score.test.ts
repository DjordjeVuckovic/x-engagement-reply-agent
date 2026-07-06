import { describe, expect, it } from "vitest";
import { clampRelevanceScore, normalizeVectorScoreTo100 } from "./score.js";

describe("normalizeVectorScoreTo100", () => {
  it("maps cosine [0,1] scores to 1 + round(raw * 99)", () => {
    expect(normalizeVectorScoreTo100(0)).toBe(1);
    expect(normalizeVectorScoreTo100(1)).toBe(100);
    expect(normalizeVectorScoreTo100(0.74432313)).toBe(75);
    expect(normalizeVectorScoreTo100(0.99)).toBe(99);
  });

  it("maps negative cosine scores through the [-1,1] branch", () => {
    expect(normalizeVectorScoreTo100(-0.5)).toBe(26);
    expect(normalizeVectorScoreTo100(-1)).toBe(1);
  });

  it("passes through scores already in a 1-100 range", () => {
    expect(normalizeVectorScoreTo100(5)).toBe(5);
    expect(normalizeVectorScoreTo100(150)).toBe(100);
  });

  it("defaults non-finite scores to 1", () => {
    expect(normalizeVectorScoreTo100(Number.NaN)).toBe(1);
    expect(normalizeVectorScoreTo100(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe("clampRelevanceScore", () => {
  it("rounds and clamps to [1,100]", () => {
    expect(clampRelevanceScore(49.5, 1)).toBe(50);
    expect(clampRelevanceScore(0, 1)).toBe(1);
    expect(clampRelevanceScore(200, 1)).toBe(100);
    expect(clampRelevanceScore(Number.NaN, 7)).toBe(7);
  });
});
