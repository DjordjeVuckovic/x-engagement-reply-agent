import { describe, expect, it } from "vitest";
import type { XPost } from "@chatot/shared";
import { fetchReferencedOriginals } from "./referenced.js";
import { FixtureXSource } from "./drivers/fixture.js";

const mkPost = (statusId: string, authorHandle: string, referencedStatusIds?: string[]): XPost => ({
  sourceUri: `https://x.com/${authorHandle}/status/${statusId}`,
  statusId,
  header: `post ${statusId}`,
  text: `text ${statusId}`,
  contentType: "post",
  authorHandle,
  authorName: authorHandle,
  references: [],
  referencedStatusIds,
});

const balaji = { author: "Balaji", handle: "balajis" };
const opts = { depthCap: 2, totalCap: 50 };

describe("fetchReferencedOriginals", () => {
  it("creates a task-only post for a non-watched original, attributed to the watcher", async () => {
    const source = new FixtureXSource({ postsById: { "50": mkPost("50", "someone") } });
    const p1 = mkPost("100", "balajis", ["50"]);

    const result = await fetchReferencedOriginals(source, [p1], balaji, new Set(["balajis"]), opts);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      statusId: "50",
      referenceIngestOnly: true,
      contentType: "reference",
    });
    expect(result[0]?.references).toEqual([
      { author: "Balaji", handle: "balajis", sourceUri: p1.sourceUri, statusId: "100" },
    ]);
  });

  it("does not task originals authored by a watched author", async () => {
    const source = new FixtureXSource({ postsById: { "60": mkPost("60", "naval") } });
    const p1 = mkPost("100", "balajis", ["60"]);

    const result = await fetchReferencedOriginals(
      source,
      [p1],
      balaji,
      new Set(["balajis", "naval"]),
      opts
    );
    expect(result).toEqual([]);
  });

  it("respects the depth cap when traversing a chain", async () => {
    const source = new FixtureXSource({
      postsById: {
        "50": mkPost("50", "someone", ["40"]),
        "40": mkPost("40", "other", ["30"]),
        "30": mkPost("30", "third"),
      },
    });
    const p1 = mkPost("100", "balajis", ["50"]);

    const depth1 = await fetchReferencedOriginals(source, [p1], balaji, new Set(["balajis"]), {
      depthCap: 1,
      totalCap: 50,
    });
    expect(depth1.map((p) => p.statusId)).toEqual(["50"]);

    const depth2 = await fetchReferencedOriginals(source, [p1], balaji, new Set(["balajis"]), {
      depthCap: 2,
      totalCap: 50,
    });
    expect(depth2.map((p) => p.statusId).sort()).toEqual(["40", "50"]);
  });

  it("respects the total cap on referenced fetches", async () => {
    const source = new FixtureXSource({
      postsById: {
        "50": mkPost("50", "a"),
        "51": mkPost("51", "b"),
        "52": mkPost("52", "c"),
      },
    });
    const p1 = mkPost("100", "balajis", ["50", "51", "52"]);

    const result = await fetchReferencedOriginals(source, [p1], balaji, new Set(["balajis"]), {
      depthCap: 2,
      totalCap: 2,
    });
    expect(result).toHaveLength(2);
  });

  it("skips referenced ids missing from the source", async () => {
    const source = new FixtureXSource({ postsById: { "50": mkPost("50", "someone") } });
    const p1 = mkPost("100", "balajis", ["50", "999"]);

    const result = await fetchReferencedOriginals(source, [p1], balaji, new Set(["balajis"]), opts);
    expect(result.map((p) => p.statusId)).toEqual(["50"]);
  });

  it("merges attributions when two posts reference the same original", async () => {
    const source = new FixtureXSource({ postsById: { "50": mkPost("50", "someone") } });
    const p1 = mkPost("100", "balajis", ["50"]);
    const p2 = mkPost("200", "balajis", ["50"]);

    const result = await fetchReferencedOriginals(
      source,
      [p1, p2],
      balaji,
      new Set(["balajis"]),
      opts
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.references.map((r) => r.statusId).sort()).toEqual(["100", "200"]);
  });

  it("ignores non-numeric and self-referential ids", async () => {
    const source = new FixtureXSource({ postsById: { "50": mkPost("50", "someone") } });
    const p1 = mkPost("100", "balajis", ["not-an-id", "100", "50"]);

    const result = await fetchReferencedOriginals(source, [p1], balaji, new Set(["balajis"]), opts);
    expect(result.map((p) => p.statusId)).toEqual(["50"]);
  });
});
