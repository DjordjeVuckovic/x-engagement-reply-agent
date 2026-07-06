import { describe, expect, it } from "vitest";
import { compareStatusIdsDesc, snowflakeToIso, snowflakeToMs } from "./snowflake.js";

describe("snowflake", () => {
  it("decodes a real status id to its creation time", () => {
    // 1977458980776784357 was posted Oct 12, 2025 (per the captured fixture).
    expect(snowflakeToIso("1977458980776784357")).toMatch(/^2025-10-1[12]/);
  });

  it("returns null/undefined for non-status ids", () => {
    expect(snowflakeToMs("not-a-number")).toBeNull();
    expect(snowflakeToMs("123")).toBeNull();
    expect(snowflakeToIso("nope")).toBeUndefined();
  });

  it("orders status ids newest-first", () => {
    const ids = ["1479264202023858176", "1977458980776784357", "1862751658356490711"];
    expect([...ids].sort(compareStatusIdsDesc)).toEqual([
      "1977458980776784357",
      "1862751658356490711",
      "1479264202023858176",
    ]);
  });
});
