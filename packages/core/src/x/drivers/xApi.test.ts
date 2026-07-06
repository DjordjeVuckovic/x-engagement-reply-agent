import { describe, expect, it } from "vitest";
import { XApiDriver } from "./xApi.js";

interface Route {
  ok?: boolean;
  status?: number;
  json?: unknown;
  text?: string;
}

// Realistic snowflake status ids (>=15 digits) so the driver's id guard accepts them.
const T_QUOTE = "1900000000000000001";
const T_LONG = "1900000000000000002";
const REF = "1800000000000000001";

function apiFetch(routes: Record<string, Route>) {
  const calls: string[] = [];
  const fn = ((url: string | URL | Request) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    calls.push(u);
    const key = Object.keys(routes).find((k) => u.includes(k));
    const r: Route = key ? routes[key]! : { ok: false, status: 404, text: "no route" };
    return Promise.resolve({
      ok: r.ok ?? true,
      status: r.status ?? 200,
      json: () => Promise.resolve(r.json ?? {}),
      text: () => Promise.resolve(r.text ?? ""),
    } as unknown as Response);
  }) as typeof fetch;
  return { fn, calls };
}

const timeline: Record<string, Route> = {
  "users/by/username/balajis": {
    json: { data: { id: "111", username: "balajis", name: "Balaji" } },
  },
  "users/111/tweets": {
    json: {
      data: [
        {
          id: T_QUOTE,
          text: "short text",
          author_id: "111",
          created_at: "2026-07-01T00:00:00.000Z",
          referenced_tweets: [{ type: "quoted", id: REF }],
        },
        {
          id: T_LONG,
          text: "truncated preview…",
          author_id: "111",
          note_tweet: { text: "The full long-form note tweet body." },
          created_at: "2026-07-02T00:00:00.000Z",
        },
      ],
      includes: { users: [{ id: "111", username: "balajis", name: "Balaji" }] },
    },
  },
};

describe("XApiDriver", () => {
  it("parses the timeline, preferring note_tweet long-form and capturing references", async () => {
    const { fn } = apiFetch(timeline);
    const posts = await new XApiDriver({ bearer: "tok", fetchFn: fn }).latestPosts("@Balajis", 10);

    expect(posts).toHaveLength(2);
    const quote = posts.find((p) => p.statusId === T_QUOTE)!;
    expect(quote.contentType).toBe("quote");
    expect(quote.referencedStatusIds).toEqual([REF]);
    expect(quote.authorHandle).toBe("balajis");
    expect(quote.createdAt).toBe("2026-07-01T00:00:00.000Z");

    const longForm = posts.find((p) => p.statusId === T_LONG)!;
    expect(longForm.text).toBe("The full long-form note tweet body.");
    expect(longForm.longFormText).toBe("The full long-form note tweet body.");
  });

  it("resolves and caches the user id across calls", async () => {
    const { fn, calls } = apiFetch(timeline);
    const driver = new XApiDriver({ bearer: "tok", fetchFn: fn });
    await driver.latestPosts("balajis", 5);
    await driver.latestPosts("balajis", 5);
    expect(calls.filter((u) => u.includes("by/username")).length).toBe(1);
  });

  it("fetches referenced originals by id", async () => {
    const { fn } = apiFetch({
      "/2/tweets": {
        json: {
          data: [{ id: REF, text: "the original post", author_id: "222" }],
          includes: { users: [{ id: "222", username: "someone", name: "Someone" }] },
        },
      },
    });
    const posts = await new XApiDriver({ bearer: "tok", fetchFn: fn }).postsByIds([REF, "bad"]);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.authorHandle).toBe("someone");
    expect(posts[0]?.sourceUri).toBe(`https://x.com/someone/status/${REF}`);
  });

  it("throws on a non-ok API response", async () => {
    const { fn } = apiFetch({ "by/username": { ok: false, status: 401, text: "unauthorized" } });
    await expect(
      new XApiDriver({ bearer: "bad", fetchFn: fn }).latestPosts("x", 5)
    ).rejects.toThrow(/HTTP 401/);
  });
});
