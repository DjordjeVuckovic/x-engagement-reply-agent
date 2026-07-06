import { z } from "zod";

// Numeric clamping that mirrors lib/automation/monitor-settings.ts in the
// investors-mcp reference: an out-of-range or unparseable value is coerced to
// the nearest bound (or the default), never rejected. Config authored in files
// under PR review should degrade gracefully, exactly like the reference did.

/**
 * Coerce an untrusted config/env value to a scalar string. Objects and arrays
 * are not valid scalar config values, so they collapse to "" and downstream
 * parsing falls back to the default — the intended "garbage in → default"
 * behavior, without risking an "[object Object]" stringification.
 */
export function asString(value: unknown): string {
  switch (typeof value) {
    case "string":
      return value;
    case "number":
    case "bigint":
    case "boolean":
      return String(value);
    // undefined, object, symbol, function — not scalar config values.
    default:
      return "";
  }
}

export function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(asString(value), 10);
  if (!Number.isFinite(parsed)) return fallback;
  if (parsed < min) return min;
  if (parsed > max) return max;
  return parsed;
}

export function clampFloat(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number.parseFloat(asString(value));
  if (!Number.isFinite(parsed)) return fallback;
  if (parsed < min) return min;
  if (parsed > max) return max;
  // Round to 4 decimals, matching the reference clampFloat.
  return Math.round(parsed * 10_000) / 10_000;
}

export function cleanText(value: unknown, fallback: string): string {
  const text = asString(value).replace(/\r/g, "").trim();
  return text || fallback;
}

/** A Zod schema for an integer that clamps to [min, max], defaulting on garbage. */
export const clampedInt = (min: number, max: number, fallback: number) =>
  z.preprocess((v) => clampInt(v, fallback, min, max), z.number().int());

/** A Zod schema for a float clamped to [min, max] and rounded to 4 decimals. */
export const clampedFloat = (min: number, max: number, fallback: number) =>
  z.preprocess((v) => clampFloat(v, fallback, min, max), z.number());

/** A Zod schema for trimmed text with a length cap, defaulting when empty. */
export const cleanedText = (fallback: string, maxLength: number) =>
  z.preprocess((v) => cleanText(v, fallback).slice(0, maxLength), z.string());
