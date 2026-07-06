/**
 * Canonicalize an X handle for comparison and cursor keys: strip a leading `@`,
 * trim, lowercase. Watched-author matching and dedupe all key off this form.
 */
export function normalizeHandle(handle: string): string {
  return handle.trim().replace(/^@+/, "").toLowerCase();
}
