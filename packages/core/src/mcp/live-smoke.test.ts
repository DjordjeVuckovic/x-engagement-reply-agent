import { afterAll, describe, expect, it } from "vitest";
import { SdkMcpToolCaller } from "./caller.js";
import { matchArticles } from "./matcher.js";

// Opt-in live smoke test against the hosted investors-mcp. Excluded from CI;
// run with `RUN_LIVE_MCP=1 pnpm test`. Assertions are loose (existence + bounds,
// not exact counts/scores) because it hits live, changing data.
const live = process.env.RUN_LIVE_MCP === "1";

const caller = new SdkMcpToolCaller({ endpoint: "https://investors-mcp.vercel.app/mcp" });

afterAll(async () => {
  if (live) await caller.close();
});

describe.skipIf(!live)("investors-mcp live smoke", () => {
  it("returns real Soofi article matches with plausible scores", async () => {
    const result = await matchArticles(
      caller,
      "Verifiable on-chain property records make ownership, liens, and title programmable and trustless.",
      { topK: 20 }
    );

    expect(result.matches.length).toBeGreaterThan(0);
    expect(result.bestRawScore).not.toBeNull();
    expect(result.bestRawScore!).toBeGreaterThan(0);
    for (const match of result.matches) {
      expect(match.sourceUri).toMatch(/^https?:\/\//);
      expect(match.score).toBeGreaterThanOrEqual(1);
      expect(match.score).toBeLessThanOrEqual(100);
      expect(Array.isArray(match.supportingParagraphs)).toBe(true);
    }
  }, 30_000);
});
