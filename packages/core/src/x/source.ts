import type { XPost } from "@chatot/shared";

/**
 * Abstraction over an X data source. Concrete drivers (X API v2, HTML scraper,
 * fixtures) implement this so polling, detection, and referenced-post
 * enrichment stay driver-agnostic and unit-testable.
 */
export interface XSource {
  /** Latest posts for a handle, NEWEST first, up to `max`. */
  latestPosts(handle: string, max: number): Promise<XPost[]>;
  /** Fetch specific posts by status id (referenced-original enrichment). */
  postsByIds(ids: string[]): Promise<XPost[]>;
}
