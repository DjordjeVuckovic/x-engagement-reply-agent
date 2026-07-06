import type { AsanaOutcome, RenderedAsanaParentTask, RenderedAsanaSubtask } from "@chatot/shared";
import type { AsanaRouting } from "./config.js";
import type { AsanaSink } from "./sink.js";

type FetchFn = typeof fetch;

interface AsanaCreated {
  gid: string;
  permalinkUrl?: string;
}

/** Build a similarity custom-field payload, or undefined when unconfigured. */
function buildCustomFields(
  fieldGid: string | undefined,
  score: number | null
): Record<string, number> | undefined {
  if (!fieldGid) return undefined;
  if (score === null || !Number.isFinite(score)) return undefined;
  return { [fieldGid]: score };
}

/**
 * Live Asana sink. Creates the parent task (with optional similarity custom
 * field, assignee, due date, workspace, and section placement) and one approval
 * subtask per rendered subtask. `fetch` is injected so the whole flow is
 * unit-testable without network access. Every optional GID is honored or
 * skipped; a create failure surfaces as a thrown error the orchestrator records.
 */
export class LiveAsanaSink implements AsanaSink {
  readonly mode = "live";
  private readonly fetchFn: FetchFn;

  constructor(
    private readonly routing: AsanaRouting,
    fetchFn?: FetchFn
  ) {
    this.fetchFn = fetchFn ?? fetch;
  }

  async publish(rendered: RenderedAsanaParentTask): Promise<AsanaOutcome> {
    const { routing } = this;
    if (!routing.pat || !routing.projectGid) {
      return { mode: "offline", reason: "asana-not-configured", rendered };
    }

    const parentPayload: Record<string, unknown> = {
      name: rendered.name,
      notes: rendered.notes,
      projects: [routing.projectGid],
    };
    const parentFields = buildCustomFields(routing.taskFieldGid, rendered.bestRawScore);
    if (parentFields) parentPayload.custom_fields = parentFields;
    if (rendered.assigneeGid) parentPayload.assignee = rendered.assigneeGid;
    if (rendered.dueOn) parentPayload.due_on = rendered.dueOn;
    if (routing.workspaceGid) parentPayload.workspace = routing.workspaceGid;

    const parent = await this.create("/tasks?opt_fields=gid,permalink_url", {
      data: parentPayload,
    });

    if (routing.sectionGid) {
      await this.request(`/sections/${routing.sectionGid}/addTask`, { data: { task: parent.gid } });
    }

    const createdSubtasks: RenderedAsanaSubtask[] = [];
    for (const sub of rendered.subtasks) {
      const subPayload: Record<string, unknown> = {
        name: sub.name,
        notes: sub.notes,
        resource_subtype: "approval",
        approval_status: "pending",
      };
      const subFields = buildCustomFields(routing.subtaskFieldGid, sub.rawScore);
      if (subFields) subPayload.custom_fields = subFields;
      if (routing.defaultAssigneeGid) subPayload.assignee = routing.defaultAssigneeGid;

      const created = await this.create(
        `/tasks/${parent.gid}/subtasks?opt_fields=gid,permalink_url`,
        {
          data: subPayload,
        }
      );
      createdSubtasks.push({ ...sub, gid: created.gid, permalinkUrl: created.permalinkUrl });
    }

    return {
      mode: "created",
      rendered: {
        ...rendered,
        gid: parent.gid,
        permalinkUrl: parent.permalinkUrl,
        subtasks: createdSubtasks,
      },
    };
  }

  private async request(
    path: string,
    body: unknown
  ): Promise<{ gid?: string; permalinkUrl?: string }> {
    const response = await this.fetchFn(`${this.routing.baseUrl}${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.routing.pat ?? ""}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Asana ${path} failed: HTTP ${response.status} ${text.slice(0, 300)}`);
    }
    const json = (await response.json()) as { data?: { gid?: string; permalink_url?: string } };
    return { gid: json.data?.gid, permalinkUrl: json.data?.permalink_url };
  }

  /** A request that must return a created resource gid. */
  private async create(path: string, body: unknown): Promise<AsanaCreated> {
    const result = await this.request(path, body);
    if (!result.gid) throw new Error(`Asana ${path} returned no gid`);
    return { gid: result.gid, permalinkUrl: result.permalinkUrl };
  }
}
