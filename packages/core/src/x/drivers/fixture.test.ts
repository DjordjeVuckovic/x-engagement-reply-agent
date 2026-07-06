import { describe, expect, it } from "vitest";
import type { XPost } from "@chatot/shared";
import { FixtureXSource } from "./fixture.js";

const mkPost = (statusId: string, authorHandle = "balajis"): XPost => ({
  sourceUri: `https://x.com/${authorHandle}/status/${statusId}`,
  statusId,
  header: `post ${statusId}`,
  text: `text ${statusId}`,
  contentType: "post",
  authorHandle,
  references: [],
});

describe("FixtureXSource", () => {
  it("serves posts for a handle regardless of @ or case, capped at max", async () => {
    const source = new FixtureXSource({
      postsByHandle: { Balajis: [mkPost("3"), mkPost("2"), mkPost("1")] },
    });
    expect((await source.latestPosts("@balajis", 2)).map((p) => p.statusId)).toEqual(["3", "2"]);
    expect(await source.latestPosts("unknown", 5)).toEqual([]);
  });

  it("resolves posts by id, including those provided via postsByHandle", async () => {
    const source = new FixtureXSource({
      postsByHandle: { balajis: [mkPost("3")] },
      postsById: { "9": mkPost("9", "naval") },
    });
    const found = await source.postsByIds(["3", "9", "missing"]);
    expect(found.map((p) => p.statusId)).toEqual(["3", "9"]);
  });
});
