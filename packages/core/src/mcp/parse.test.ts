import { describe, expect, it } from "vitest";
import {
  collectSupportingParagraphs,
  McpQueryError,
  normalizeArticleMatches,
  parseMcpMatches,
  type McpToolResult,
} from "./parse.js";
import fixtureRaw from "./__fixtures__/queryInvestorContent.sample.json";

const fixture = fixtureRaw as unknown as {
  query: string;
  articleFull: McpToolResult;
  articleParagraph: McpToolResult;
};

const PRIVACY = "https://x.com/ssafavi/status/1901718215799066675";
const OPENDOOR = "https://x.com/ssafavi/status/2023941925263352294";
const ADDRESS = "https://x.com/ssafavi/status/2032150229458543092";

describe("parseMcpMatches (real fixture)", () => {
  it("extracts every match from the article_full payload", () => {
    const matches = parseMcpMatches(fixture.articleFull);
    expect(matches).toHaveLength(4);
    expect(matches[0]?.score).toBeCloseTo(0.74432313, 6);
  });

  it("throws on an MCP error result", () => {
    const errorResult: McpToolResult = {
      isError: true,
      content: [{ type: "text", text: "Input validation error: topK too big" }],
    };
    expect(() => parseMcpMatches(errorResult)).toThrow(McpQueryError);
  });

  it("throws when there is no text content", () => {
    expect(() => parseMcpMatches({ content: [] })).toThrow(/no text payload/);
  });

  it("throws when the payload is not valid JSON", () => {
    const bad: McpToolResult = { content: [{ type: "text", text: "not json {" }] };
    expect(() => parseMcpMatches(bad)).toThrow(/not valid JSON/);
  });

  it("throws when valid JSON fails the payload schema (a match without a score)", () => {
    const bad: McpToolResult = {
      content: [{ type: "text", text: JSON.stringify({ matches: [{ metadata: {} }] }) }],
    };
    expect(() => parseMcpMatches(bad)).toThrow(/schema validation/);
  });
});

describe("normalizeArticleMatches (real fixture)", () => {
  it("dedupes by sourceUri keeping the max score, sorts desc, and normalizes scores", () => {
    const matches = normalizeArticleMatches(parseMcpMatches(fixture.articleFull), 3);
    expect(matches.map((m) => m.sourceUri)).toEqual([PRIVACY, OPENDOOR, ADDRESS]);
    // The two Opendoor rows (0.7340884 and 0.73402345) collapse to the max.
    expect(matches[1]?.rawScore).toBeCloseTo(0.7340884, 6);
    expect(matches.map((m) => m.score)).toEqual([75, 74, 71]);
    for (const m of matches) {
      expect(m.excerpt.length).toBeGreaterThan(0);
      expect(m.contextExcerpt.length).toBeGreaterThan(0);
      expect(m.title.length).toBeGreaterThan(0);
    }
  });

  it("respects the topN cap", () => {
    expect(normalizeArticleMatches(parseMcpMatches(fixture.articleFull), 2)).toHaveLength(2);
  });

  it("returns nothing for an empty match set", () => {
    expect(normalizeArticleMatches([], 3)).toEqual([]);
  });
});

describe("collectSupportingParagraphs (real fixture)", () => {
  it("attaches paragraph passages only for allowed article sourceUris", () => {
    const paragraphs = parseMcpMatches(fixture.articleParagraph);
    const allowed = new Set([PRIVACY.toLowerCase(), OPENDOOR.toLowerCase(), ADDRESS.toLowerCase()]);
    const bySource = collectSupportingParagraphs(paragraphs, allowed);
    // The paragraph fixture matches all belong to the Opendoor article.
    expect([...bySource.keys()]).toEqual([OPENDOOR.toLowerCase()]);
    expect(bySource.get(OPENDOOR.toLowerCase())!.length).toBeGreaterThan(0);
    expect(bySource.get(OPENDOOR.toLowerCase())!.length).toBeLessThanOrEqual(3);
  });

  it("drops passages whose article is not in the allowed set", () => {
    const paragraphs = parseMcpMatches(fixture.articleParagraph);
    const bySource = collectSupportingParagraphs(paragraphs, new Set([PRIVACY.toLowerCase()]));
    expect(bySource.size).toBe(0);
  });
});
