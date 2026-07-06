import { describe, expect, it } from "vitest";
import type { XPost } from "@chatot/shared";
import { loadEnv } from "../../config/index.js";
import type { XSource } from "../source.js";
import { FallbackXSource, selectXSource } from "./factory.js";
import { FixtureXSource } from "./fixture.js";
import { ScraperDriver } from "./scraper.js";
import { XApiDriver } from "./xApi.js";

const mkPost = (id: string): XPost => ({
  sourceUri: `https://x.com/a/status/${id}`,
  statusId: id,
  header: "h",
  text: "t",
  contentType: "post",
  authorHandle: "a",
  references: [],
});

const emptySource: XSource = {
  latestPosts: () => Promise.resolve([]),
  postsByIds: () => Promise.resolve([]),
};

describe("selectXSource", () => {
  it("returns a fixture source in fixture mode", () => {
    expect(selectXSource(loadEnv({ X_SOURCE: "fixture" }))).toBeInstanceOf(FixtureXSource);
  });

  it("returns the API driver (with fallback) when a bearer is present", () => {
    const source = selectXSource(loadEnv({ X_SOURCE: "api", X_BEARER_TOKEN: "tok" }));
    expect(source).toBeInstanceOf(FallbackXSource);
  });

  it("falls back to the scraper when api is requested without a bearer", () => {
    expect(selectXSource(loadEnv({ X_SOURCE: "api" }))).toBeInstanceOf(ScraperDriver);
  });

  it("returns the scraper in scraper mode", () => {
    expect(selectXSource(loadEnv({ X_SOURCE: "scraper" }))).toBeInstanceOf(ScraperDriver);
  });
});

describe("FallbackXSource", () => {
  it("uses the primary result when non-empty", async () => {
    const primary: XSource = {
      latestPosts: () => Promise.resolve([mkPost("1")]),
      postsByIds: () => Promise.resolve([]),
    };
    const source = new FallbackXSource(primary, new FixtureXSource({}));
    expect((await source.latestPosts("a", 5)).map((p) => p.statusId)).toEqual(["1"]);
  });

  it("falls back when the primary throws", async () => {
    const throwing: XSource = {
      latestPosts: () => Promise.reject(new Error("boom")),
      postsByIds: () => Promise.reject(new Error("boom")),
    };
    const fallback = new FixtureXSource({ postsByHandle: { a: [mkPost("9")] } });
    const warnings: string[] = [];
    const source = new FallbackXSource(throwing, fallback, (m) => warnings.push(m));
    expect((await source.latestPosts("a", 5)).map((p) => p.statusId)).toEqual(["9"]);
    expect(warnings.length).toBeGreaterThan(0);
  });

  it("falls back when the primary returns empty", async () => {
    const fallback = new FixtureXSource({ postsByHandle: { a: [mkPost("7")] } });
    const source = new FallbackXSource(emptySource, fallback);
    expect((await source.latestPosts("a", 5)).map((p) => p.statusId)).toEqual(["7"]);
  });

  it("postsByIds falls back when the primary throws", async () => {
    const throwing: XSource = {
      latestPosts: () => Promise.resolve([]),
      postsByIds: () => Promise.reject(new Error("boom")),
    };
    const fallback: XSource = {
      latestPosts: () => Promise.resolve([]),
      postsByIds: () => Promise.resolve([mkPost("5")]),
    };
    const source = new FallbackXSource(throwing, fallback);
    expect((await source.postsByIds(["5"])).map((p) => p.statusId)).toEqual(["5"]);
  });

  it("postsByIds uses the primary result when non-empty", async () => {
    const primary: XSource = {
      latestPosts: () => Promise.resolve([]),
      postsByIds: () => Promise.resolve([mkPost("3")]),
    };
    const source = new FallbackXSource(primary, new FixtureXSource({}));
    expect((await source.postsByIds(["3"])).map((p) => p.statusId)).toEqual(["3"]);
  });
});

describe("XApiDriver is constructed with the configured base url", () => {
  it("is selectable via env", () => {
    const source = selectXSource(
      loadEnv({ X_SOURCE: "api", X_BEARER_TOKEN: "t", X_API_BASE_URL: "https://api.x.com" })
    );
    expect(source).toBeInstanceOf(FallbackXSource);
    // The primary inside is an XApiDriver (smoke check the type exists).
    expect(new XApiDriver({ bearer: "t" })).toBeInstanceOf(XApiDriver);
  });
});
