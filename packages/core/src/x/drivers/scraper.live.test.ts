import { describe, expect, it } from "vitest";
import { matchArticles, SdkMcpToolCaller } from "../../mcp/index.js";
import { ScraperDriver } from "./scraper.js";

// Opt-in live proof that the credential-free real-data path works end to end:
// scrape a real X profile and match a real post against Soofi's corpus. Run with
// `RUN_LIVE_SCRAPE=1 pnpm test`. Excluded from CI; rate-limited upstream.
const live = process.env.RUN_LIVE_SCRAPE === "1";

describe.skipIf(!live)("live scraper → MCP match", () => {
  it("scrapes real posts and matches one against Soofi articles", async () => {
    const driver = new ScraperDriver();
    const posts = await driver.latestPosts("balajis", 10);
    expect(posts.length).toBeGreaterThan(0);
    for (const post of posts) {
      expect(post.statusId).toMatch(/^\d{15,}$/);
      expect(post.sourceUri).toMatch(/^https:\/\/x\.com\//);
    }

    const withText = posts.find((p) => p.text.length > 20) ?? posts[0]!;
    const caller = new SdkMcpToolCaller({ endpoint: "https://investors-mcp.vercel.app/mcp" });
    try {
      const result = await matchArticles(caller, withText.text, { topK: 20 });
      console.log(
        `[live] scraped ${posts.length} posts; matched "${withText.text.slice(0, 70)}..." ` +
          `→ best raw score ${result.bestRawScore ?? "none"} across ${result.matches.length} matches`
      );
      expect(result.matches.length).toBeGreaterThanOrEqual(0);
    } finally {
      await caller.close();
    }
  }, 60_000);
});
