import type { ArticleMatch } from "@chatot/shared";
import type { McpToolCaller } from "./caller.js";
import { collectSupportingParagraphs, normalizeArticleMatches, parseMcpMatches } from "./parse.js";
import { bestRawScoreOf } from "./thresholds.js";

/** The required article-matching filters — the hard MCP access boundary. */
export const SOOFI_QUERY_FILTERS = {
  author: "Soofi Safavi",
  contentType: "article",
} as const;

const QUERY_TOOL = "queryInvestorContent";
/** Cap the query text sent as the embedding query. */
const QUERY_MAX_CHARS = 4000;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export interface MatchOptions {
  /** Requested topK; clamped to [1, maxTopK]. */
  topK: number;
  /** Schema cap for topK (the server hard-rejects above this). Default 20. */
  maxTopK?: number;
  /** Fetch paragraph-level supporting passages. Default true. */
  withSupportingParagraphs?: boolean;
  /** Number of top articles to return. Default 3. */
  topN?: number;
  /** Optional sink for non-fatal warnings (e.g. paragraph lookup failed). */
  onWarning?: (message: string) => void;
}

export interface MatchResult {
  matches: ArticleMatch[];
  bestRawScore: number | null;
}

/**
 * Match a post against Soofi's article corpus via the hosted investors-mcp.
 * Runs the article_full query, normalizes/dedupes to the top articles, then
 * enriches with paragraph-level supporting passages (non-fatal on failure).
 * Throws McpQueryError if the primary article query fails.
 */
export async function matchArticles(
  caller: McpToolCaller,
  postText: string,
  opts: MatchOptions
): Promise<MatchResult> {
  const query = postText.trim().slice(0, QUERY_MAX_CHARS);
  if (!query) {
    return { matches: [], bestRawScore: null };
  }

  const maxTopK = opts.maxTopK ?? 20;
  const topK = clamp(opts.topK, 1, maxTopK);
  const topN = opts.topN ?? 3;

  const fullResult = await caller.callTool(QUERY_TOOL, {
    query,
    ...SOOFI_QUERY_FILTERS,
    segmentType: "article_full",
    topK,
  });
  const matches = normalizeArticleMatches(parseMcpMatches(fullResult), topN);

  if ((opts.withSupportingParagraphs ?? true) && matches.length > 0) {
    const paragraphTopK = clamp(Math.max(matches.length * 6, 12), 1, maxTopK);
    try {
      const paragraphResult = await caller.callTool(QUERY_TOOL, {
        query,
        ...SOOFI_QUERY_FILTERS,
        segmentType: "article_paragraph",
        topK: paragraphTopK,
      });
      const allowed = new Set(matches.map((m) => m.sourceUri.toLowerCase()));
      const passages = collectSupportingParagraphs(parseMcpMatches(paragraphResult), allowed);
      for (const match of matches) {
        match.supportingParagraphs = passages.get(match.sourceUri.toLowerCase()) ?? [];
      }
    } catch (error) {
      opts.onWarning?.(
        `Paragraph passage lookup failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  return { matches, bestRawScore: bestRawScoreOf(matches) };
}
