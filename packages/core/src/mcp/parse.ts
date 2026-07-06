import { z } from "zod";
import type { ArticleMatch } from "@chatot/shared";
import { normalizeWhitespace, truncateToHeader } from "../util/text.js";
import { normalizeVectorScoreTo100 } from "./score.js";

/** The MCP tool-call result envelope (content array of typed items). */
export interface McpToolResult {
  content?: Array<{ type?: string; text?: string }>;
  isError?: boolean;
}

/** Raised when the MCP returns an error or an unparseable payload. */
export class McpQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpQueryError";
  }
}

// We validate the fields we consume and tolerate everything else the server
// includes (blobKey, dates, company, etc.). Only `score` is required.
const McpMatchSchema = z
  .object({
    score: z.number(),
    metadata: z
      .object({
        title: z.string().optional(),
        sourceUri: z.string().optional(),
        segmentType: z.string().optional(),
        segmentIndex: z.number().optional(),
        segmentCount: z.number().optional(),
      })
      .passthrough()
      .optional(),
    blob: z
      .object({
        content: z.string().optional(),
        title: z.string().optional(),
        sourceUri: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const McpPayloadSchema = z.object({
  matches: z.array(McpMatchSchema).default([]),
  matchCount: z.number().optional(),
  topK: z.number().optional(),
});

export type McpMatch = z.infer<typeof McpMatchSchema>;

/**
 * Extract and validate the queryInvestorContent match array from an MCP tool
 * result. The payload is a JSON string inside the first text content item.
 */
export function parseMcpMatches(result: McpToolResult): McpMatch[] {
  const first = result.content?.find(
    (item) => item.type === "text" && typeof item.text === "string"
  );
  const text = first?.text;
  if (!text) {
    throw new McpQueryError("MCP result contained no text payload");
  }
  if (result.isError) {
    throw new McpQueryError(`MCP returned an error: ${truncateToHeader(text, 300)}`);
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // A validation error from the server arrives as an error string, not JSON.
    throw new McpQueryError(`MCP payload was not valid JSON: ${truncateToHeader(text, 300)}`);
  }

  const parsed = McpPayloadSchema.safeParse(json);
  if (!parsed.success) {
    throw new McpQueryError(`MCP payload failed schema validation: ${parsed.error.message}`);
  }
  return parsed.data.matches;
}

/**
 * Normalize raw article_full matches into ArticleMatch objects: dedupe by
 * lowercased sourceUri keeping the max raw score, sort descending, take the top
 * N. Mirrors the reference getTopSoofiArticleSimilarities.
 */
export function normalizeArticleMatches(matches: readonly McpMatch[], topN = 3): ArticleMatch[] {
  const bySource = new Map<string, ArticleMatch>();

  for (const match of matches) {
    const content = normalizeWhitespace(match.blob?.content ?? "");
    const sourceUri = normalizeWhitespace(match.blob?.sourceUri ?? match.metadata?.sourceUri ?? "");
    if (!sourceUri) continue;

    const rawScore = Number.isFinite(match.score) ? match.score : 0;
    const explicitTitle = normalizeWhitespace(match.metadata?.title ?? match.blob?.title ?? "");
    const title = explicitTitle || truncateToHeader(content || sourceUri);
    const excerpt = content ? truncateToHeader(content, 320) : "";
    const contextExcerpt = content ? truncateToHeader(content, 1600) : excerpt;

    const key = sourceUri.toLowerCase();
    const existing = bySource.get(key);
    if (!existing || rawScore > existing.rawScore) {
      bySource.set(key, {
        rawScore,
        score: normalizeVectorScoreTo100(rawScore),
        title,
        sourceUri,
        excerpt,
        contextExcerpt,
        supportingParagraphs: [],
      });
    }
  }

  return Array.from(bySource.values())
    .sort((left, right) => right.rawScore - left.rawScore)
    .slice(0, topN);
}

/**
 * Collect up to 3 supporting paragraph excerpts per matched article, keyed by
 * lowercased sourceUri and filtered to the allowed article set. Mirrors the
 * reference supportingParagraphsBySource construction.
 */
export function collectSupportingParagraphs(
  paragraphMatches: readonly McpMatch[],
  allowedSourceUrisLower: ReadonlySet<string>
): Map<string, string[]> {
  const bySource = new Map<string, string[]>();
  for (const match of paragraphMatches) {
    const sourceUri = normalizeWhitespace(match.blob?.sourceUri ?? match.metadata?.sourceUri ?? "");
    if (!sourceUri) continue;
    const key = sourceUri.toLowerCase();
    if (!allowedSourceUrisLower.has(key)) continue;

    const content = normalizeWhitespace(match.blob?.content ?? "");
    if (!content) continue;
    const excerpt = truncateToHeader(content, 320);
    if (!excerpt) continue;

    const existing = bySource.get(key) ?? [];
    if (existing.includes(excerpt)) continue;
    if (existing.length >= 3) continue;
    existing.push(excerpt);
    bySource.set(key, existing);
  }
  return bySource;
}
