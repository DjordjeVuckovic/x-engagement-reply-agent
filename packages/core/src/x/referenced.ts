import type { PostReference, XPost } from "@chatot/shared";
import type { XSource } from "./source.js";

export interface ReferencedOptions {
  /** Max chain depth to traverse (default 2). */
  depthCap: number;
  /** Max total referenced statuses to fetch across the run (default 50). */
  totalCap: number;
}

interface QueueItem {
  statusId: string;
  depth: number;
  reference: PostReference;
}

const isStatusId = (id: string): boolean => /^\d+$/.test(id);

function dedupeReferences(refs: readonly PostReference[]): PostReference[] {
  const seen = new Set<string>();
  const out: PostReference[] = [];
  for (const ref of refs) {
    const key = `${ref.sourceUri.toLowerCase()}|${ref.statusId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

/**
 * Enrich a set of posts by a watched author with the ORIGINAL posts they reply
 * to / quote. Originals authored by a NON-watched author become task-only posts
 * (referenceIngestOnly), attributed back to the watcher who engaged them.
 * Originals by watched authors are traversed for deeper references but not
 * themselves tasked (their own polling covers them). Bounded by depth and total
 * caps. Mirrors the reference fetchReferencedOriginalPosts, generalized over the
 * XSource driver.
 */
export async function fetchReferencedOriginals(
  source: XSource,
  posts: readonly XPost[],
  sourceWatch: { author: string; handle: string },
  watchedHandles: ReadonlySet<string>,
  opts: ReferencedOptions
): Promise<XPost[]> {
  const results = new Map<string, XPost>();
  const attributions = new Map<string, PostReference[]>();
  const fetched = new Set<string>();
  let queue: QueueItem[] = [];

  for (const post of posts) {
    for (const rawId of post.referencedStatusIds ?? []) {
      if (!isStatusId(rawId) || rawId === post.statusId) continue;
      queue.push({
        statusId: rawId,
        depth: 1,
        reference: {
          author: sourceWatch.author,
          handle: sourceWatch.handle.toLowerCase(),
          sourceUri: post.sourceUri,
          statusId: post.statusId,
        },
      });
    }
  }

  while (queue.length > 0 && fetched.size < opts.totalCap) {
    const pending = queue.filter((item) => !fetched.has(item.statusId));
    queue = [];
    if (pending.length === 0) break;

    const remaining = opts.totalCap - fetched.size;
    const batch = pending.slice(0, Math.max(0, remaining));
    const ids = [...new Set(batch.map((item) => item.statusId))];
    if (ids.length === 0) break;

    const originals = await source.postsByIds(ids);
    const byId = new Map(originals.map((post) => [post.statusId, post]));

    for (const item of batch) {
      fetched.add(item.statusId);
      const original = byId.get(item.statusId);
      if (!original) continue;

      const attrs = attributions.get(item.statusId) ?? [];
      attrs.push(item.reference);
      attributions.set(item.statusId, attrs);

      const isWatched = watchedHandles.has(original.authorHandle.toLowerCase());
      if (!isWatched && !results.has(item.statusId)) {
        results.set(item.statusId, {
          ...original,
          contentType: "reference",
          referenceIngestOnly: true,
          references: [],
        });
      }

      if (item.depth < opts.depthCap) {
        for (const childId of original.referencedStatusIds ?? []) {
          if (!isStatusId(childId) || childId === item.statusId) continue;
          queue.push({
            statusId: childId,
            depth: item.depth + 1,
            reference: {
              author: original.authorName || original.authorHandle,
              handle: original.authorHandle.toLowerCase(),
              sourceUri: original.sourceUri,
              statusId: original.statusId,
            },
          });
        }
      }
    }
  }

  for (const [statusId, post] of results) {
    post.references = dedupeReferences(attributions.get(statusId) ?? []);
  }
  return [...results.values()];
}
