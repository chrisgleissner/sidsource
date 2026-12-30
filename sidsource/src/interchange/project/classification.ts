// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// What a writer of a tracker project did with each source element (doc/design/tracker-project.md). The losses of the
// conversion reports are derived from it. The verifier does not read it.

import { isDeepStrictEqual } from "../deepEqual.js";
import { LossCode, type Loss, type LossSeverity } from "../loss.js";

/** The classes of doc/conversion-guarantees.md. */
export type Classification = "EXACT" | "EQUIVALENT" | "EXPANDED" | "APPROXIMATE" | "UNSUPPORTED" | "UNKNOWN";

export interface Classified {
  element: string;
  classification: Classification;
  /** The musical effect, as a sentence. Empty for an element that arrives unchanged. */
  effect: string;
  /** Code of the loss; needed for every class that loses or changes something. */
  code?: LossCode;
}

export const exact = (element: string): Classified => ({ element, classification: "EXACT", effect: "" });

const SEVERITY: Record<Classification, LossSeverity | undefined> = {
  EXACT: undefined, EQUIVALENT: "info", EXPANDED: "info", APPROXIMATE: "approx", UNSUPPORTED: "lost", UNKNOWN: "lost",
};

/** What a value that did not arrive means for the music. */
const MEANING: Record<string, string> = {
  lasts: "the effect stops at another moment", hold: "wave steps are shorter", detune: "the detune is missing", growth: "the vibrato does not grow",
  restart: "notes are prepared differently", gateLead: "notes are released at another moment", waveSpeed: "the wave table runs at another speed",
  transpose: "the pitch differs", advance: "parts of the player run at another rate", rules: "the player acts on rows at other moments",
  idle: "table steps are shorter", track: "keyboard tracking is missing", set: "a table value differs", add: "a sweep differs",
  calls: "a time differs", note: "notes differ", commands: "commands differ", pitch: "a pitch differs", name: "a name differs",
  gateOff: "the release of notes differs", routeFilter: "the instrument does not route its voice to the filter", tables: "another table position plays", vibrato: "the vibrato differs", loop: "the song continues elsewhere", end: "the end of the song differs",
};

/** The value without keys that hold undefined, so that an absent field and an undefined one compare equal. */
export function defined<T>(value: T): T {
  if (Array.isArray(value)) return value.map(defined) as T;
  if (!value || typeof value !== "object" || ArrayBuffer.isView(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, defined(v)])) as T;
}

/** The path of the first difference, as field names and list positions; undefined when the values are equal. */
export function firstDifference(source: unknown, written: unknown, path: Array<string | number> = []): Array<string | number> | undefined {
  if (isDeepStrictEqual(source, written)) return undefined;
  if (!source || !written || typeof source !== "object" || typeof written !== "object" || ArrayBuffer.isView(source)) return path;
  for (const key of new Set([...Object.keys(source), ...Object.keys(written)])) {
    const at = firstDifference((source as Record<string, unknown>)[key], (written as Record<string, unknown>)[key], [...path, Array.isArray(source) ? Number(key) : key]);
    if (at) return at;
  }
  return path;
}

/**
 * The classification of one element from what was read back. `moved`: the element is equal only after its positions or its
 * parts were mapped to where the writer put them.
 */
export function compared(element: string, source: unknown, written: unknown, { moved = false, code = LossCode.WARNING }: { moved?: boolean; code?: LossCode } = {}): Classified {
  const path = firstDifference(defined(source), defined(written));
  if (!path) return moved ? { element, classification: "EQUIVALENT", effect: "" } : exact(element);
  const field = [...path].reverse().find((k): k is string => typeof k === "string" && k in MEANING) ?? path.find((k) => typeof k === "string");
  const meaning = typeof field === "string" ? MEANING[field] ?? "a value differs" : "the content differs";
  return { element, classification: "APPROXIMATE", code, effect: `${element} is not written as it is: ${meaning} (${path.join(".") || "all of it"}).` };
}

/** One loss for each element that does not arrive unchanged; an equivalent element without a sentence is none. */
export function classificationLosses(classified: readonly Classified[]): Loss[] {
  return classified.flatMap(({ element, classification, effect, code }) => {
    const severity = SEVERITY[classification];
    if (!severity || (classification === "EQUIVALENT" && !effect)) return [];
    return [{ stage: "write" as const, code: code ?? LossCode.WARNING, severity, count: 1, where: element, message: effect }];
  });
}
