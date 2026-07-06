import { z } from "zod";

/**
 * Optional YAML frontmatter at the top of a reply-prompt Markdown file. Both
 * fields are optional; a bare prompt file (no frontmatter) is valid.
 */
export const PromptFrontmatterSchema = z
  .object({
    /** Human label for the slot; defaults to a title derived from the filename. */
    label: z.string().trim().min(1).optional(),
    /**
     * Whether this reply must end with a thought-provoking question. Defaults
     * to true (the global rule); a prompt file may set `false` to override it.
     */
    endWithQuestion: z.boolean().optional(),
  })
  .strict();

export type PromptFrontmatter = z.infer<typeof PromptFrontmatterSchema>;

/** One reply slot loaded from prompts/replies/NN-<slug>.md, in filename order. */
export interface ReplyPrompt {
  /** 1-based slot index derived from sort order (NOT the filename number). */
  index: number;
  /** Source filename, e.g. "01-recommend-and-draft.md". */
  slot: string;
  /** Display label (frontmatter `label` or derived from the filename). */
  label: string;
  /** The prompt instruction body (frontmatter stripped). */
  body: string;
  /** Effective end-with-question rule for this slot. */
  endWithQuestion: boolean;
}

/** The full set of prompt inputs loaded from the prompts/ directory. */
export interface PromptSet {
  /** prompts/system.md — the drafting system prompt. */
  system: string;
  /** prompts/constraints.md — global response constraints, one per line. */
  constraints: string[];
  /** prompts/replies/*.md — ordered reply slots (>= 1). */
  replies: ReplyPrompt[];
}
