// Text helpers ported verbatim (behavior-preserving) from the investors-mcp
// reference route so match excerpts, task names, and post headers render
// identically to the production pipeline.
// Source: prismteam-ai/investors-mcp app/api/automation/monitor-x/route.ts

/** Collapse all whitespace runs to single spaces and trim. */
export function normalizeWhitespace(value: string): string {
  return value.replace(/\r/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Truncate to a header-length string, cutting at a word boundary when the cut
 * point is past the halfway mark, and appending an ellipsis. Mirrors the
 * reference truncateToHeader (default max length 80).
 */
export function truncateToHeader(text: string, maxLength = 80): string {
  const cleaned = normalizeWhitespace(text);
  if (cleaned.length <= maxLength) return cleaned;
  const truncated = cleaned.slice(0, maxLength);
  const lastSpace = truncated.lastIndexOf(" ");
  if (lastSpace > maxLength * 0.5) {
    return `${truncated.slice(0, lastSpace)}...`;
  }
  return `${truncated}...`;
}
