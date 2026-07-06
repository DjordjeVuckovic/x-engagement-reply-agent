import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, it } from "vitest";
import { createAiSdkDraftClient } from "./aiSdkClient.js";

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
