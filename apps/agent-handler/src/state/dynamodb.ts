import {
  ConditionalCheckFailedException,
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import type { RunSummary } from "@chatot/shared";
import { emptyPollState, type PollState, type StateStore } from "@chatot/core";

const STATE_PK = "STATE";
const STATE_SK = "POLL";
const LOCK_PK = "LOCK";
const LOCK_SK = "RUN";
const RUN_PK = "RUN";
const RUN_KEY_PK = "RUN_KEY";

type StoredItem = {
  pk: string;
  sk: string;
  payload?: string;
  runKey?: string;
  startedAt?: string;
  owner?: string;
  expiresAt?: number;
};

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || value.trim() === "") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function isConditionalFailure(error: unknown): boolean {
  return (
    error instanceof ConditionalCheckFailedException ||
    (typeof error === "object" &&
      error !== null &&
      "name" in error &&
      error.name === "ConditionalCheckFailedException")
  );
}

/**
 * Single-table DynamoDB StateStore:
 * - STATE/POLL holds cursor + dedupe state.
 * - RUN/<startedAt>#<runKey> lists run history newest-first.
 * - RUN_KEY/<runKey> supports direct lookup without scanning.
 * - LOCK/RUN is the distributed run lock.
 */
export class DynamoStateStore implements StateStore {
  private readonly doc: DynamoDBDocumentClient;

  constructor(
    private readonly tableName: string,
    client = new DynamoDBClient({})
  ) {
    this.doc = DynamoDBDocumentClient.from(client, {
      marshallOptions: { removeUndefinedValues: true },
    });
  }

  async loadState(): Promise<PollState> {
    const result = await this.doc.send(
      new GetCommand({ TableName: this.tableName, Key: { pk: STATE_PK, sk: STATE_SK } })
    );
    const item = result.Item as StoredItem | undefined;
    return parseJson(item?.payload, emptyPollState());
  }

  async saveState(state: PollState): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: { pk: STATE_PK, sk: STATE_SK, payload: JSON.stringify(state) } satisfies StoredItem,
      })
    );
  }

  async saveRun(summary: RunSummary): Promise<void> {
    const payload = JSON.stringify(summary);
    const historyItem = {
      pk: RUN_PK,
      sk: `${summary.startedAt}#${summary.runKey}`,
      runKey: summary.runKey,
      startedAt: summary.startedAt,
      payload,
    } satisfies StoredItem;
    const lookupItem = {
      pk: RUN_KEY_PK,
      sk: summary.runKey,
      runKey: summary.runKey,
      startedAt: summary.startedAt,
      payload,
    } satisfies StoredItem;

    await this.doc.send(new PutCommand({ TableName: this.tableName, Item: historyItem }));
    await this.doc.send(new PutCommand({ TableName: this.tableName, Item: lookupItem }));
  }

  async listRuns(limit = 20): Promise<RunSummary[]> {
    const result = await this.doc.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: { ":pk": RUN_PK },
        ScanIndexForward: false,
        Limit: limit,
      })
    );
    return (result.Items ?? [])
      .map((item) => parseJson<RunSummary | null>((item as StoredItem).payload, null))
      .filter((summary): summary is RunSummary => summary !== null);
  }

  async getRun(runKey: string): Promise<RunSummary | null> {
    const result = await this.doc.send(
      new GetCommand({ TableName: this.tableName, Key: { pk: RUN_KEY_PK, sk: runKey } })
    );
    const item = result.Item as StoredItem | undefined;
    return parseJson<RunSummary | null>(item?.payload, null);
  }

  async acquireLock(owner: string, ttlMs: number, nowMs: number): Promise<boolean> {
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.tableName,
          Item: {
            pk: LOCK_PK,
            sk: LOCK_SK,
            owner,
            expiresAt: nowMs + ttlMs,
          } satisfies StoredItem,
          ConditionExpression:
            "attribute_not_exists(pk) OR #owner = :owner OR expiresAt <= :now",
          ExpressionAttributeNames: { "#owner": "owner" },
          ExpressionAttributeValues: { ":owner": owner, ":now": nowMs },
        })
      );
      return true;
    } catch (error) {
      if (isConditionalFailure(error)) return false;
      throw error;
    }
  }

  async releaseLock(owner: string): Promise<void> {
    try {
      await this.doc.send(
        new DeleteCommand({
          TableName: this.tableName,
          Key: { pk: LOCK_PK, sk: LOCK_SK },
          ConditionExpression: "#owner = :owner",
          ExpressionAttributeNames: { "#owner": "owner" },
          ExpressionAttributeValues: { ":owner": owner },
        })
      );
    } catch (error) {
      if (!isConditionalFailure(error)) throw error;
    }
  }
}
