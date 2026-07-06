import { z } from "zod";
import { normalizeHandle } from "./handle.js";

const AliasesSchema = z
  .object({
    handles: z.array(z.string().transform(normalizeHandle)).default([]),
    authors: z.array(z.string().trim()).default([]),
  })
  .default({ handles: [], authors: [] });

export const WatchAuthorSchema = z.object({
  /** Display name of the watched author (e.g. "Soofi Safavi"). */
  author: z.string().trim().min(1),
  /** Primary X handle; normalized (no `@`, lowercased). */
  handle: z.string().trim().min(1).transform(normalizeHandle),
  /** Optional company/org tag for grouping. */
  company: z.string().trim().default(""),
  /** Alternate handles/names to also treat as this author. */
  aliases: AliasesSchema,
  /** Inactive authors are not polled. */
  active: z.boolean().default(true),
  /**
   * When true, posts from this author are polled and matched but never tasked
   * to Asana (e.g. the corpus author's own posts). Demonstrates the exclusion
   * requirement while keeping config file-managed.
   */
  excludeFromTasking: z.boolean().default(false),
});

export type WatchAuthor = z.infer<typeof WatchAuthorSchema>;

export const WatchlistSchema = z.object({
  authors: z.array(WatchAuthorSchema).default([]),
});

export type Watchlist = z.infer<typeof WatchlistSchema>;

/** Parse a raw watchlist object (parsed YAML) into normalized authors. */
export function parseWatchlist(raw: unknown): Watchlist {
  return WatchlistSchema.parse(raw ?? { authors: [] });
}

/** All handles (primary + alias) that identify a watched author, normalized. */
export function authorHandleSet(author: WatchAuthor): Set<string> {
  return new Set<string>([author.handle, ...author.aliases.handles]);
}
