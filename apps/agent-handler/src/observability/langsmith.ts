import { registerTelemetry, type Telemetry } from "ai";
import { Client } from "langsmith";
import { LangSmithTelemetry } from "langsmith/experimental/vercel";
import type { Env } from "@chatot/shared";

// Wires the Vercel AI SDK's native telemetry hook (AI SDK 7's
// `registerTelemetry`, consumed via `telemetry`/`experimental_telemetry` on
// each `generateObject` call in draft/aiSdkClient.ts) to LangSmith. No-ops —
// byte-for-byte today's behavior — unless both LANGSMITH_TRACING and
// LANGSMITH_API_KEY are set: drafting calls keep working identically, they
// just aren't traced anywhere.

let langsmithClient: Client | undefined;

/** True when both required env values are present to actually trace to LangSmith. */
export function isLangSmithTracingActive(env: Env): boolean {
  return Boolean(env.LANGSMITH_TRACING && env.LANGSMITH_API_KEY);
}

/**
 * Register the LangSmith telemetry integration globally, once per execution
 * environment (Lambda reuses this module's scope across warm invocations —
 * re-registering on every call would stack duplicate integrations). Safe to
 * call unconditionally on every invocation; it only acts the first time
 * tracing is active.
 */
export function ensureLangSmithTracing(env: Env): void {
  if (!isLangSmithTracingActive(env) || langsmithClient) return;

  langsmithClient = new Client({ apiKey: env.LANGSMITH_API_KEY, apiUrl: env.LANGSMITH_ENDPOINT });
  registerTelemetry(
    LangSmithTelemetry({
      client: langsmithClient,
      projectName: env.LANGSMITH_PROJECT,
    }) as Telemetry
  );
}

/**
 * Flush pending trace batches before the Lambda handler returns. LangSmith
 * batches spans client-side; without an explicit flush, traces from a
 * short-lived invocation can be lost when the execution environment freezes
 * immediately after the response. No-op when tracing was never activated.
 */
export async function flushLangSmithTraces(): Promise<void> {
  if (!langsmithClient) return;
  await langsmithClient.awaitPendingTraceBatches();
}
