import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL_ID, parseSettings } from "./settings.js";

describe("parseSettings", () => {
  it("fills every field with the reference defaults for an empty config", () => {
    expect(parseSettings({})).toEqual({
      paused: false,
      pollIntervalMinutes: 2,
      defaultBatchSize: 5,
      defaultMaxPostsPerAuthor: 20,
      defaultTopK: 6,
      asanaTaskSimilarityThreshold: 0,
      articleSimilarityThreshold: 0.7,
      modelId: DEFAULT_MODEL_ID,
    });
  });

  it("clamps topK to the MCP schema max of 20 (the README topK:40 gotcha)", () => {
    expect(parseSettings({ defaultTopK: 40 }).defaultTopK).toBe(20);
  });

  it("clamps topK below the minimum up to 1", () => {
    expect(parseSettings({ defaultTopK: 0 }).defaultTopK).toBe(1);
    expect(parseSettings({ defaultTopK: -5 }).defaultTopK).toBe(1);
  });

  it("clamps poll interval to the 1..1440 minute window", () => {
    expect(parseSettings({ pollIntervalMinutes: 0 }).pollIntervalMinutes).toBe(1);
    expect(parseSettings({ pollIntervalMinutes: 5000 }).pollIntervalMinutes).toBe(1440);
  });

  it("clamps both similarity thresholds to [0, 1]", () => {
    expect(parseSettings({ articleSimilarityThreshold: 1.5 }).articleSimilarityThreshold).toBe(1);
    expect(parseSettings({ articleSimilarityThreshold: -0.5 }).articleSimilarityThreshold).toBe(0);
    expect(parseSettings({ asanaTaskSimilarityThreshold: 2 }).asanaTaskSimilarityThreshold).toBe(1);
  });

  it("rounds float thresholds to 4 decimals like the reference clampFloat", () => {
    expect(parseSettings({ articleSimilarityThreshold: 0.73456 }).articleSimilarityThreshold).toBe(
      0.7346
    );
  });

  it("falls back to defaults on unparseable numeric values", () => {
    const settings = parseSettings({ defaultBatchSize: "abc", defaultTopK: "" });
    expect(settings.defaultBatchSize).toBe(5);
    expect(settings.defaultTopK).toBe(6);
  });

  it("accepts and caps a custom model id", () => {
    expect(parseSettings({ modelId: "anthropic.claude-3-haiku-20240307-v1:0" }).modelId).toBe(
      "anthropic.claude-3-haiku-20240307-v1:0"
    );
    expect(parseSettings({ modelId: "  " }).modelId).toBe(DEFAULT_MODEL_ID);
  });

  it("rejects unknown keys so config typos surface in review", () => {
    expect(() => parseSettings({ asanaTaskSimilarityThreshhold: 0.5 })).toThrow();
  });
});
