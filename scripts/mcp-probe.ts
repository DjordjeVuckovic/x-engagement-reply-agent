/**
 * Live smoke probe for the hosted investors-mcp queryInvestorContent tool.
 * Run: node --import tsx scripts/mcp-probe.ts <out.json>
 * Not part of the test suite; a manual ops/diagnostic helper.
 */
import { writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const URL_STR = "https://investors-mcp.vercel.app/mcp";
const OUT = process.argv[2] ?? "./mcp-probe-out.json";

async function main() {
  const transport = new StreamableHTTPClientTransport(new URL(URL_STR));
  const client = new Client({ name: "chatot-probe", version: "0.1.0" });
  await client.connect(transport);

  const tools = await client.listTools();
  const query =
    "Verifiable on-chain property records make ownership, liens, and title programmable and trustless.";

  const resultFull = await client.callTool({
    name: "queryInvestorContent",
    arguments: {
      query,
      author: "Soofi Safavi",
      contentType: "article",
      segmentType: "article_full",
      topK: 20, // schema cap; the server hard-rejects anything above 20
    },
  });

  const resultParagraph = await client.callTool({
    name: "queryInvestorContent",
    arguments: {
      query,
      author: "Soofi Safavi",
      contentType: "article",
      segmentType: "article_paragraph",
      topK: 5,
    },
  });

  await client.close();

  const out = {
    toolNames: tools.tools.map((t: { name: string }) => t.name),
    queryInvestorContentInputSchema: tools.tools.find(
      (t: { name: string }) => t.name === "queryInvestorContent"
    )?.inputSchema,
    query,
    resultFull,
    resultParagraph,
  };
  writeFileSync(OUT, JSON.stringify(out, null, 2));
  console.log("wrote", OUT);
  console.log("tools:", out.toolNames.join(", "));
  const content = (resultFull as { content?: unknown }).content;
  console.log("resultFull.content type:", Array.isArray(content) ? "array" : typeof content);
  if (Array.isArray(content)) {
    const items = content as Array<Record<string, unknown>>;
    console.log("content length:", items.length);
    console.log("first content item keys:", Object.keys(items[0] ?? {}));
    const first = items[0] as { type?: string; text?: string };
    if (first?.type === "text" && first.text) {
      console.log("text payload (first 1500 chars):\n", first.text.slice(0, 1500));
    }
  }
}

main().catch((err) => {
  console.error("PROBE FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
