import { describe, expect, it } from "vitest";
import { parseFrontmatter } from "./frontmatter.js";

describe("parseFrontmatter", () => {
  it("returns an empty object and the trimmed body when there is no frontmatter", () => {
    expect(parseFrontmatter("  Draft a reply.\n")).toEqual({
      data: {},
      content: "Draft a reply.",
    });
  });

  it("parses a leading YAML frontmatter block and strips it from the body", () => {
    const raw =
      "---\nlabel: Respectful Challenge\nendWithQuestion: false\n---\nChallenge the claim.";
    expect(parseFrontmatter(raw)).toEqual({
      data: { label: "Respectful Challenge", endWithQuestion: false },
      content: "Challenge the claim.",
    });
  });

  it("normalizes CRLF line endings before parsing", () => {
    const raw = "---\r\nlabel: Agree\r\n---\r\nAgree and extend.";
    expect(parseFrontmatter(raw)).toEqual({
      data: { label: "Agree" },
      content: "Agree and extend.",
    });
  });

  it("treats an unterminated frontmatter fence as plain body", () => {
    const raw = "---\nlabel: broken\nstill body";
    expect(parseFrontmatter(raw)).toEqual({
      data: {},
      content: "---\nlabel: broken\nstill body",
    });
  });

  it("does not treat a mid-body horizontal rule as frontmatter", () => {
    const raw = "First line.\n\n---\n\nSecond line.";
    expect(parseFrontmatter(raw).data).toEqual({});
    expect(parseFrontmatter(raw).content).toBe("First line.\n\n---\n\nSecond line.");
  });
});
