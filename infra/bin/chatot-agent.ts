#!/usr/bin/env node
import { App, CliCredentialsStackSynthesizer } from "aws-cdk-lib";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ChatotAgentStack } from "../lib/chatot-agent-stack.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

function positiveIntEnv(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const app = new App();
const projectName = process.env.PROJECT_NAME?.trim() || "chatot-agent";

new ChatotAgentStack(app, "ChatotAgentStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.AWS_REGION || "us-east-2",
  },
  // When the deploying identity can't assume the CDK bootstrap roles (common with
  // scoped SSO/company profiles), set CDK_CLI_CREDENTIALS=1 to deploy with the
  // CLI's own credentials directly — no role assumption, no bootstrap-version SSM
  // check. If the default `cdk-<qualifier>-assets-*` bucket is missing, set
  // CDK_ASSETS_BUCKET to a bucket you own (create it first with `aws s3 mb`).
  synthesizer:
    process.env.CDK_CLI_CREDENTIALS === "1"
      ? new CliCredentialsStackSynthesizer({
          fileAssetsBucketName: process.env.CDK_ASSETS_BUCKET || undefined,
        })
      : undefined,
  projectName,
  repoRoot,
  scheduleRateMinutes: positiveIntEnv("SCHEDULE_RATE_MINUTES", 15),
});
