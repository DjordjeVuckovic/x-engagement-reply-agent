import { describe, expect, it } from "vitest";
import type { RenderedAsanaParentTask } from "@chatot/shared";
import { LiveAsanaSink } from "./client.js";
import type { AsanaRouting } from "./config.js";

interface FakeResponse {
  ok?: boolean;
  status?: number;
  data?: { gid?: string; permalink_url?: string };
  text?: string;
}

function fakeFetch(responses: FakeResponse[]) {
  let i = 0;
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fn = ((url: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    const bodyStr = typeof init?.body === "string" ? init.body : "{}";
    calls.push({ url: urlStr, body: JSON.parse(bodyStr) as Record<string, unknown> });
    const r = responses[Math.min(i, responses.length - 1)] ?? {};
    i += 1;
    const res = {
      ok: r.ok ?? true,
      status: r.status ?? 200,
      json: () => Promise.resolve({ data: r.data ?? {} }),
      text: () => Promise.resolve(r.text ?? ""),
    };
    return Promise.resolve(res as unknown as Response);
  }) as typeof fetch;
  return { fn, calls };
}

const rendered: RenderedAsanaParentTask = {
  name: "Draft response: Balaji - Verifiable records",
  notes: "parent notes",
  sourceUri: "https://x.com/balajis/status/9",
  statusId: "9",
  assigneeGid: "T",
  dueOn: "2026-07-06",
  thresholds: {
    asanaTaskSimilarityThreshold: 0,
    articleSimilarityThreshold: 0.7,
    articlesMetThreshold: true,
  },
  bestRawScore: 0.75,
  topMatches: [],
  subtasks: [
    {
      name: "Approve X Reply - Recommend: Verifiable Data",
      notes: "subtask notes",
      composeUrl: "https://twitter.com/intent/tweet?in_reply_to=9&text=hi",
      promptLabel: "Recommend",
      promptText: "p",
      draftText: "d",
      whyRecommended: "w",
      articleTitle: "Verifiable Data",
      articleSourceUri: "https://x.com/ssafavi/status/1",
      rawScore: 0.75,
      score: 75,
      isPlaceholder: false,
      valid: true,
      validationIssues: [],
    },
  ],
};

const configured: AsanaRouting = {
  baseUrl: "https://app.asana.com/api/1.0",
  pat: "PAT",
  projectGid: "PROJ",
  sectionGid: "SEC",
  defaultAssigneeGid: "D",
  thresholdAssigneeGid: "T",
  taskFieldGid: "PF",
  subtaskFieldGid: "SF",
};

describe("LiveAsanaSink", () => {
  it("creates the parent task, places it in a section, and creates approval subtasks", async () => {
    const { fn, calls } = fakeFetch([
      { data: { gid: "PARENT", permalink_url: "https://asana/PARENT" } }, // parent
      { data: {} }, // section addTask
      { data: { gid: "SUB1", permalink_url: "https://asana/SUB1" } }, // subtask
    ]);
    const outcome = await new LiveAsanaSink(configured, fn).publish(rendered);

    expect(outcome.mode).toBe("created");
    expect(outcome.rendered.gid).toBe("PARENT");
    expect(outcome.rendered.subtasks[0]?.gid).toBe("SUB1");

    const parentData = calls[0]?.body.data as Record<string, unknown>;
    expect(calls[0]?.url).toContain("/tasks?opt_fields");
    expect(parentData).toMatchObject({
      name: rendered.name,
      projects: ["PROJ"],
      assignee: "T",
      due_on: "2026-07-06",
      custom_fields: { PF: 0.75 },
    });

    expect(calls[1]?.url).toContain("/sections/SEC/addTask");

    const subData = calls[2]?.body.data as Record<string, unknown>;
    expect(calls[2]?.url).toContain("/tasks/PARENT/subtasks");
    expect(subData).toMatchObject({
      resource_subtype: "approval",
      approval_status: "pending",
      custom_fields: { SF: 0.75 },
      assignee: "D",
    });
  });

  it("renders offline when Asana is not configured", async () => {
    const outcome = await new LiveAsanaSink({ baseUrl: "https://x" }).publish(rendered);
    expect(outcome.mode).toBe("offline");
    expect(outcome.reason).toBe("asana-not-configured");
  });

  it("throws when Asana returns a non-ok response", async () => {
    const { fn } = fakeFetch([{ ok: false, status: 401, text: "unauthorized" }]);
    const sink = new LiveAsanaSink({ baseUrl: "https://x", pat: "P", projectGid: "PR" }, fn);
    await expect(sink.publish(rendered)).rejects.toThrow(/HTTP 401/);
  });

  it("omits custom fields when the field GIDs are unconfigured", async () => {
    const { fn, calls } = fakeFetch([{ data: { gid: "PARENT" } }, { data: { gid: "SUB1" } }]);
    const routing: AsanaRouting = { baseUrl: "https://x", pat: "P", projectGid: "PR" };
    await new LiveAsanaSink(routing, fn).publish(rendered);
    const parentData = calls[0]?.body.data as Record<string, unknown>;
    expect(parentData.custom_fields).toBeUndefined();
    expect(parentData.assignee).toBe("T"); // from rendered, not routing
  });
});
