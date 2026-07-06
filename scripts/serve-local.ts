import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { handler } from "../apps/agent-handler/src/handler.js";

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const host = process.env.HOST ?? "127.0.0.1";

function collectBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function normalizeHeaders(req: IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers[key] = value;
    if (Array.isArray(value)) headers[key] = value.join(",");
  }
  return headers;
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? `localhost:${port}`}`);
  const body = await collectBody(req);
  const response = await handler(
    {
      headers: normalizeHeaders(req),
      rawPath: url.pathname,
      body: body || null,
      isBase64Encoded: false,
      requestContext: {
        http: {
          method: req.method ?? "GET",
          path: url.pathname,
        },
      },
    },
    {
      awsRequestId: `local-${Date.now()}`,
      callbackWaitsForEmptyEventLoop: false,
      functionName: "local-chatot-agent",
      functionVersion: "$local",
      invokedFunctionArn: "local",
      logGroupName: "local",
      logStreamName: "local",
      memoryLimitInMB: "1024",
      getRemainingTimeInMillis: () => 300_000,
      done: () => undefined,
      fail: () => undefined,
      succeed: () => undefined,
    }
  );

  res.statusCode = response.statusCode;
  for (const [key, value] of Object.entries(response.headers)) res.setHeader(key, value);
  res.end(response.body);
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    res.statusCode = 500;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        error: "local-server-failed",
        message: error instanceof Error ? error.message : String(error),
      })
    );
  });
});

server.listen(port, host, () => {
  process.stdout.write(`chatot-agent local dashboard: http://${host}:${port}\n`);
});
