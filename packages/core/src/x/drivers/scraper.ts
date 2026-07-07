import type { XPost } from "@chatot/shared";
import { normalizeHandle } from "@chatot/shared";
import { truncateToHeader } from "../../util/text.js";
import { compareStatusIdsDesc, snowflakeToIso } from "../snowflake.js";
import type { XSource } from "../source.js";

type FetchFn = typeof fetch;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ANY_STATUS_RE = /https:\/\/(?:x|twitter)\.com\/(\w+)\/status\/(\d{15,})/gi;

/** Extract the prose of a tweet line following its date link, dropping media. */
function extractProse(line: string, statusId: string): string {
  const marker = `/status/${statusId})`;
  const idx = line.indexOf(marker);
  let rest = idx >= 0 ? line.slice(idx + marker.length) : line;
  rest = rest.trim();
  // Cut at the first markdown link/image/media marker after the prose.
  const cut = rest.search(/\s\[[^\]]*\]\(|\s!\[|\s\[Video|\s\[Image/);
  if (cut >= 0) rest = rest.slice(0, cut);
  return truncateToHeader(rest, 2000);
}

/**
 * Parse a jina.ai-rendered x.com profile page into XPosts. Each list item that
 * links to the profile author's own status is one tweet; other-author status
 * links in the same item are referenced originals (quotes/replies). Output is
 * re-sorted newest-first by Snowflake id, correcting the scraper's non-chron
 * ordering. Best-effort by nature — the parser tolerates missing text/media.
 */
export function parseJinaProfile(markdown: string, handle: string): XPost[] {
  const norm = normalizeHandle(handle);
  const selfStatusRe = new RegExp(
    `https://(?:x|twitter)\\.com/${escapeRegex(norm)}/status/(\\d{15,})`,
    "i"
  );
  const posts: XPost[] = [];
  const seen = new Set<string>();

  for (const rawLine of markdown.split("\n")) {
    const line = rawLine.trim();
    if (!line.startsWith("*")) continue;
    const self = selfStatusRe.exec(line);
    if (!self) continue;
    const statusId = self[1]!;
    if (seen.has(statusId)) continue;
    seen.add(statusId);

    const text = extractProse(line, statusId);
    const referenced = new Set<string>();
    for (const match of line.matchAll(ANY_STATUS_RE)) {
      const otherHandle = match[1]!.toLowerCase();
      const otherId = match[2]!;
      if (otherHandle !== norm && otherId !== statusId) referenced.add(otherId);
    }

    posts.push({
      sourceUri: `https://x.com/${norm}/status/${statusId}`,
      statusId,
      header: truncateToHeader(text),
      text,
      contentType: referenced.size > 0 ? "quote" : "post",
      authorHandle: norm,
      createdAt: snowflakeToIso(statusId),
      references: [],
      referencedStatusIds: [...referenced],
    });
  }

  return posts.sort((a, b) => compareStatusIdsDesc(a.statusId, b.statusId));
}

/** Parse a jina.ai-rendered single-status page into one XPost (best-effort). */
export function parseJinaStatus(markdown: string, statusId: string): XPost | null {
  const re = new RegExp(
    `https://(?:x|twitter)\\.com/(\\w+)/status/${escapeRegex(statusId)}\\b`,
    "i"
  );
  const match = re.exec(markdown);
  if (!match) return null;
  const handle = normalizeHandle(match[1]!);
  // Find the line that carries this status and extract its prose.
  const line = markdown.split("\n").find((l) => l.includes(`/status/${statusId}`)) ?? markdown;
  const text = extractProse(line.trim(), statusId);
  return {
    sourceUri: `https://x.com/${handle}/status/${statusId}`,
    statusId,
    header: truncateToHeader(text),
    text,
    contentType: "post",
    authorHandle: handle,
    createdAt: snowflakeToIso(statusId),
    references: [],
    referencedStatusIds: [],
  };
}

export interface ScraperOptions {
  /** jina.ai reader base URL (proxies x.com pages). */
  jinaBase?: string;
  fetchFn?: FetchFn;
  timeoutMs?: number;
}

/**
 * Credential-free X source backed by the jina.ai reader over x.com. Returns
 * real posts without an API key, but the logged-out view is a non-chronological
 * sample and rate-limited — pair with XApiDriver for reliable live polling.
 */
export class ScraperDriver implements XSource {
  private readonly jinaBase: string;
  private readonly fetchFn: FetchFn;
  private readonly timeoutMs: number;

  constructor(options: ScraperOptions = {}) {
    this.jinaBase = (options.jinaBase ?? "https://r.jina.ai").replace(/\/$/, "");
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  async latestPosts(handle: string, max: number): Promise<XPost[]> {
    const markdown = await this.read(`https://x.com/${normalizeHandle(handle)}`);
    return parseJinaProfile(markdown, handle).slice(0, Math.max(0, max));
  }

  async postsByIds(ids: string[]): Promise<XPost[]> {
    const out: XPost[] = [];
    // Bound the number of extra scrapes for referenced enrichment.
    for (const id of ids.slice(0, 10)) {
      try {
        const markdown = await this.read(`https://x.com/i/status/${id}`);
        const post = parseJinaStatus(markdown, id);
        if (post) out.push(post);
      } catch {
        // Best-effort: skip unreadable referenced originals.
      }
    }
    return out;
  }

  private async read(targetUrl: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(`${this.jinaBase}/${targetUrl}`, {
        headers: { accept: "text/plain" },
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status === 403) {
          throw new Error(
            `Scraper blocked (HTTP 403) for ${targetUrl} — likely upstream rate-limiting or ` +
              "bot-detection on the jina.ai/x.com read path, not an application error"
          );
        }
        throw new Error(`Scraper read failed: HTTP ${response.status} for ${targetUrl}`);
      }
      return await response.text();
    } finally {
      clearTimeout(timer);
    }
  }
}
