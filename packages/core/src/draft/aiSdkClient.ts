import { generateObject, type LanguageModel } from "ai";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { createAmazonBedrockAnthropic } from "@ai-sdk/amazon-bedrock/anthropic";
import { fromNodeProviderChain, fromTemporaryCredentials } from "@aws-sdk/credential-providers";
import type { Env } from "@chatot/shared";
import { DraftOutputSchema, type DraftLlmClient } from "./contract.js";

export interface AiSdkClientOptions {
  temperature?: number;
  maxOutputTokens?: number;
}

function isAnthropicBedrockModelId(modelId: string): boolean {
  return modelId.startsWith("anthropic.") || modelId.startsWith("us.anthropic.");
}

function isJsonParsable(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function extractBalancedJson(text: string, startIndex: number): string | null {
  const opener = text[startIndex];
  const closer = opener === "{" ? "}" : opener === "[" ? "]" : "";
  if (!closer) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === opener) {
      depth += 1;
      continue;
    }
    if (ch === closer) {
      depth -= 1;
      if (depth === 0) {
        const candidate = text.slice(startIndex, i + 1).trim();
        return isJsonParsable(candidate) ? candidate : null;
      }
    }
  }

  return null;
}

function repairStructuredJsonText(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch?.[1]) {
    const fenced = fenceMatch[1].trim();
    if (isJsonParsable(fenced)) return fenced;
  }

  const objectStart = trimmed.indexOf("{");
  if (objectStart >= 0) {
    const balancedObject = extractBalancedJson(trimmed, objectStart);
    if (balancedObject) return balancedObject;
  }

  const arrayStart = trimmed.indexOf("[");
  if (arrayStart >= 0) {
    const balancedArray = extractBalancedJson(trimmed, arrayStart);
    if (balancedArray) return balancedArray;
  }

  return null;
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
        maxOutputTokens: options.maxOutputTokens ?? 1200,
        experimental_repairText: ({ text }) => Promise.resolve(repairStructuredJsonText(text)),
        experimental_telemetry: req.telemetry
          ? { isEnabled: true, functionId: req.telemetry.functionId }
          : undefined,
      });
      return { whyRecommended: object.whyRecommended, responses: object.responses };
    },
  };
}

// AWS region + credentials for Bedrock, with an env-gated cross-account mode
// (mirrors packages/shared/src/bedrock.ts in the sibling oracle repo):
//   - Single-account (default): BEDROCK_ASSUME_ROLE_ARN unset → ambient
//     credential chain, calls Bedrock in AWS_REGION.
//   - Cross-account: BEDROCK_ASSUME_ROLE_ARN set → the ambient identity
//     assumes that role and calls Bedrock in BEDROCK_REGION (billed to the
//     role's account) — for when the home account has no on-demand Bedrock
//     quota left. Unset the var to switch back.

function bedrockRegion(env: Env): string {
  return env.BEDROCK_REGION ?? env.AWS_REGION;
}

function bedrockCredentialProvider(env: Env): ReturnType<typeof fromNodeProviderChain> {
  if (env.BEDROCK_ASSUME_ROLE_ARN === undefined) return fromNodeProviderChain();
  return fromTemporaryCredentials({
    masterCredentials: fromNodeProviderChain(),
    params: {
      RoleArn: env.BEDROCK_ASSUME_ROLE_ARN,
      RoleSessionName: "chatot-bedrock",
      ...(env.BEDROCK_ASSUME_ROLE_EXTERNAL_ID === undefined
        ? {}
        : { ExternalId: env.BEDROCK_ASSUME_ROLE_EXTERNAL_ID }),
    },
    // STS runs in the Bedrock region so the assumed session targets the right
    // regional endpoints.
    clientConfig: { region: bedrockRegion(env) },
  });
}

/** Build an Amazon Bedrock language model from environment configuration. */
export function createBedrockModel(env: Env, modelId: string): LanguageModel {
  const region = bedrockRegion(env);
  const credentialProvider = bedrockCredentialProvider(env);
  const bedrock = isAnthropicBedrockModelId(modelId)
    ? createAmazonBedrockAnthropic({ region, credentialProvider })
    : createAmazonBedrock({ region, credentialProvider });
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
