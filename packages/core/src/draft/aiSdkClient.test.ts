import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { createAiSdkDraftClient, createBedrockModel } from "./aiSdkClient.js";
import { loadEnv } from "../config/env.js";

const fromNodeProviderChain = vi.fn(() => "ambient-provider");
const fromTemporaryCredentials = vi.fn((_options: unknown) => "assumed-role-provider");

vi.mock("@aws-sdk/credential-providers", () => ({
  fromNodeProviderChain: () => fromNodeProviderChain(),
  fromTemporaryCredentials: (options: unknown) => fromTemporaryCredentials(options),
}));

const bedrockCalls: Array<{ region: string; credentialProvider: unknown }> = [];
vi.mock("@ai-sdk/amazon-bedrock", () => ({
  createAmazonBedrock: (options: { region: string; credentialProvider: unknown }) => {
    bedrockCalls.push(options);
    return () => "mock-model";
  },
}));
vi.mock("@ai-sdk/amazon-bedrock/anthropic", () => ({
  createAmazonBedrockAnthropic: (options: { region: string; credentialProvider: unknown }) => {
    bedrockCalls.push(options);
    return () => "mock-model";
  },
}));

/**
 * Proves the AI SDK path wires up: generateText + Output.object parses the
 * model's JSON output into the DraftOutput contract. Uses the AI SDK's own mock
 * language model (no network, no Bedrock credentials).
 */
describe("createAiSdkDraftClient", () => {
  it("parses structured output from the model into the draft contract", async () => {
    const payload = {
      whyRecommended: "It matches on verifiability.",
      responses: [
        { promptIndex: 1, suggestedResponse: "draft one" },
        { promptIndex: 2, suggestedResponse: "draft two" },
      ],
    };
    // Provider v3 doGenerate result shape: finishReason and usage are objects.
    const model = new MockLanguageModelV3({
      doGenerate: {
        content: [{ type: "text", text: JSON.stringify(payload) }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 20, text: 20, reasoning: 0 },
        },
        warnings: [],
      },
    });

    const client = createAiSdkDraftClient(model);
    const result = await client.generate({ system: "sys", prompt: "prompt" });

    expect(result.whyRecommended).toBe("It matches on verifiability.");
    expect(result.responses).toEqual(payload.responses);
  });

  it("repairs fenced JSON with surrounding text before parsing", async () => {
    const payload = {
      whyRecommended: "It matches on verifiability.",
      responses: [{ promptIndex: 1, suggestedResponse: "draft one" }],
    };
    const model = new MockLanguageModelV3({
      doGenerate: {
        content: [
          {
            type: "text",
            text: `Sure — here is the structured object:\n\`\`\`json\n${JSON.stringify(
              payload
            )}\n\`\`\`\n`,
          },
        ],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 20, text: 20, reasoning: 0 },
        },
        warnings: [],
      },
    });

    const client = createAiSdkDraftClient(model);
    const result = await client.generate({ system: "sys", prompt: "prompt" });

    expect(result.whyRecommended).toBe("It matches on verifiability.");
    expect(result.responses).toEqual(payload.responses);
  });
});

describe("createBedrockModel cross-account credential selection", () => {
  it("uses the ambient credential chain and AWS_REGION when no assume-role env vars are set", () => {
    bedrockCalls.length = 0;
    fromNodeProviderChain.mockClear();
    fromTemporaryCredentials.mockClear();

    const env = loadEnv({ AWS_REGION: "us-east-2" });
    createBedrockModel(env, "anthropic.claude-3-sonnet");

    expect(fromNodeProviderChain).toHaveBeenCalledTimes(1);
    expect(fromTemporaryCredentials).not.toHaveBeenCalled();
    expect(bedrockCalls).toEqual([{ region: "us-east-2", credentialProvider: "ambient-provider" }]);
  });

  it("assumes the configured role in BEDROCK_REGION when BEDROCK_ASSUME_ROLE_ARN is set", () => {
    bedrockCalls.length = 0;
    fromNodeProviderChain.mockClear();
    fromTemporaryCredentials.mockClear();

    const env = loadEnv({
      AWS_REGION: "us-east-2",
      BEDROCK_ASSUME_ROLE_ARN: "arn:aws:iam::024331224264:role/oracle-bedrock-invoke",
      BEDROCK_ASSUME_ROLE_EXTERNAL_ID: "shh-its-a-secret",
      BEDROCK_REGION: "us-east-1",
    });
    createBedrockModel(env, "anthropic.claude-3-sonnet");

    expect(fromTemporaryCredentials).toHaveBeenCalledTimes(1);
    const call = fromTemporaryCredentials.mock.calls[0]?.[0] as {
      params: { RoleArn: string; ExternalId?: string };
      clientConfig: { region: string };
    };
    expect(call.params.RoleArn).toBe("arn:aws:iam::024331224264:role/oracle-bedrock-invoke");
    expect(call.params.ExternalId).toBe("shh-its-a-secret");
    expect(call.clientConfig).toEqual({ region: "us-east-1" });
    expect(bedrockCalls).toEqual([
      { region: "us-east-1", credentialProvider: "assumed-role-provider" },
    ]);
  });
});
