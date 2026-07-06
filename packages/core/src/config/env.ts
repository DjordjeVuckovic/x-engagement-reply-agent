import { EnvSchema, type Env } from "@chatot/shared";

/** Parse and validate environment configuration (defaults to process.env). */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return EnvSchema.parse(source);
}

export type { Env };
