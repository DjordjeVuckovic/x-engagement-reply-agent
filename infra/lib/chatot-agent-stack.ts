import { Duration, RemovalPolicy, Stack, Tags, type StackProps } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cloudwatchActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as nodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as scheduler from "aws-cdk-lib/aws-scheduler";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import * as sqs from "aws-cdk-lib/aws-sqs";
import type { Construct } from "constructs";
import path from "node:path";

export interface ChatotAgentStackProps extends StackProps {
  readonly projectName: string;
  readonly repoRoot: string;
  readonly scheduleRateMinutes: number;
}

const SECRET_ARN_ENV_KEYS = [
  "ASANA_PAT_SECRET_ARN",
  "BEDROCK_ASSUME_ROLE_EXTERNAL_ID_SECRET_ARN",
  "INVESTORS_MCP_BEARER_SECRET_ARN",
  "LANGSMITH_API_KEY_SECRET_ARN",
  "RUN_TOKEN_SECRET_ARN",
  "X_BEARER_TOKEN_SECRET_ARN",
] as const;

function envValue(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

function copyRuntimeConfigCommand(inputDir: string, outputDir: string): string[] {
  return [
    `cp -R "${inputDir}/config" "${outputDir}/config"`,
    `cp -R "${inputDir}/prompts" "${outputDir}/prompts"`,
  ];
}

export class ChatotAgentStack extends Stack {
  constructor(scope: Construct, id: string, props: ChatotAgentStackProps) {
    super(scope, id, props);

    Tags.of(this).add("project_name", props.projectName);

    // Cross-account Bedrock invocation (see packages/core/src/draft/aiSdkClient.ts):
    // the role ARN/region are needed at synth time to scope the sts:AssumeRole
    // grant, so — like the account id in any other ARN — they're plain deploy-time
    // config, not a credential. BEDROCK_ASSUME_ROLE_EXTERNAL_ID *is* the sensitive
    // half (a confused-deputy guard, like a shared secret) and goes through
    // Secrets Manager via BEDROCK_ASSUME_ROLE_EXTERNAL_ID_SECRET_ARN below, never
    // as a plain env var.
    const bedrockAssumeRoleArn = envValue("BEDROCK_ASSUME_ROLE_ARN");

    const stateTable = new dynamodb.Table(this, "StateTable", {
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "sk", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const dlq = new sqs.Queue(this, "ScheduleDlq", {
      retentionPeriod: Duration.days(14),
    });

    const handler = new nodejs.NodejsFunction(this, "PipelineHandler", {
      entry: path.join(props.repoRoot, "apps/agent-handler/src/handler.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      timeout: Duration.minutes(5),
      memorySize: 1024,
      tracing: lambda.Tracing.ACTIVE,
      logRetention: logs.RetentionDays.THREE_MONTHS,
      environment: {
        ALLOW_LIVE: envValue("ALLOW_LIVE", "false"),
        ASANA_BASE_URL: envValue("ASANA_BASE_URL", "https://app.asana.com/api/1.0"),
        ASANA_DEFAULT_ASSIGNEE_GID: envValue("ASANA_DEFAULT_ASSIGNEE_GID"),
        ASANA_PROJECT_GID: envValue("ASANA_PROJECT_GID"),
        ASANA_SECTION_GID: envValue("ASANA_SECTION_GID"),
        ASANA_SUBTASK_SIMILARITY_FIELD_GID: envValue("ASANA_SUBTASK_SIMILARITY_FIELD_GID"),
        ASANA_TASK_SIMILARITY_FIELD_GID: envValue("ASANA_TASK_SIMILARITY_FIELD_GID"),
        ASANA_THRESHOLD_ASSIGNEE_GID: envValue("ASANA_THRESHOLD_ASSIGNEE_GID"),
        ASANA_WORKSPACE_GID: envValue("ASANA_WORKSPACE_GID"),
        BEDROCK_ASSUME_ROLE_ARN: bedrockAssumeRoleArn,
        BEDROCK_REGION: envValue("BEDROCK_REGION"),
        CONFIG_DIR: "./config",
        DRAFT_MODE: envValue("DRAFT_MODE", "bedrock"),
        DYNAMODB_TABLE_NAME: stateTable.tableName,
        INVESTORS_MCP_URL: envValue("INVESTORS_MCP_URL", "https://investors-mcp.vercel.app/mcp"),
        LANGSMITH_ENDPOINT: envValue("LANGSMITH_ENDPOINT", "https://api.smith.langchain.com"),
        LANGSMITH_PROJECT: envValue("LANGSMITH_PROJECT", props.projectName),
        LANGSMITH_TRACING: envValue("LANGSMITH_TRACING", "false"),
        LOG_LEVEL: envValue("LOG_LEVEL", "INFO"),
        MCP_MAX_TOPK: envValue("MCP_MAX_TOPK", "20"),
        MCP_TIMEOUT_MS: envValue("MCP_TIMEOUT_MS", "30000"),
        NODE_OPTIONS: "--enable-source-maps",
        POWERTOOLS_LOGGER_LOG_EVENT: "false",
        POWERTOOLS_METRICS_NAMESPACE: "ChatotAgent",
        POWERTOOLS_SERVICE_NAME: props.projectName,
        PROMPTS_DIR: "./prompts",
        RUN_BUDGET_MS: envValue("RUN_BUDGET_MS", "240000"),
        STAGE_TIMEOUT_MS: envValue("STAGE_TIMEOUT_MS", "30000"),
        STATE_STORE: "dynamodb",
        X_API_BASE_URL: envValue("X_API_BASE_URL", "https://api.twitter.com"),
        X_BACKFILL_WINDOW_HOURS: envValue("X_BACKFILL_WINDOW_HOURS", "8"),
        X_MAX_NEW_POSTS_PER_AUTHOR: envValue("X_MAX_NEW_POSTS_PER_AUTHOR", "5"),
        X_REFERENCED_DEPTH_CAP: envValue("X_REFERENCED_DEPTH_CAP", "2"),
        X_REFERENCED_TOTAL_CAP: envValue("X_REFERENCED_TOTAL_CAP", "50"),
        X_SCRAPER_JINA_BASE: envValue("X_SCRAPER_JINA_BASE", "https://r.jina.ai"),
        X_SOURCE: envValue("X_SOURCE", "scraper"),
        ...Object.fromEntries(SECRET_ARN_ENV_KEYS.map((key) => [key, envValue(key)])),
      },
      bundling: {
        format: nodejs.OutputFormat.ESM,
        target: "node22",
        sourceMap: true,
        // Powertools Tracer pulls in aws-xray-sdk-core → cls-hooked, which uses
        // CommonJS require() for Node built-ins. An ESM bundle has no require(),
        // so esbuild's stub throws "Dynamic require of \"util\" is not supported"
        // at init. Shim require() from import.meta.url so those built-ins resolve.
        banner:
          "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);",
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          afterBundling: copyRuntimeConfigCommand,
        },
      },
      depsLockFilePath: path.join(props.repoRoot, "pnpm-lock.yaml"),
    });

    stateTable.grantReadWriteData(handler);
    dlq.grantSendMessages(handler);
    handler.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
        resources: ["*"],
      })
    );
    if (bedrockAssumeRoleArn) {
      handler.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ["sts:AssumeRole"],
          resources: [bedrockAssumeRoleArn],
        })
      );
    }

    for (const key of SECRET_ARN_ENV_KEYS) {
      const arn = envValue(key);
      if (!arn) continue;
      secretsmanager.Secret.fromSecretCompleteArn(this, `${key}Secret`, arn).grantRead(handler);
    }

    const functionUrl = handler.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      cors: {
        allowedHeaders: ["content-type", "x-run-token"],
        // Function URL CORS handles OPTIONS preflight automatically; listing it
        // is rejected (valid: GET, PUT, HEAD, POST, PATCH, DELETE, *).
        allowedMethods: [lambda.HttpMethod.GET, lambda.HttpMethod.POST],
        allowedOrigins: ["*"],
      },
    });

    const scheduleRole = new iam.Role(this, "ScheduleInvokeRole", {
      assumedBy: new iam.ServicePrincipal("scheduler.amazonaws.com"),
    });
    handler.grantInvoke(scheduleRole);
    dlq.grantSendMessages(scheduleRole);

    new scheduler.CfnSchedule(this, "PipelineSchedule", {
      flexibleTimeWindow: { mode: "OFF" },
      scheduleExpression: `rate(${props.scheduleRateMinutes} minutes)`,
      state: "ENABLED",
      target: {
        arn: handler.functionArn,
        roleArn: scheduleRole.roleArn,
        input: JSON.stringify({ source: "aws.scheduler", detailType: "chatot-agent-poll" }),
        retryPolicy: {
          maximumRetryAttempts: 2,
          maximumEventAgeInSeconds: 900,
        },
        deadLetterConfig: {
          arn: dlq.queueArn,
        },
      },
    });

    const alertTopic = new sns.Topic(this, "DlqAlerts", {
      topicName: `${props.projectName}-dlq-alerts`,
    });
    const alertEmail = envValue("ALERT_EMAIL");
    if (alertEmail) alertTopic.addSubscription(new subscriptions.EmailSubscription(alertEmail));
    const pagerDutyUrl = envValue("PAGERDUTY_CLOUDWATCH_INTEGRATION_URL");
    if (pagerDutyUrl) {
      alertTopic.addSubscription(
        new subscriptions.UrlSubscription(pagerDutyUrl, {
          protocol: sns.SubscriptionProtocol.HTTPS,
        })
      );
    }

    const dlqAlarm = new cloudwatch.Alarm(this, "ScheduleDlqNotEmpty", {
      alarmName: `${props.projectName}-schedule-dlq-not-empty`,
      alarmDescription:
        "chatot-agent schedule DLQ has messages; triage and drain it. This alarm self-resolves.",
      metric: dlq.metricApproximateNumberOfMessagesVisible({
        period: Duration.minutes(1),
        statistic: "Maximum",
      }),
      threshold: 0,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      datapointsToAlarm: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    dlqAlarm.addAlarmAction(new cloudwatchActions.SnsAction(alertTopic));
    dlqAlarm.addOkAction(new cloudwatchActions.SnsAction(alertTopic));

    this.exportValue(functionUrl.url, { name: `${props.projectName}-runtime-url` });
    this.exportValue(stateTable.tableName, { name: `${props.projectName}-state-table` });
    this.exportValue(dlq.queueUrl, { name: `${props.projectName}-schedule-dlq-url` });
  }
}
