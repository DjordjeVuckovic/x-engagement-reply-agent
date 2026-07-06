import { describe, expect, it } from "vitest";
import { loadEnv } from "../config/index.js";
import { buildAsanaRouting, canPublishLive } from "./config.js";

describe("buildAsanaRouting", () => {
  it("maps every Asana env var into the routing object", () => {
    const routing = buildAsanaRouting(
      loadEnv({
        ASANA_BASE_URL: "https://app.asana.com/api/1.0",
        ASANA_PAT: "pat",
        ASANA_WORKSPACE_GID: "ws",
        ASANA_PROJECT_GID: "proj",
        ASANA_SECTION_GID: "sec",
        ASANA_DEFAULT_ASSIGNEE_GID: "def",
        ASANA_THRESHOLD_ASSIGNEE_GID: "thr",
        ASANA_TASK_SIMILARITY_FIELD_GID: "pf",
        ASANA_SUBTASK_SIMILARITY_FIELD_GID: "sf",
      })
    );
    expect(routing).toEqual({
      baseUrl: "https://app.asana.com/api/1.0",
      pat: "pat",
      workspaceGid: "ws",
      projectGid: "proj",
      sectionGid: "sec",
      defaultAssigneeGid: "def",
      thresholdAssigneeGid: "thr",
      taskFieldGid: "pf",
      subtaskFieldGid: "sf",
    });
  });

  it("leaves optional GIDs undefined when unset", () => {
    const routing = buildAsanaRouting(loadEnv({}));
    expect(routing.pat).toBeUndefined();
    expect(routing.projectGid).toBeUndefined();
    expect(routing.baseUrl).toBe("https://app.asana.com/api/1.0");
  });
});

describe("canPublishLive", () => {
  it("is true only with both a PAT and a project GID", () => {
    expect(canPublishLive({ baseUrl: "x", pat: "p", projectGid: "pr" })).toBe(true);
    expect(canPublishLive({ baseUrl: "x", pat: "p" })).toBe(false);
    expect(canPublishLive({ baseUrl: "x", projectGid: "pr" })).toBe(false);
    expect(canPublishLive({ baseUrl: "x" })).toBe(false);
  });
});
