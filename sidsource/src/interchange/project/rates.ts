// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Conversion of slide and vibrato rates between register units and semitone fractions. A register rate moves the same
// number of register units at every pitch, a semitone rate a part of the distance to the next semitone, so one can only
// approximate the other; the result states the error at each pitch.

import type { Rate, TrackerProject } from "./model.js";

/** The 16-bit frequency value of a pitch (semitones above C-0) for a player; see {@link equalTemperament}. */
export type Frequencies = (pitch: number) => number;

/** Equal temperament with A-4 at 440 Hz. A player with a table of its own passes that instead. */
export const equalTemperament = (clock: "PAL" | "NTSC" = "PAL"): Frequencies =>
  (pitch) => Math.min(0xffff, Math.round((440 * 2 ** ((pitch - 57) / 12) * 0x1000000) / (clock === "PAL" ? 985248 : 1022727)));

export interface ConvertedRate {
  rate: Rate;
  /** For each pitch, the converted register units divided by the source units, minus one. */
  errors: Array<{ pitch: number; error: number }>;
  /** The largest of them without its sign. */
  worst: number;
}

/**
 * The register units of a rate at a pitch. An exponential rate of index i is the frequency 108 semitones below the note that
 * lies half of i, rounded up, above the pitch (exponent table of SID-Wizard).
 */
export const rateUnits = (rate: Rate, pitch: number, frequencies: Frequencies = equalTemperament()): number => {
  if (rate.unit === "exponential") return rate.index ? Math.floor(frequencies(pitch + Math.ceil(rate.index / 2) - 108)) : 0;
  if (rate.unit === "register") return rate.value;
  return (frequencies(pitch + 1) - frequencies(pitch)) >> rate.shift;
};

function measured(source: Rate, rate: Rate, pitches: readonly number[], frequencies: Frequencies): ConvertedRate {
  const errors = pitches.map((pitch) => {
    const from = rateUnits(source, pitch, frequencies), to = rateUnits(rate, pitch, frequencies);
    return { pitch, error: from ? to / from - 1 : to ? 1 : 0 };
  });
  return { rate, errors, worst: errors.reduce((w, e) => Math.max(w, Math.abs(e.error)), 0) };
}

/**
 * The rate in another unit that has the smallest worst error at the given pitches. `maxShift` is the largest shift of the
 * target, `maxValue` its largest register value.
 */
export function convertRate(source: Rate, unit: "register" | "semitone", pitches: readonly number[], frequencies: Frequencies = equalTemperament(),
  { maxShift = 15, maxValue = 0x7fff }: { maxShift?: number; maxValue?: number } = {}): ConvertedRate {
  const at = pitches.length ? pitches : [48];
  if (source.unit === unit) return measured(source, source, at, frequencies);
  const candidates: Rate[] = [];
  if (unit === "semitone") for (let shift = 0; shift <= maxShift; shift++) candidates.push({ unit, shift });
  else {
    // The value with the smallest worst relative error lies between the smallest and the largest value that is exact somewhere.
    const values = at.map((p) => rateUnits(source, p, frequencies));
    const low = Math.min(...values), high = Math.max(...values);
    const value = low + high ? Math.round((2 * low * high) / (low + high)) : 0;
    candidates.push({ unit, value: Math.min(maxValue, value) });
  }
  return candidates.map((rate) => measured(source, rate, at, frequencies)).reduce((best, next) => (next.worst < best.worst ? next : best));
}

/** Every pitch that a row of the project plays, with the transposition of its order entry. */
export function usedPitches(project: TrackerProject): number[] {
  const pitches = new Set<number>();
  const patterns = new Map(project.patterns.map((p) => [p.id, p]));
  for (const { channels } of project.subtunes) for (const channel of channels) {
    let transpose = 0;
    // Twice, so that a transposition that stays over the loop is counted as well.
    for (let pass = 0; pass < (channel.loop ? 2 : 1); pass++) for (const entry of channel.order.slice(pass ? channel.loop!.entry : 0)) {
      transpose = entry.transpose ?? transpose;
      for (const { note } of patterns.get(entry.pattern)?.rows ?? []) if (note.kind === "on") pitches.add(note.pitch + transpose);
    }
  }
  return [...pitches].sort((a, b) => a - b);
}
