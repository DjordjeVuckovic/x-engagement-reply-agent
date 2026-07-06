import type { Env } from "@chatot/shared";

/**
 * Asana routing configuration. Every GID is optional; a missing GID means the
 * dependent step (section placement, assignee, custom field) is skipped with a
 * recorded reason rather than failing. A missing PAT or project GID degrades
 * tasking to the offline sink.
 */
export interface AsanaRouting {
  baseUrl: string;
  pat?: string;
  workspaceGid?: string;
  projectGid?: string;
  sectionGid?: string;
  defaultAssigneeGid?: string;
  thresholdAssigneeGid?: string;
  /** Parent-task similarity custom field GID. */
  taskFieldGid?: string;
  /** Subtask similarity custom field GID. */
  subtaskFieldGid?: string;
}

export function buildAsanaRouting(env: Env): AsanaRouting {
  return {
    baseUrl: env.ASANA_BASE_URL,
    pat: env.ASANA_PAT,
    workspaceGid: env.ASANA_WORKSPACE_GID,
    projectGid: env.ASANA_PROJECT_GID,
    sectionGid: env.ASANA_SECTION_GID,
    defaultAssigneeGid: env.ASANA_DEFAULT_ASSIGNEE_GID,
    thresholdAssigneeGid: env.ASANA_THRESHOLD_ASSIGNEE_GID,
    taskFieldGid: env.ASANA_TASK_SIMILARITY_FIELD_GID,
    subtaskFieldGid: env.ASANA_SUBTASK_SIMILARITY_FIELD_GID,
  };
}

/** True when live tasking is possible (PAT + project GID present). */
export function canPublishLive(routing: AsanaRouting): boolean {
  return Boolean(routing.pat && routing.projectGid);
}
