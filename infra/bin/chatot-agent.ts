#!/usr/bin/env node
import { App } from "aws-cdk-lib";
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
  projectName,
  repoRoot,
  scheduleRateMinutes: positiveIntEnv("SCHEDULE_RATE_MINUTES", 15),
});
