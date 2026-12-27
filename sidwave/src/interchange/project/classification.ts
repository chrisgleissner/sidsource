// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDWave Player Exception.
// What a writer of a tracker project did with each source element (doc/design/tracker-project.md). The losses of the
// conversion reports are derived from it. The verifier does not read it.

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

/** One loss for each element that does not arrive unchanged; an equivalent element without a sentence is none. */
export function classificationLosses(classified: readonly Classified[]): Loss[] {
  return classified.flatMap(({ element, classification, effect, code }) => {
    const severity = SEVERITY[classification];
    if (!severity || (classification === "EQUIVALENT" && !effect)) return [];
    return [{ stage: "write" as const, code: code ?? LossCode.WARNING, severity, count: 1, where: element, message: effect }];
  });
}
