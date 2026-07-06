import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Env } from "@chatot/shared";
import { McpQueryError, type McpToolResult } from "./parse.js";

/**
 * The ONLY MCP tools this agent is permitted to call. This is the hard access
 * boundary: article retrieval goes through the hosted read tools, never a write
 * tool (addInvestorParagraph) or any direct vector/blob/DB path. Enforced in
 * code so a misuse fails loudly rather than silently violating the boundary.
 */
export const ALLOWED_MCP_TOOLS: ReadonlySet<string> = new Set([
  "queryInvestorContent",
  "listInvestorContent",
]);

/** Minimal tool-call surface the matcher depends on; mockable in tests. */
export interface McpToolCaller {
  callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult>;
  close(): Promise<void>;
}

/** A connected MCP client the caller drives; the real SDK Client satisfies it. */
export interface McpConnection {
  callTool(
    params: { name: string; arguments: Record<string, unknown> },
    resultSchema?: undefined,
    options?: { timeout?: number }
  ): Promise<McpToolResult>;
  close(): Promise<void>;
}

export interface SdkCallerOptions {
  endpoint: string;
  bearer?: string;
  timeoutMs?: number;
  clientName?: string;
  clientVersion?: string;
  /** Test seam: establish a connection. Defaults to a real streamable-HTTP client. */
  connect?: () => Promise<McpConnection>;
}

/** Streamable-HTTP MCP client. Lazily connects on first tool call. */
export class SdkMcpToolCaller implements McpToolCaller {
  private client: McpConnection | null = null;
  private connecting: Promise<McpConnection> | null = null;

  constructor(private readonly options: SdkCallerOptions) {}

  private connect(): Promise<McpConnection> {
    if (this.client) return Promise.resolve(this.client);
    if (!this.connecting) {
      this.connecting = (async () => {
        try {
          const connection = await this.establish();
          this.client = connection;
          return connection;
        } catch (error) {
          // Reset so a transient connect failure doesn't poison every future
          // call (e.g. a warm Lambda) with a cached rejected promise.
          this.connecting = null;
          throw error;
        }
      })();
    }
    return this.connecting;
  }

  private async establish(): Promise<McpConnection> {
    if (this.options.connect) return this.options.connect();
    const url = new URL(this.options.endpoint);
    const requestInit: RequestInit = {};
    if (this.options.bearer) {
      requestInit.headers = { authorization: `Bearer ${this.options.bearer}` };
    }
    const transport = new StreamableHTTPClientTransport(url, { requestInit });
    const client = new Client({
      name: this.options.clientName ?? "chatot-agent",
      version: this.options.clientVersion ?? "0.1.0",
    });
    await client.connect(transport);
    return client as unknown as McpConnection;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    if (!ALLOWED_MCP_TOOLS.has(name)) {
      throw new McpQueryError(`Refusing to call non-allowlisted MCP tool: ${name}`);
    }
    const client = await this.connect();
    return client.callTool(
      { name, arguments: args },
      undefined,
      this.options.timeoutMs ? { timeout: this.options.timeoutMs } : undefined
    );
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.connecting = null;
    if (client) await client.close();
  }
}

/** Build the investors-mcp caller from validated environment configuration. */
export function createInvestorsMcpCaller(env: Env): SdkMcpToolCaller {
  return new SdkMcpToolCaller({
    endpoint: env.INVESTORS_MCP_URL,
    bearer: env.INVESTORS_MCP_BEARER,
    timeoutMs: env.MCP_TIMEOUT_MS,
  });
}
