// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The rate of a slide or a vibrato in the unit of the target that is nearest to a number of register units.

import type { TargetCapabilities } from "../capabilities.js";
import type { Rate } from "../model.js";
import { rateUnits } from "../rates.js";

/** `vibrato`: the depth of a vibrato; a target can hold fewer values there. */
export function nearestRate(units: number, pitch: number, from: Rate, source: TargetCapabilities, target: TargetCapabilities, vibrato = false, semitones = true): { rate: Rate; error: number } {
  const kinds = vibrato ? target.vibrato.depths : target.slide.rates;
  const candidates: Rate[] = [];
  if (kinds.includes("exponential")) {
    // A vibrato of this player holds 16 depths, every eighth index.
    for (let index = 0; index < 256; index += vibrato ? 8 : 1) if (index <= (vibrato ? 120 : 255)) candidates.push({ unit: "exponential", index });
  }
  const step = vibrato ? target.vibrato.registerStep : 1;
  if (kinds.includes("register")) candidates.push({ unit: "register", value: step * Math.min(vibrato ? 255 : 0x7fff, Math.round(units / step)) });
  if (semitones && kinds.includes("semitone")) {
    if (from.unit === "semitone") candidates.push(from);
    else if (vibrato) for (let shift = 0; shift <= (target.vibrato.semitoneShifts ?? -1); shift++) candidates.push({ unit: "semitone", shift });
  }
  const error = (rate: Rate): number => (units ? Math.abs(rateUnits(rate, pitch) / units - 1) : rateUnits(rate, pitch) ? 1 : 0);
  // A semitone rate follows the pitch, so it stays when it is as near as any other.
  const best = candidates.reduce((a, b) => (error(b) < error(a) || (error(b) === error(a) && b.unit === "semitone") ? b : a));
  return { rate: best, error: error(best) };
}
