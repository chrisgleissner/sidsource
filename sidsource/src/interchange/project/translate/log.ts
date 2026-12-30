// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// What the translation did with each source element: the worst class of everything that happened to it, with each musical
// effect once.

import { isDeepStrictEqual } from "../../deepEqual.js";
import { LossCode } from "../../loss.js";
import { defined, type Classification, type Classified } from "../classification.js";

const ORDER: Classification[] = ["EXACT", "EQUIVALENT", "EXPANDED", "APPROXIMATE", "UNSUPPORTED", "UNKNOWN"];

export class TranslationLog {
  private readonly entries = new Map<string, { classification: Classification; effects: Set<string>; code: LossCode; error: number }>();

  /** `error` is the largest relative error of an approximated value; the sentence names it. */
  note(element: string, classification: Classification, effect = "", code: LossCode = LossCode.WARNING, error = 0): void {
    const at = this.entries.get(element) ?? { classification: "EXACT" as Classification, effects: new Set<string>(), code, error: 0 };
    if (ORDER.indexOf(classification) > ORDER.indexOf(at.classification)) { at.classification = classification; at.code = code; }
    if (effect) at.effects.add(effect);
    at.error = Math.max(at.error, error);
    this.entries.set(element, at);
  }

  approximate(element: string, effect: string, error = 0, code: LossCode = LossCode.WARNING): void {
    this.note(element, "APPROXIMATE", effect, code, error);
  }

  unsupported(element: string, effect: string, code: LossCode = LossCode.COMMAND_DROPPED): void {
    this.note(element, "UNSUPPORTED", effect, code);
  }

  /** One classification for the element: without a note it is EXACT when its value is unchanged, else EQUIVALENT. */
  settle(element: string, source: unknown, translated: unknown): void {
    this.note(element, isDeepStrictEqual(defined(source), defined(translated)) ? "EXACT" : "EQUIVALENT");
  }

  classified(): Classified[] {
    return [...this.entries].map(([element, { classification, effects, code, error }]) => ({
      element, classification, code,
      effect: effects.size ? `${element}: ${[...effects].join("; ")}${error ? ` (largest error ${(100 * error).toFixed(0)} %)` : ""}.` : "",
    }));
  }
}
