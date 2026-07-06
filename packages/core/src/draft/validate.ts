import { normalizeWhitespace } from "../util/text.js";

export interface DraftValidation {
  valid: boolean;
  issues: string[];
  /** A phrase found in double quotes that also appears in the article context. */
  quotedPhrase?: string;
  /** Character length of the trimmed draft (X's 280 budget). */
  length: number;
  endsWithQuestion: boolean;
}

// Capture text between double quotes (straight or curly), min 3 chars.
const QUOTE_RE = /["“”]([^"“”]{3,}?)["“”]/g;

function normalizeForMatch(value: string): string {
  return normalizeWhitespace(value).toLowerCase();
}

/**
 * Find a double-quoted phrase in the draft that is grounded in the article
 * context (appears there after whitespace/case normalization). Returns the
 * first such phrase, or undefined when none is grounded.
 */
export function findQuotedPhrase(draft: string, context: string): string | undefined {
  const contextNorm = normalizeForMatch(context);
  for (const match of draft.matchAll(QUOTE_RE)) {
    const phrase = match[1]?.trim();
    if (!phrase) continue;
    if (contextNorm.includes(normalizeForMatch(phrase))) return phrase;
  }
  return undefined;
}

export interface ValidateOptions {
  /** Whether this slot must end with a question. */
  endWithQuestion: boolean;
  /** Article context (excerpt + supporting passages) the quote must come from. */
  context: string;
  /** Max characters (default 280). */
  maxChars?: number;
}

/**
 * Validate a drafted reply against the response constraints: non-empty,
 * within the character budget, ends with a question when required, and quotes
 * a phrase grounded in the article context.
 */
export function validateDraft(text: string, opts: ValidateOptions): DraftValidation {
  const trimmed = text.trim();
  const length = trimmed.length;
  const maxChars = opts.maxChars ?? 280;
  const issues: string[] = [];

  if (length === 0) issues.push("empty");
  if (length > maxChars) issues.push(`over-${maxChars}-chars`);

  const endsWithQuestion = /\?["'”)\]]*\s*$/.test(trimmed);
  if (opts.endWithQuestion && !endsWithQuestion) issues.push("missing-question");

  const quotedPhrase = findQuotedPhrase(trimmed, opts.context);
  if (!quotedPhrase) issues.push("no-grounded-quote");

  const valid =
    length > 0 &&
    length <= maxChars &&
    (!opts.endWithQuestion || endsWithQuestion) &&
    quotedPhrase !== undefined;

  return { valid, issues, quotedPhrase, length, endsWithQuestion };
}
