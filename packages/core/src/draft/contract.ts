import { z } from "zod";

/**
 * Structured output contract for reply drafting. The LLM returns one
 * whyRecommended sentence and one suggestedResponse per configured prompt slot,
 * keyed by promptIndex. Mirrors the reference Asana recommendation payload.
 */
export const DraftOutputSchema = z.object({
  whyRecommended: z.string(),
  responses: z
    .array(
      z.object({
        promptIndex: z.number().int(),
        suggestedResponse: z.string(),
      })
    )
    .default([]),
});

export type DraftOutput = z.infer<typeof DraftOutputSchema>;

/** A drafting request for the LLM boundary. */
export interface DraftLlmRequest {
  system: string;
  prompt: string;
  /** LangSmith telemetry grouping key (AI SDK functionId). */
  telemetry?: { functionId: string };
}

export interface DraftLlmResult extends DraftOutput {
  /** Trace reference when the provider surfaces one (LangSmith run URL/id). */
  traceId?: string;
}

/**
 * The injectable LLM boundary for drafting. The production implementation calls
 * the Vercel AI SDK `generateObject` against a Bedrock model; tests inject a
 * deterministic fake. This keeps drafting logic (prompt assembly, slot mapping,
 * validation, repair) fully unit-testable and provider-version-proof.
 */
export interface DraftLlmClient {
  generate(req: DraftLlmRequest): Promise<DraftLlmResult>;
}
