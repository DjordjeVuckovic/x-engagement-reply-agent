import type { ArticleMatch } from "@chatot/shared";

// Threshold gates on RAW similarity scores, ported from the investors-mcp
// reference. Two independent gates:
//   - asanaTaskSimilarityThreshold gates parent-task creation (0 = disabled)
//   - articleSimilarityThreshold gates per-article reply subtasks

/** The highest raw score among matches, or null when there are none. */
export function bestRawScoreOf(matches: readonly ArticleMatch[]): number | null {
  if (matches.length === 0) return null;
  return matches.reduce((best, m) => (m.rawScore > best ? m.rawScore : best), matches[0]!.rawScore);
}

/**
 * Whether a parent Asana task may be created. A threshold of 0 (or below)
 * disables the gate — a task is allowed whenever other checks pass. Otherwise
 * the best raw score must meet the threshold.
 * Mirrors: `asanaTaskSimilarityThreshold > 0 && (best === null || best < threshold)` → skip.
 */
export function gateParentTask(bestRawScore: number | null, threshold: number): boolean {
  if (threshold <= 0) return true;
  return bestRawScore !== null && bestRawScore >= threshold;
}

/** The subset of matches at or above the per-article recommendation threshold. */
export function qualifyArticles(
  matches: readonly ArticleMatch[],
  articleThreshold: number
): ArticleMatch[] {
  return matches.filter((m) => m.rawScore >= articleThreshold);
}
