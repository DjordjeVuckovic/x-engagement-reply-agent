import { parse as parseYaml } from "yaml";

export interface ParsedFrontmatter {
  /** Parsed YAML frontmatter object ({} when absent). */
  data: unknown;
  /** The document body with frontmatter stripped and outer whitespace trimmed. */
  content: string;
}

// Matches a leading `---\n ... \n---` block. A file that opens with `---` but
// never closes it is treated as having no frontmatter (the whole file is body).
const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;

/**
 * Split optional YAML frontmatter from a Markdown prompt file. Deterministic,
 * dependency-light (no gray-matter), CRLF-normalized.
 */
export function parseFrontmatter(raw: string): ParsedFrontmatter {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const match = FRONTMATTER_RE.exec(normalized);
  if (!match) {
    return { data: {}, content: normalized.trim() };
  }
  const yamlText = match[1] ?? "";
  const parsed: unknown = yamlText.trim() ? parseYaml(yamlText) : {};
  const body = normalized.slice(match[0].length);
  return { data: parsed ?? {}, content: body.trim() };
}
