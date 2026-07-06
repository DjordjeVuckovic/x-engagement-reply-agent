import type { PostContentType, XPost } from "@chatot/shared";
import { normalizeHandle } from "@chatot/shared";
import { truncateToHeader } from "../../util/text.js";
import type { XSource } from "../source.js";

type FetchFn = typeof fetch;

const TWEET_FIELDS = "article,author_id,created_at,entities,note_tweet,referenced_tweets,text";
const EXPANSIONS = "author_id,referenced_tweets.id,referenced_tweets.id.author_id";

interface ApiUser {
  id?: string;
  username?: string;
  name?: string;
}

interface ApiTweet {
  id?: string;
  text?: string;
  author_id?: string;
  created_at?: string;
  note_tweet?: { text?: string };
  referenced_tweets?: Array<{ type?: string; id?: string }>;
}

interface ApiResponse {
  data?: ApiTweet | ApiTweet[];
  includes?: { users?: ApiUser[]; tweets?: ApiTweet[] };
  errors?: unknown;
}

function contentTypeFor(refs: ApiTweet["referenced_tweets"]): PostContentType {
  const types = new Set((refs ?? []).map((r) => r.type));
  if (types.has("quoted")) return "quote";
  if (types.has("replied_to")) return "reply";
  return "post";
}

function toXPost(tweet: ApiTweet, usersById: Map<string, ApiUser>): XPost | null {
  const statusId = tweet.id;
  if (!statusId) return null;
  const user = tweet.author_id ? usersById.get(tweet.author_id) : undefined;
  const handle = normalizeHandle(user?.username ?? "");
  const longForm = tweet.note_tweet?.text?.trim();
  const text = (longForm && longForm.length > 0 ? longForm : tweet.text) ?? "";
  const referencedStatusIds = (tweet.referenced_tweets ?? [])
    .map((r) => r.id)
    .filter((id): id is string => typeof id === "string" && /^\d{15,}$/.test(id));

  return {
    sourceUri: handle
      ? `https://x.com/${handle}/status/${statusId}`
      : `https://x.com/i/status/${statusId}`,
    statusId,
    header: truncateToHeader(text),
    text,
    contentType: contentTypeFor(tweet.referenced_tweets),
    authorHandle: handle,
    authorName: user?.name,
    createdAt: tweet.created_at,
    references: [],
    referencedStatusIds,
    longFormText: longForm && longForm.length > 0 ? longForm : undefined,
  };
}

function usersFrom(response: ApiResponse): Map<string, ApiUser> {
  const map = new Map<string, ApiUser>();
  for (const user of response.includes?.users ?? []) {
    if (user.id) map.set(user.id, user);
  }
  return map;
}

export interface XApiOptions {
  bearer: string;
  baseUrl?: string;
  fetchFn?: FetchFn;
  timeoutMs?: number;
}

/**
 * X API v2 driver — the reliable polling path (clean reverse-chron timeline,
 * note_tweet long-form enrichment, referenced-tweet expansions). Requires a
 * bearer token. `fetch` is injected for unit tests.
 */
export class XApiDriver implements XSource {
  private readonly bearer: string;
  private readonly baseUrl: string;
  private readonly fetchFn: FetchFn;
  private readonly timeoutMs: number;
  private readonly userIdCache = new Map<string, string>();

  constructor(options: XApiOptions) {
    this.bearer = options.bearer;
    this.baseUrl = (options.baseUrl ?? "https://api.twitter.com").replace(/\/$/, "");
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async latestPosts(handle: string, max: number): Promise<XPost[]> {
    const norm = normalizeHandle(handle);
    const userId = await this.resolveUserId(norm);
    if (!userId) return [];
    const maxResults = Math.min(100, Math.max(5, max));
    const response = await this.get(
      `/2/users/${userId}/tweets?max_results=${maxResults}&exclude=retweets` +
        `&tweet.fields=${TWEET_FIELDS}&expansions=${EXPANSIONS}`
    );
    const users = usersFrom(response);
    const tweets = Array.isArray(response.data) ? response.data : [];
    return tweets.map((t) => toXPost(t, users)).filter((p): p is XPost => p !== null);
  }

  async postsByIds(ids: string[]): Promise<XPost[]> {
    const valid = ids.filter((id) => /^\d{15,}$/.test(id));
    const out: XPost[] = [];
    // The /2/tweets endpoint accepts up to 100 ids per call.
    for (let i = 0; i < valid.length; i += 100) {
      const chunk = valid.slice(i, i + 100);
      const response = await this.get(
        `/2/tweets?ids=${chunk.join(",")}&tweet.fields=${TWEET_FIELDS}&expansions=${EXPANSIONS}`
      );
      const users = usersFrom(response);
      const tweets = Array.isArray(response.data)
        ? response.data
        : response.data
          ? [response.data]
          : [];
      for (const tweet of tweets) {
        const post = toXPost(tweet, users);
        if (post) out.push(post);
      }
    }
    return out;
  }

  private async resolveUserId(handle: string): Promise<string | null> {
    const cached = this.userIdCache.get(handle);
    if (cached) return cached;
    const response = await this.get(`/2/users/by/username/${encodeURIComponent(handle)}`);
    const user = Array.isArray(response.data) ? response.data[0] : response.data;
    const id = user?.id;
    if (id) this.userIdCache.set(handle, id);
    return id ?? null;
  }

  private async get(path: string): Promise<ApiResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(`${this.baseUrl}${path}`, {
        headers: { authorization: `Bearer ${this.bearer}`, accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(`X API ${path} failed: HTTP ${response.status} ${body.slice(0, 200)}`);
      }
      return (await response.json()) as ApiResponse;
    } finally {
      clearTimeout(timer);
    }
  }
}
