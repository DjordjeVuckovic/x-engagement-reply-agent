import { parse as parseYaml } from "yaml";
import {
  parseSettings,
  parseWatchlist,
  PromptFrontmatterSchema,
  type PromptSet,
  type ReplyPrompt,
  type Settings,
  type Watchlist,
} from "@chatot/shared";
import { parseFrontmatter } from "./frontmatter.js";
import type { ConfigSource } from "./source.js";

const SETTINGS_FILE = "settings.yaml";
const WATCHLIST_FILE = "watchlist.yaml";
const SYSTEM_PROMPT_FILE = "system.md";
const CONSTRAINTS_FILE = "constraints.md";

/** Provenance of a loaded config value — used for the "config from files" UI. */
export type ConfigOrigin = "file" | "defaults";

export interface LoadedConfig {
  settings: Settings;
  watchlist: Watchlist;
  prompts: PromptSet;
  origins: {
    settings: ConfigOrigin;
    watchlist: ConfigOrigin;
    /** Filenames actually read, for the dashboard's file-provenance panel. */
    replyPromptFiles: string[];
  };
}

function parseYamlOrThrow(text: string, label: string): unknown {
  try {
    return parseYaml(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to parse ${label}: ${detail}`);
  }
}

/** Load settings.yaml; a missing file falls back to clamped defaults. */
export async function loadSettings(
  source: ConfigSource
): Promise<{ settings: Settings; origin: ConfigOrigin }> {
  const raw = await source.readConfig(SETTINGS_FILE);
  if (raw === null) {
    return { settings: parseSettings({}), origin: "defaults" };
  }
  return { settings: parseSettings(parseYamlOrThrow(raw, SETTINGS_FILE)), origin: "file" };
}

/** Load watchlist.yaml; a missing file yields an empty watchlist. */
export async function loadWatchlist(
  source: ConfigSource
): Promise<{ watchlist: Watchlist; origin: ConfigOrigin }> {
  const raw = await source.readConfig(WATCHLIST_FILE);
  if (raw === null) {
    return { watchlist: { authors: [] }, origin: "defaults" };
  }
  return { watchlist: parseWatchlist(parseYamlOrThrow(raw, WATCHLIST_FILE)), origin: "file" };
}

/** Derive a display label from a reply-prompt filename (strips NN- prefix). */
export function deriveLabel(filename: string): string {
  const base = filename.replace(/\.md$/i, "");
  const withoutIndex = base.replace(/^\d+[-_]?/, "");
  const words = withoutIndex.replace(/[-_]+/g, " ").trim();
  if (!words) return base;
  return words.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Split constraints.md into individual constraint lines (bullets stripped). */
export function parseConstraints(text: string): string[] {
  return text
    .replace(/\r/g, "")
    .split("\n")
    .map((line) =>
      line
        .trim()
        .replace(/^[-*]\s+/, "")
        .trim()
    )
    .filter(Boolean);
}

/**
 * Load the prompt set: system.md, constraints.md, and the ordered reply slots.
 * Prompts are core config (shipped in the repo), so a missing system prompt or
 * zero reply slots is a hard error — the agent cannot draft without them.
 */
export async function loadPromptSet(
  source: ConfigSource
): Promise<{ prompts: PromptSet; replyPromptFiles: string[] }> {
  const systemRaw = await source.readPrompt(SYSTEM_PROMPT_FILE);
  const system = (systemRaw ?? "").trim();
  if (!system) {
    throw new Error(`Missing or empty required prompt file: ${SYSTEM_PROMPT_FILE}`);
  }

  const constraintsRaw = await source.readPrompt(CONSTRAINTS_FILE);
  const constraints = constraintsRaw ? parseConstraints(constraintsRaw) : [];

  const files = await source.listReplyPrompts();
  if (files.length === 0) {
    throw new Error("No reply prompt files found under prompts/replies/*.md");
  }

  const replies: ReplyPrompt[] = [];
  for (const filename of files) {
    const raw = await source.readPrompt(`replies/${filename}`);
    if (raw === null) continue;
    const { data, content } = parseFrontmatter(raw);
    const frontmatter = PromptFrontmatterSchema.parse(data ?? {});
    if (!content) {
      throw new Error(`Reply prompt file has empty body: replies/${filename}`);
    }
    replies.push({
      // Contiguous 1-based index over slots actually read (a listed-but-null
      // file leaves no gap), not the raw filename position.
      index: replies.length + 1,
      slot: filename,
      label: frontmatter.label ?? deriveLabel(filename),
      body: content,
      endWithQuestion: frontmatter.endWithQuestion ?? true,
    });
  }

  if (replies.length === 0) {
    throw new Error("No readable reply prompt files under prompts/replies/*.md");
  }

  return { prompts: { system, constraints, replies }, replyPromptFiles: files };
}

/** Load the full agent configuration (settings + watchlist + prompts). */
export async function loadConfig(source: ConfigSource): Promise<LoadedConfig> {
  const [
    { settings, origin: settingsOrigin },
    { watchlist, origin: watchlistOrigin },
    promptResult,
  ] = await Promise.all([loadSettings(source), loadWatchlist(source), loadPromptSet(source)]);

  return {
    settings,
    watchlist,
    prompts: promptResult.prompts,
    origins: {
      settings: settingsOrigin,
      watchlist: watchlistOrigin,
      replyPromptFiles: promptResult.replyPromptFiles,
    },
  };
}
