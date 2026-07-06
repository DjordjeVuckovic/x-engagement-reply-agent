import { describe, expect, it } from "vitest";
import { findQuotedPhrase, validateDraft } from "./validate.js";

const CONTEXT =
  "Truth becomes programmable when property records leave their silos and are verifiable.";

describe("findQuotedPhrase", () => {
  it("returns a double-quoted phrase that appears in the context", () => {
    expect(findQuotedPhrase('I argue "truth becomes programmable" here.', CONTEXT)).toBe(
      "truth becomes programmable"
    );
  });

  it("matches curly quotes too", () => {
    expect(findQuotedPhrase("She said “verifiable” today.", CONTEXT)).toBe("verifiable");
  });

  it("returns undefined when the quoted phrase is not grounded in context", () => {
    expect(findQuotedPhrase('I said "quantum tunnelling" once.', CONTEXT)).toBeUndefined();
  });
});

describe("validateDraft", () => {
  const base = { context: CONTEXT, endWithQuestion: true };

  it("accepts a grounded, question-ending, in-budget draft", () => {
    const draft =
      'I keep saying "truth becomes programmable" — what breaks if liens are verifiable?';
    const result = validateDraft(draft, base);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.quotedPhrase).toBe("truth becomes programmable");
    expect(result.endsWithQuestion).toBe(true);
  });

  it("flags a draft over the character budget", () => {
    const long = `"verifiable" ${"x".repeat(300)}?`;
    const result = validateDraft(long, base);
    expect(result.valid).toBe(false);
    expect(result.issues).toContain("over-280-chars");
  });

  it("flags a missing trailing question when required", () => {
    const result = validateDraft('I said "verifiable" plainly.', base);
    expect(result.issues).toContain("missing-question");
    expect(result.valid).toBe(false);
  });

  it("does not require a question when the slot overrides it", () => {
    const result = validateDraft('I said "verifiable" plainly.', {
      context: CONTEXT,
      endWithQuestion: false,
    });
    expect(result.issues).not.toContain("missing-question");
    expect(result.valid).toBe(true);
  });

  it("flags an ungrounded quote", () => {
    const result = validateDraft('I said "cold fusion" today?', base);
    expect(result.issues).toContain("no-grounded-quote");
    expect(result.quotedPhrase).toBeUndefined();
    expect(result.valid).toBe(false);
  });

  it("flags an empty draft", () => {
    const result = validateDraft("   ", base);
    expect(result.issues).toContain("empty");
    expect(result.valid).toBe(false);
  });
});
