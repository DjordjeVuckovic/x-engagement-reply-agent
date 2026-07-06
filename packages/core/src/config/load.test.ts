import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL_ID } from "@chatot/shared";
import {
  deriveLabel,
  loadConfig,
  loadPromptSet,
  loadSettings,
  loadWatchlist,
  parseConstraints,
} from "./load.js";
import { memoryConfigSource } from "./source.js";

const SYSTEM = "You draft concise replies for Soofi Safavi on X.";
const CONSTRAINTS = "- Maximum of 280 characters.\n- Use short, simple sentences.";

function fullSource(prompts: Record<string, string>) {
  return memoryConfigSource({
    config: {
      "settings.yaml": "defaultTopK: 40\narticleSimilarityThreshold: 0.72",
      "watchlist.yaml": 'authors:\n  - author: "Jane Doe"\n    handle: "@JaneDoe"',
    },
    prompts: {
      "system.md": SYSTEM,
      "constraints.md": CONSTRAINTS,
      ...prompts,
    },
  });
}

describe("loadSettings", () => {
  it("reads and clamps settings from file", async () => {
    const source = memoryConfigSource({ config: { "settings.yaml": "defaultTopK: 40" } });
    const { settings, origin } = await loadSettings(source);
    expect(origin).toBe("file");
    expect(settings.defaultTopK).toBe(20);
  });

  it("falls back to defaults when settings.yaml is absent", async () => {
    const { settings, origin } = await loadSettings(memoryConfigSource({}));
    expect(origin).toBe("defaults");
    expect(settings.modelId).toBe(DEFAULT_MODEL_ID);
    expect(settings.defaultTopK).toBe(6);
  });
});

describe("loadWatchlist", () => {
  it("reads and normalizes authors from file", async () => {
    const source = memoryConfigSource({
      config: { "watchlist.yaml": 'authors:\n  - author: "Jane"\n    handle: "@Jane"' },
    });
    const { watchlist, origin } = await loadWatchlist(source);
    expect(origin).toBe("file");
    expect(watchlist.authors[0]?.handle).toBe("jane");
  });

  it("yields an empty watchlist when the file is absent", async () => {
    const { watchlist, origin } = await loadWatchlist(memoryConfigSource({}));
    expect(origin).toBe("defaults");
    expect(watchlist.authors).toEqual([]);
  });
});

describe("deriveLabel", () => {
  it("strips the numeric slot prefix and title-cases the slug", () => {
    expect(deriveLabel("01-recommend-and-draft.md")).toBe("Recommend And Draft");
    expect(deriveLabel("06-contrarian-question.md")).toBe("Contrarian Question");
    expect(deriveLabel("agree_and_extend.md")).toBe("Agree And Extend");
  });
});

describe("parseConstraints", () => {
  it("splits lines and strips bullet markers", () => {
    expect(parseConstraints(CONSTRAINTS)).toEqual([
      "Maximum of 280 characters.",
      "Use short, simple sentences.",
    ]);
  });

  it("drops blank lines", () => {
    expect(parseConstraints("- one\n\n\n- two\n")).toEqual(["one", "two"]);
  });
});

describe("loadPromptSet", () => {
  it("orders reply slots by filename and assigns contiguous 1-based indices", async () => {
    const { prompts } = await loadPromptSet(
      fullSource({
        "replies/03-third.md": "Third.",
        "replies/01-first.md": "First.",
        "replies/02-second.md": "Second.",
      })
    );
    expect(prompts.replies.map((r) => [r.index, r.slot])).toEqual([
      [1, "01-first.md"],
      [2, "02-second.md"],
      [3, "03-third.md"],
    ]);
  });

  it("applies frontmatter label and endWithQuestion overrides", async () => {
    const { prompts } = await loadPromptSet(
      fullSource({
        "replies/01-default.md": "Ask a question.",
        "replies/02-override.md":
          "---\nlabel: No Question\nendWithQuestion: false\n---\nMake a claim.",
      })
    );
    expect(prompts.replies[0]).toMatchObject({
      label: "Default",
      endWithQuestion: true,
      body: "Ask a question.",
    });
    expect(prompts.replies[1]).toMatchObject({
      label: "No Question",
      endWithQuestion: false,
      body: "Make a claim.",
    });
  });

  it("supports six or more reply slots by adding files (no code change)", async () => {
    const replies = Object.fromEntries(
      Array.from({ length: 6 }, (_, i) => [`replies/0${i + 1}-slot.md`, `Prompt ${i + 1}.`])
    );
    const { prompts } = await loadPromptSet(fullSource(replies));
    expect(prompts.replies).toHaveLength(6);
    expect(prompts.replies[5]?.index).toBe(6);
  });

  it("throws when the system prompt is missing", async () => {
    const source = memoryConfigSource({ prompts: { "replies/01-a.md": "A." } });
    await expect(loadPromptSet(source)).rejects.toThrow(/system\.md/);
  });

  it("throws when there are no reply prompt files", async () => {
    const source = memoryConfigSource({ prompts: { "system.md": SYSTEM } });
    await expect(loadPromptSet(source)).rejects.toThrow(/reply prompt files/);
  });

  it("throws when a reply prompt body is empty", async () => {
    const source = memoryConfigSource({
      prompts: { "system.md": SYSTEM, "replies/01-empty.md": "---\nlabel: Empty\n---\n" },
    });
    await expect(loadPromptSet(source)).rejects.toThrow(/empty body/);
  });
});

describe("loadConfig", () => {
  it("loads settings, watchlist, and prompts with provenance", async () => {
    const config = await loadConfig(
      fullSource({ "replies/01-a.md": "A.", "replies/02-b.md": "B." })
    );
    expect(config.settings.defaultTopK).toBe(20);
    expect(config.settings.articleSimilarityThreshold).toBe(0.72);
    expect(config.watchlist.authors[0]?.handle).toBe("janedoe");
    expect(config.prompts.replies).toHaveLength(2);
    expect(config.prompts.system).toBe(SYSTEM);
    expect(config.prompts.constraints).toHaveLength(2);
    expect(config.origins).toEqual({
      settings: "file",
      watchlist: "file",
      replyPromptFiles: ["01-a.md", "02-b.md"],
    });
  });
});
