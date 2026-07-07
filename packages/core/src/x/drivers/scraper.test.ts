import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseJinaProfile, parseJinaStatus, ScraperDriver } from "./scraper.js";

const fixture = readFileSync(
  fileURLToPath(new URL("./__fixtures__/jina-x-balajis.md", import.meta.url)),
  "utf8"
);

describe("parseJinaProfile (real captured x.com page)", () => {
  const posts = parseJinaProfile(fixture, "balajis");

  it("extracts real posts with clean prose and derived timestamps", () => {
    expect(posts.length).toBeGreaterThan(3);
    const newest = posts[0]!;
    expect(newest.statusId).toBe("1977458980776784357"); // sorted newest-first
    expect(newest.text).toContain("Billions of dollars");
    // Prose is cleaned of markdown/media noise.
    expect(newest.text).not.toContain("[Video");
    expect(newest.text).not.toContain("http");
    expect(newest.createdAt).toMatch(/^2025-10/);
    expect(newest.authorHandle).toBe("balajis");
  });

  it("orders posts newest-first by snowflake id", () => {
    for (let i = 1; i < posts.length; i += 1) {
      expect(BigInt(posts[i - 1]!.statusId) > BigInt(posts[i]!.statusId)).toBe(true);
    }
  });

  it("captures referenced originals from a quote tweet", () => {
    const quote = posts.find((p) => p.statusId === "1862751658356490711");
    expect(quote).toBeDefined();
    expect(quote?.contentType).toBe("quote");
    expect(quote?.referencedStatusIds).toContain("1862533342949675120");
  });

  it("attributes every post to the profile author only", () => {
    expect(posts.every((p) => p.authorHandle === "balajis")).toBe(true);
  });
});

describe("parseJinaStatus", () => {
  const md =
    "[@someone](https://x.com/someone) [Oct 1, 2025](https://x.com/someone/status/1800000000000000001) The original post everyone is quoting. [Image 1](https://pbs.twimg.com/x)";

  it("extracts the author and prose of a single status page", () => {
    const post = parseJinaStatus(md, "1800000000000000001");
    expect(post?.authorHandle).toBe("someone");
    expect(post?.text).toBe("The original post everyone is quoting.");
    expect(post?.sourceUri).toBe("https://x.com/someone/status/1800000000000000001");
  });

  it("returns null when the status id is not present", () => {
    expect(parseJinaStatus(md, "1900000000000000009")).toBeNull();
  });
});

describe("ScraperDriver", () => {
  it("reads a profile via the jina reader and returns parsed posts", async () => {
    let calledUrl = "";
    const fetchFn = ((url: string | URL | Request) => {
      calledUrl = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      return Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(fixture),
      } as unknown as Response);
    }) as typeof fetch;

    const driver = new ScraperDriver({ fetchFn });
    const posts = await driver.latestPosts("@Balajis", 3);

    expect(calledUrl).toBe("https://r.jina.ai/https://x.com/balajis");
    expect(posts).toHaveLength(3);
    expect(posts[0]?.statusId).toBe("1977458980776784357");
  });

  it("throws on a non-ok scraper response", async () => {
    const fetchFn = (() =>
      Promise.resolve({
        ok: false,
        status: 429,
        text: () => Promise.resolve("rate limited"),
      } as unknown as Response)) as typeof fetch;
    const driver = new ScraperDriver({ fetchFn });
    await expect(driver.latestPosts("balajis", 5)).rejects.toThrow(/HTTP 429/);
  });

  it("throws a specific, informative error on a 403 (upstream blocking, not an app bug)", async () => {
    const fetchFn = (() =>
      Promise.resolve({
        ok: false,
        status: 403,
        text: () => Promise.resolve("blocked"),
      } as unknown as Response)) as typeof fetch;
    const driver = new ScraperDriver({ fetchFn });
    await expect(driver.latestPosts("ssafavi", 5)).rejects.toThrow(
      /Scraper blocked \(HTTP 403\).*rate-limiting or bot-detection/
    );
  });
});
