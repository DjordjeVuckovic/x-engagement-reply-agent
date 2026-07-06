import { describe, expect, it } from "vitest";
import { authorHandleSet, parseWatchlist } from "./watchlist.js";

describe("parseWatchlist", () => {
  it("normalizes handles (strips @, lowercases) and applies defaults", () => {
    const watchlist = parseWatchlist({
      authors: [{ author: "Soofi Safavi", handle: "@SSafavi" }],
    });
    expect(watchlist.authors[0]).toEqual({
      author: "Soofi Safavi",
      handle: "ssafavi",
      company: "",
      aliases: { handles: [], authors: [] },
      active: true,
      excludeFromTasking: false,
    });
  });

  it("normalizes alias handles too", () => {
    const watchlist = parseWatchlist({
      authors: [
        {
          author: "Jane Doe",
          handle: "janedoe",
          aliases: { handles: ["@Jane_D", "JANEDOE2"], authors: ["J. Doe"] },
        },
      ],
    });
    expect(watchlist.authors[0]?.aliases).toEqual({
      handles: ["jane_d", "janedoe2"],
      authors: ["J. Doe"],
    });
  });

  it("carries the excludeFromTasking flag for the corpus author", () => {
    const watchlist = parseWatchlist({
      authors: [{ author: "Soofi Safavi", handle: "ssafavi", excludeFromTasking: true }],
    });
    expect(watchlist.authors[0]?.excludeFromTasking).toBe(true);
  });

  it("treats a missing or empty document as an empty watchlist", () => {
    expect(parseWatchlist(undefined).authors).toEqual([]);
    expect(parseWatchlist({}).authors).toEqual([]);
  });

  it("requires an author display name", () => {
    expect(() => parseWatchlist({ authors: [{ handle: "nobody" }] })).toThrow();
  });
});

describe("authorHandleSet", () => {
  it("includes the primary handle plus every alias handle", () => {
    const [author] = parseWatchlist({
      authors: [
        { author: "Jane Doe", handle: "janedoe", aliases: { handles: ["jane_d"], authors: [] } },
      ],
    }).authors;
    expect(author).toBeDefined();
    expect(authorHandleSet(author!)).toEqual(new Set(["janedoe", "jane_d"]));
  });
});
