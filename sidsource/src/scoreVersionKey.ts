// SPDX-License-Identifier: GPL-2.0-or-later
import { isMap, isScalar, parseDocument } from "yaml";

export const SCORE_VERSION_KEY = "sidsource";
export const LEGACY_SCORE_VERSION_KEY = "sidwave";

export function normalizeScoreVersion<T>(value: T): T {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || !Object.prototype.hasOwnProperty.call(value, LEGACY_SCORE_VERSION_KEY) || Object.prototype.hasOwnProperty.call(value, SCORE_VERSION_KEY)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key === LEGACY_SCORE_VERSION_KEY ? SCORE_VERSION_KEY : key, entry,
  ])) as T;
}

/** Rename just the top-level YAML key, preserving its order, comments and value. */
export function normalizeScoreVersionKey(contents: unknown): boolean {
  if (!isMap(contents) || contents.has(SCORE_VERSION_KEY)) return false;
  const key = contents.items.find((pair) => isScalar(pair.key) && pair.key.value === LEGACY_SCORE_VERSION_KEY)?.key;
  if (!isScalar(key)) return false;
  key.value = SCORE_VERSION_KEY;
  return true;
}


/** Preserve the original text when it has no legacy header to update. */
export function normalizeScoreText(text: string): string {
  if (!text.includes(LEGACY_SCORE_VERSION_KEY)) return text;
  const doc = parseDocument(text);
  return doc.errors.length === 0 && normalizeScoreVersionKey(doc.contents)
    ? doc.toString({ lineWidth: 0 })
    : text;
}
