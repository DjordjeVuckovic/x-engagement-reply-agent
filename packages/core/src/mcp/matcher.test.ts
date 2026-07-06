import { describe, expect, it } from "vitest";
import { SdkMcpToolCaller, type McpToolCaller } from "./caller.js";
import { matchArticles } from "./matcher.js";
import { McpQueryError, type McpToolResult } from "./parse.js";
import fixtureRaw from "./__fixtures__/queryInvestorContent.sample.json";

const fixture = fixtureRaw as unknown as {
  articleFull: McpToolResult;
  articleParagraph: McpToolResult;
};

const OPENDOOR = "https://x.com/ssafavi/status/2023941925263352294";

function createRecordingCaller(opts?: { paragraphFails?: boolean }) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const caller: McpToolCaller = {
    callTool(name, args) {
      calls.push({ name, args });
      if (args.segmentType === "article_full") return Promise.resolve(fixture.articleFull);
      if (args.segmentType === "article_paragraph") {
        return opts?.paragraphFails
          ? Promise.reject(new Error("paragraph boom"))
          : Promise.resolve(fixture.articleParagraph);
      }
      return Promise.reject(new Error("unexpected segmentType"));
    },
    close: () => Promise.resolve(),
  };
  return { caller, calls };
}

describe("matchArticles", () => {
  it("returns the top matches and attaches supporting passages per article", async () => {
    const { caller } = createRecordingCaller();
    const result = await matchArticles(caller, "verifiable property records on chain", {
      topK: 20,
    });

    expect(result.matches).toHaveLength(3);
    expect(result.bestRawScore).toBeCloseTo(0.74432313, 6);

    const opendoor = result.matches.find((m) => m.sourceUri === OPENDOOR);
    expect(opendoor?.supportingParagraphs.length).toBeGreaterThan(0);
    // Articles with no paragraph matches in the fixture get no passages.
    const others = result.matches.filter((m) => m.sourceUri !== OPENDOOR);
    for (const m of others) expect(m.supportingParagraphs).toEqual([]);
  });

  it("sends the required Soofi filters and clamps topK to the schema max of 20", async () => {
    const { caller, calls } = createRecordingCaller();
    await matchArticles(caller, "post text", { topK: 40 });

    const fullCall = calls.find((c) => c.args.segmentType === "article_full");
    expect(fullCall?.args).toMatchObject({
      author: "Soofi Safavi",
      contentType: "article",
      segmentType: "article_full",
      topK: 20,
    });
  });

  it("makes no MCP call for blank post text", async () => {
    const { caller, calls } = createRecordingCaller();
    const result = await matchArticles(caller, "   ", { topK: 20 });
    expect(result).toEqual({ matches: [], bestRawScore: null });
    expect(calls).toHaveLength(0);
  });

  it("treats a paragraph-lookup failure as non-fatal", async () => {
    const { caller } = createRecordingCaller({ paragraphFails: true });
    const warnings: string[] = [];
    const result = await matchArticles(caller, "post text", {
      topK: 20,
      onWarning: (m) => warnings.push(m),
    });
    expect(result.matches).toHaveLength(3);
    for (const m of result.matches) expect(m.supportingParagraphs).toEqual([]);
    expect(warnings).toHaveLength(1);
  });

  it("skips the paragraph call when supporting passages are disabled", async () => {
    const { caller, calls } = createRecordingCaller();
    await matchArticles(caller, "post text", { topK: 20, withSupportingParagraphs: false });
    expect(calls.map((c) => c.args.segmentType)).toEqual(["article_full"]);
  });
});

describe("SdkMcpToolCaller access boundary", () => {
  it("refuses to call a non-allowlisted (write) tool without connecting", async () => {
    const caller = new SdkMcpToolCaller({ endpoint: "https://investors-mcp.vercel.app/mcp" });
    await expect(caller.callTool("addInvestorParagraph", {})).rejects.toThrow(McpQueryError);
    await expect(caller.callTool("addInvestorParagraph", {})).rejects.toThrow(/non-allowlisted/);
  });
});

describe("SdkMcpToolCaller connection recovery", () => {
  it("resets after a failed connect so the next call retries instead of staying poisoned", async () => {
    let attempts = 0;
    const connect = () => {
      attempts += 1;
      if (attempts === 1) return Promise.reject(new Error("transient blip"));
      return Promise.resolve({
        callTool: () => Promise.resolve({ content: [{ type: "text", text: "{}" }] }),
        close: () => Promise.resolve(),
      });
    };
    const caller = new SdkMcpToolCaller({ endpoint: "https://x/mcp", connect });

    await expect(caller.callTool("queryInvestorContent", {})).rejects.toThrow(/transient blip/);
    const result = await caller.callTool("queryInvestorContent", {});
    expect(result.content?.[0]?.text).toBe("{}");
    expect(attempts).toBe(2);
  });
});
