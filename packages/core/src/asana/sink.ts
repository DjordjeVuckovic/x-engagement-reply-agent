import type { AsanaOutcome, RenderedAsanaParentTask } from "@chatot/shared";

/**
 * Sink for rendered Asana tasks. The offline sink returns the fully-rendered
 * would-be task (dry-run / missing credentials); the live client creates it.
 */
export interface AsanaSink {
  readonly mode: "offline" | "live";
  publish(rendered: RenderedAsanaParentTask): Promise<AsanaOutcome>;
}

/**
 * Renders would-be tasks without side effects. Used in dry-run mode and whenever
 * Asana credentials are absent — the rendered parent + subtasks flow straight
 * into the run summary as the dashboard's product surface.
 */
export class OfflineAsanaSink implements AsanaSink {
  readonly mode = "offline";

  constructor(private readonly reason: string = "dry-run") {}

  publish(rendered: RenderedAsanaParentTask): Promise<AsanaOutcome> {
    return Promise.resolve({ mode: "offline", reason: this.reason, rendered });
  }
}
