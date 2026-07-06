import type { XPost } from "@chatot/shared";
import { normalizeHandle } from "@chatot/shared";
import type { XSource } from "../source.js";

export interface XFixture {
  /** Posts per handle, NEWEST first. Keyed by normalized handle. */
  postsByHandle?: Record<string, XPost[]>;
  /** Individual posts addressable by status id (for referenced enrichment). */
  postsById?: Record<string, XPost>;
}

/**
 * Fixture-backed X source for tests and credential-free operation. Serves
 * pre-supplied posts; performs no network I/O. Handles are normalized so
 * lookups match regardless of `@`/case.
 */
export class FixtureXSource implements XSource {
  private readonly byHandle: Record<string, XPost[]>;
  private readonly byId: Record<string, XPost>;

  constructor(fixture: XFixture) {
    this.byHandle = {};
    for (const [handle, posts] of Object.entries(fixture.postsByHandle ?? {})) {
      this.byHandle[normalizeHandle(handle)] = posts;
    }
    this.byId = fixture.postsById ?? {};
    // Ensure every by-handle post is also addressable by id.
    for (const posts of Object.values(this.byHandle)) {
      for (const post of posts) {
        this.byId[post.statusId] ??= post;
      }
    }
  }

  latestPosts(handle: string, max: number): Promise<XPost[]> {
    const posts = this.byHandle[normalizeHandle(handle)] ?? [];
    return Promise.resolve(posts.slice(0, Math.max(0, max)));
  }

  postsByIds(ids: string[]): Promise<XPost[]> {
    const out: XPost[] = [];
    for (const id of ids) {
      const post = this.byId[id];
      if (post) out.push(post);
    }
    return Promise.resolve(out);
  }
}
