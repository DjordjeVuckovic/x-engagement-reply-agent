import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { loadEnv, type Env } from "@chatot/core";

type SecretTarget = {
  readonly secretArnEnv: string;
  readonly targetEnv: keyof Pick<
    Env,
    | "ASANA_PAT"
    | "BEDROCK_ASSUME_ROLE_EXTERNAL_ID"
    | "INVESTORS_MCP_BEARER"
    | "LANGSMITH_API_KEY"
    | "RUN_TOKEN"
    | "X_BEARER_TOKEN"
  >;
};

const SECRET_TARGETS: readonly SecretTarget[] = [
  { secretArnEnv: "ASANA_PAT_SECRET_ARN", targetEnv: "ASANA_PAT" },
  {
    secretArnEnv: "BEDROCK_ASSUME_ROLE_EXTERNAL_ID_SECRET_ARN",
    targetEnv: "BEDROCK_ASSUME_ROLE_EXTERNAL_ID",
  },
  { secretArnEnv: "INVESTORS_MCP_BEARER_SECRET_ARN", targetEnv: "INVESTORS_MCP_BEARER" },
  { secretArnEnv: "LANGSMITH_API_KEY_SECRET_ARN", targetEnv: "LANGSMITH_API_KEY" },
  { secretArnEnv: "RUN_TOKEN_SECRET_ARN", targetEnv: "RUN_TOKEN" },
  { secretArnEnv: "X_BEARER_TOKEN_SECRET_ARN", targetEnv: "X_BEARER_TOKEN" },
];

let cachedClient: SecretsManagerClient | null = null;

function client(region: string): SecretsManagerClient {
  cachedClient ??= new SecretsManagerClient({ region });
  return cachedClient;
}

async function resolveSecretString(arn: string, region: string): Promise<string | undefined> {
  const response = await client(region).send(new GetSecretValueCommand({ SecretId: arn }));
  const value = response.SecretString?.trim();
  if (!value) return undefined;

  return value;
}

/**
 * Runtime env loader. Direct env values work for local execution; deployed
 * secrets should be supplied as *_SECRET_ARN values and are resolved lazily from
 * Secrets Manager before the shared EnvSchema validates the final shape.
 */
export async function loadRuntimeEnv(source: NodeJS.ProcessEnv = process.env): Promise<Env> {
  const base = loadEnv(source);
  const overlay: NodeJS.ProcessEnv = { ...source };

  for (const target of SECRET_TARGETS) {
    if (overlay[target.targetEnv]) continue;

    const arn = overlay[target.secretArnEnv]?.trim();
    if (!arn) continue;

    const value = await resolveSecretString(arn, base.AWS_REGION);
    if (value) overlay[target.targetEnv] = value;
  }

  const env = loadEnv(overlay);
  return env;
}
