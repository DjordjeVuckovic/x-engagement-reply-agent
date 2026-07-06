export type HttpEvent = {
  readonly headers?: Record<string, string | undefined>;
  readonly body?: string | null;
  readonly isBase64Encoded?: boolean;
  readonly rawPath?: string;
  readonly pathParameters?: Record<string, string | undefined>;
  readonly requestContext?: {
    readonly http?: {
      readonly method?: string;
      readonly path?: string;
    };
  };
};

export type HttpResponse = {
  readonly statusCode: number;
  readonly headers: Record<string, string>;
  readonly body: string;
};

const JSON_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "content-type,x-run-token",
  "content-type": "application/json; charset=utf-8",
} as const;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringRecord(value: unknown): value is Record<string, string | undefined> {
  if (!isRecord(value)) return false;
  return Object.values(value).every((item) => item === undefined || typeof item === "string");
}

export function isHttpEvent(event: unknown): event is HttpEvent {
  if (!isRecord(event)) return false;
  const requestContext = event.requestContext;
  if (!isRecord(requestContext)) return false;
  return isRecord(requestContext.http);
}

export function methodOf(event: HttpEvent): string {
  return event.requestContext?.http?.method?.toUpperCase() ?? "GET";
}

export function pathOf(event: HttpEvent): string {
  return event.rawPath ?? event.requestContext?.http?.path ?? "/";
}

export function header(event: HttpEvent, name: string): string | undefined {
  const headers = event.headers ?? {};
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

export function parseBody(event: HttpEvent): unknown {
  if (!event.body) return {};
  const text = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;
  return JSON.parse(text) as unknown;
}

export function json(statusCode: number, body: unknown): HttpResponse {
  return {
    statusCode,
    headers: { ...JSON_HEADERS },
    body: JSON.stringify(body),
  };
}

export function html(statusCode: number, body: string): HttpResponse {
  return {
    statusCode,
    headers: {
      ...JSON_HEADERS,
      "content-type": "text/html; charset=utf-8",
    },
    body,
  };
}

export function empty(statusCode = 204): HttpResponse {
  return {
    statusCode,
    headers: { ...JSON_HEADERS },
    body: "",
  };
}

export function stringHeaders(value: unknown): Record<string, string | undefined> {
  return isStringRecord(value) ? value : {};
}
