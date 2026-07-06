import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Abstraction over the config/prompts filesystem so loaders stay pure and
 * unit-testable. The node implementation reads real files; tests use an
 * in-memory source. This is the single I/O boundary for configuration.
 */
export interface ConfigSource {
  /** Read a file from the config dir (e.g. "settings.yaml"); null if missing. */
  readConfig(name: string): Promise<string | null>;
  /** Read a file from the prompts dir (e.g. "system.md"); null if missing. */
  readPrompt(relPath: string): Promise<string | null>;
  /** Sorted `.md` filenames under prompts/replies (filename order); [] if none. */
  listReplyPrompts(): Promise<string[]>;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

/** Filesystem-backed config source rooted at the given config and prompts dirs. */
export function nodeConfigSource(configDir: string, promptsDir: string): ConfigSource {
  const readOrNull = async (path: string): Promise<string | null> => {
    try {
      return await readFile(path, "utf8");
    } catch (error) {
      if (isEnoent(error)) return null;
      throw error;
    }
  };

  return {
    readConfig: (name) => readOrNull(join(configDir, name)),
    readPrompt: (relPath) => readOrNull(join(promptsDir, relPath)),
    listReplyPrompts: async () => {
      try {
        const entries = await readdir(join(promptsDir, "replies"));
        return entries.filter((name) => name.toLowerCase().endsWith(".md")).sort();
      } catch (error) {
        if (isEnoent(error)) return [];
        throw error;
      }
    },
  };
}

/**
 * In-memory config source for tests. `config` and `prompts` map relative paths
 * to file contents; reply-prompt listing is derived from `prompts` keys under
 * "replies/".
 */
export function memoryConfigSource(input: {
  config?: Record<string, string>;
  prompts?: Record<string, string>;
}): ConfigSource {
  const config = input.config ?? {};
  const prompts = input.prompts ?? {};
  return {
    readConfig: (name) => Promise.resolve(name in config ? config[name]! : null),
    readPrompt: (relPath) => Promise.resolve(relPath in prompts ? prompts[relPath]! : null),
    listReplyPrompts: () =>
      Promise.resolve(
        Object.keys(prompts)
          .filter((key) => key.startsWith("replies/") && key.toLowerCase().endsWith(".md"))
          .map((key) => key.slice("replies/".length))
          .filter((name) => !name.includes("/"))
          .sort()
      ),
  };
}
