// Similarity-score normalization ported verbatim from the investors-mcp
// reference (route.ts normalizeVectorScoreTo100 / clampRelevanceScore) so the
// displayed 1-100 scores match the production pipeline exactly.

/** Round to an integer relevance score in [1, 100], defaulting on garbage. */
export function clampRelevanceScore(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  const rounded = Math.round(value);
  if (rounded < 1) return 1;
  if (rounded > 100) return 100;
  return rounded;
}

/**
 * Map a raw similarity score to a 1-100 display score. Cosine scores in [0, 1]
 * map to 1 + round(raw * 99); scores already in a 1-100 range pass through.
 */
export function normalizeVectorScoreTo100(rawScore: number): number {
  if (!Number.isFinite(rawScore)) return 1;
  if (rawScore >= 0 && rawScore <= 1) {
    return clampRelevanceScore(Math.round(1 + rawScore * 99), 1);
  }
  if (rawScore >= -1 && rawScore <= 1) {
    return clampRelevanceScore(Math.round(1 + ((rawScore + 1) / 2) * 99), 1);
  }
  if (rawScore > 1 && rawScore <= 100) {
    return clampRelevanceScore(Math.round(rawScore), 1);
  }
  if (rawScore > 100) return 100;
  return 1;
}
