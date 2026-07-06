import type { Env, XPost } from "@chatot/shared";
import type { XSource } from "../source.js";
import { FixtureXSource } from "./fixture.js";
import { ScraperDriver } from "./scraper.js";
import { XApiDriver } from "./xApi.js";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Delegates to a primary source, falling back on error or an empty result. */
export class FallbackXSource implements XSource {
  constructor(
    private readonly primary: XSource,
    private readonly fallback: XSource,
    private readonly onWarn?: (message: string) => void
  ) {}

  async latestPosts(handle: string, max: number): Promise<XPost[]> {
    try {
      const posts = await this.primary.latestPosts(handle, max);
      if (posts.length > 0) return posts;
    } catch (error) {
      this.onWarn?.(`Primary X source failed for @${handle}: ${errorMessage(error)}`);
    }
    return this.fallback.latestPosts(handle, max);
  }

  async postsByIds(ids: string[]): Promise<XPost[]> {
    try {
      const posts = await this.primary.postsByIds(ids);
      if (posts.length > 0) return posts;
    } catch (error) {
      this.onWarn?.(`Primary X source postsByIds failed: ${errorMessage(error)}`);
    }
    return this.fallback.postsByIds(ids);
  }
}

/**
 * Choose an X source from environment configuration:
 * - `fixture` → empty FixtureXSource (callers inject fixtures in tests);
 * - `api` with a bearer → XApiDriver, falling back to the scraper on failure;
 * - otherwise → the credential-free scraper.
 */
export function selectXSource(env: Env, onWarn?: (message: string) => void): XSource {
  if (env.X_SOURCE === "fixture") {
    return new FixtureXSource({});
  }
  const scraper = new ScraperDriver({ jinaBase: env.X_SCRAPER_JINA_BASE });
  if (env.X_SOURCE === "api" && env.X_BEARER_TOKEN) {
    const api = new XApiDriver({ bearer: env.X_BEARER_TOKEN, baseUrl: env.X_API_BASE_URL });
    return new FallbackXSource(api, scraper, onWarn);
  }
  return scraper;
}
