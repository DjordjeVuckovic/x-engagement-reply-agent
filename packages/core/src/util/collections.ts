/** Keep only the most recent `max` items (the tail), preserving order. */
export function trimRecent(items: readonly string[], max: number): string[] {
  if (max <= 0) return [];
  if (items.length <= max) return [...items];
  return items.slice(items.length - max);
}

/** Deduplicate strings case-insensitively, preserving first-seen order. */
export function uniqueLower(items: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
