import { generateObject, type LanguageModel } from "ai";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import type { Env } from "@chatot/shared";
import { DraftOutputSchema, type DraftLlmClient } from "./contract.js";

export interface AiSdkClientOptions {
  temperature?: number;
  maxOutputTokens?: number;
}

/**
 * Production drafting client: calls the Vercel AI SDK `generateObject` against
 * the injected model with a Zod output schema. LangSmith tracing is enabled via
 * `experimental_telemetry` (grouped by functionId) when the request carries
 * telemetry. Direct provider SDKs are never used — this is the only LLM entry
 * point. (`generateText` + `Output.object` is the eventual migration target once
 * its mock-provider ergonomics stabilize.)
 */
export function createAiSdkDraftClient(
  model: LanguageModel,
  options: AiSdkClientOptions = {}
): DraftLlmClient {
  return {
    async generate(req) {
      const { object } = await generateObject({
        model,
        schema: DraftOutputSchema,
        system: req.system,
        prompt: req.prompt,
        temperature: options.temperature ?? 0.3,
        maxOutputTokens: options.maxOutputTokens ?? 900,
        experimental_telemetry: req.telemetry
          ? { isEnabled: true, functionId: req.telemetry.functionId }
          : undefined,
      });
      return { whyRecommended: object.whyRecommended, responses: object.responses };
    },
  };
}

/** Build an Amazon Bedrock language model from environment configuration. */
export function createBedrockModel(env: Env, modelId: string): LanguageModel {
  const bedrock = createAmazonBedrock({ region: env.AWS_REGION });
  return bedrock(modelId);
}

/** Convenience factory: a Bedrock-backed drafting client. */
export function createBedrockDraftClient(
  env: Env,
  modelId: string,
  options?: AiSdkClientOptions
): DraftLlmClient {
  return createAiSdkDraftClient(createBedrockModel(env, modelId), options);
}
