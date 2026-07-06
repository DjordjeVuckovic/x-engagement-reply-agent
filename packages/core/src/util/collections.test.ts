import { describe, expect, it } from "vitest";
import { trimRecent, uniqueLower } from "./collections.js";

describe("trimRecent", () => {
  it("keeps the most recent items (the tail)", () => {
    expect(trimRecent(["a", "b", "c", "d"], 2)).toEqual(["c", "d"]);
  });

  it("returns everything when under the cap", () => {
    expect(trimRecent(["a", "b"], 5)).toEqual(["a", "b"]);
  });

  it("returns empty for a non-positive cap", () => {
    expect(trimRecent(["a"], 0)).toEqual([]);
  });
});

describe("uniqueLower", () => {
  it("dedupes case-insensitively, keeping first-seen order and casing", () => {
    expect(uniqueLower(["A", "b", "a", "B", "c"])).toEqual(["A", "b", "c"]);
  });
});
