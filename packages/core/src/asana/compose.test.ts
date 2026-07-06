import { describe, expect, it } from "vitest";
import { buildComposeUrl } from "./compose.js";

describe("buildComposeUrl", () => {
  it("builds an intent link with the reply target and encoded text", () => {
    expect(buildComposeUrl({ statusId: "123", text: 'reply "x" now' })).toBe(
      "https://twitter.com/intent/tweet?in_reply_to=123&text=reply+%22x%22+now"
    );
  });

  it("returns empty when the status id is missing", () => {
    expect(buildComposeUrl({ statusId: "", text: "hello" })).toBe("");
  });

  it("returns empty when the text is blank", () => {
    expect(buildComposeUrl({ statusId: "1", text: "   " })).toBe("");
  });
});
