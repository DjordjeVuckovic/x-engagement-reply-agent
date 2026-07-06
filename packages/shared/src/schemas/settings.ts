import { z } from "zod";
import { asString, clampedFloat, clampedInt } from "./clamp.js";

// Default drafting model. Operational, so it lives in config/settings.yaml, not
// env. Must be an Amazon Bedrock model id / inference profile enabled in the
// target account+region — LLM calls go through the Vercel AI SDK Bedrock
// provider (direct provider SDKs are forbidden by the engineering guidelines).
export const DEFAULT_MODEL_ID = "us.anthropic.claude-3-5-sonnet-20241022-v2:0";

// Bounds mirror lib/automation/monitor-settings.ts in the investors-mcp
// reference. Reply tones/constraints/prompts intentionally moved OUT of
// settings and into prompt files — the whole point of this milestone.
export const SettingsSchema = z
  .object({
    /** Whole-agent kill switch; when true a scheduled run is skipped. */
    paused: z
      .preprocess((v) => (v === undefined || v === null ? false : Boolean(v)), z.boolean())
      .default(false),
    /** Minimum minutes between scheduled runs (reference: 1..1440, default 2). */
    pollIntervalMinutes: clampedInt(1, 24 * 60, 2),
    /** Authors processed per run (reference: 1..20, default 5). */
    defaultBatchSize: clampedInt(1, 20, 5),
    /** Cap of new posts processed per author per run (reference: 1..100, default 20). */
    defaultMaxPostsPerAuthor: clampedInt(1, 100, 20),
    /** queryInvestorContent topK (reference: 1..20, default 6). README says 40 — clamped. */
    defaultTopK: clampedInt(1, 20, 6),
    /** Parent-task gate on best raw similarity; 0 disables the gate (reference default 0). */
    asanaTaskSimilarityThreshold: clampedFloat(0, 1, 0),
    /** Per-article subtask gate on raw similarity (reference default 0.7). */
    articleSimilarityThreshold: clampedFloat(0, 1, 0.7),
    /** Bedrock model id / inference profile for reply drafting. */
    modelId: z
      .preprocess((v) => {
        const text = asString(v).replace(/\r/g, "").trim().slice(0, 120);
        return text || DEFAULT_MODEL_ID;
      }, z.string().min(1))
      .default(DEFAULT_MODEL_ID),
  })
  .strict();

export type Settings = z.infer<typeof SettingsSchema>;

/** Parse a raw settings object (e.g. parsed YAML), clamping every field. */
export function parseSettings(raw: unknown): Settings {
  // An empty YAML file parses to null/undefined; treat as "all defaults".
  return SettingsSchema.parse(raw ?? {});
}
