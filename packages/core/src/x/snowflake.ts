// X status ids are Snowflake ids that encode their creation time. This lets us
// derive timestamps and a reliable newest-first ordering even from a scraper
// whose output is not chronological.
const TWITTER_EPOCH_MS = 1_288_834_974_657n;

/** Milliseconds since the Unix epoch encoded in a status id, or null. */
export function snowflakeToMs(statusId: string): number | null {
  if (!/^\d{15,}$/.test(statusId)) return null;
  try {
    return Number((BigInt(statusId) >> 22n) + TWITTER_EPOCH_MS);
  } catch {
    return null;
  }
}

/** ISO timestamp encoded in a status id, or undefined when unparseable. */
export function snowflakeToIso(statusId: string): string | undefined {
  const ms = snowflakeToMs(statusId);
  return ms === null ? undefined : new Date(ms).toISOString();
}

/** Compare two status ids by their Snowflake value (newest first). */
export function compareStatusIdsDesc(a: string, b: string): number {
  const av = BigInt(a);
  const bv = BigInt(b);
  if (av === bv) return 0;
  return bv > av ? 1 : -1;
}
