import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadConfig } from "./load.js";
import { nodeConfigSource } from "./source.js";

// Loads the REAL shipped config/ and prompts/ from the repo root. Deterministic
// (the files are version-controlled), so it is a CI-safe guard that the config
// the agent actually deploys with stays valid, and that the demo prerequisites
// (>=3 active authors, corpus author excluded, >=5 reply prompts) hold.
const configDir = fileURLToPath(new URL("../../../../config", import.meta.url));
const promptsDir = fileURLToPath(new URL("../../../../prompts", import.meta.url));

describe("shipped production config", () => {
  it("loads settings, watchlist, and prompts from disk without error", async () => {
    const config = await loadConfig(nodeConfigSource(configDir, promptsDir));

    // Settings loaded from file with sane, in-bounds values.
    expect(config.origins.settings).toBe("file");
    expect(config.settings.articleSimilarityThreshold).toBeGreaterThanOrEqual(0);
    expect(config.settings.articleSimilarityThreshold).toBeLessThanOrEqual(1);
    expect(config.settings.defaultTopK).toBeLessThanOrEqual(20);
    // A real Bedrock model id/inference profile, not empty/garbage — not pinned
    // to one vendor, since the shipped default may swap (e.g. amazon.nova-* when
    // routed through the cross-account BEDROCK_ASSUME_ROLE_ARN path; see
    // config/settings.yaml).
    expect(config.settings.modelId).toMatch(/^(us\.)?(anthropic|amazon)\./);

    // Watchlist: at least three active watched authors for the demo.
    expect(config.origins.watchlist).toBe("file");
    const active = config.watchlist.authors.filter((a) => a.active);
    expect(active.length).toBeGreaterThanOrEqual(3);

    // The corpus author (Soofi) is present and excluded from tasking.
    const soofi = config.watchlist.authors.find((a) => a.handle === "ssafavi");
    expect(soofi?.excludeFromTasking).toBe(true);

    // At least five reply prompt slots, each with a label and a non-empty body.
    expect(config.prompts.replies.length).toBeGreaterThanOrEqual(5);
    for (const reply of config.prompts.replies) {
      expect(reply.label.length).toBeGreaterThan(0);
      expect(reply.body.length).toBeGreaterThan(0);
    }

    // System prompt and global constraints are present.
    expect(config.prompts.system.length).toBeGreaterThan(0);
    expect(config.prompts.constraints.length).toBeGreaterThan(0);
  });
});
