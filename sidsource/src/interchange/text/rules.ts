// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// How the player of a tracker differs in time from "When things happen" (data/sound/sidsource.md): a column of
// doc/design/meaning.md as data. `lift` and `lower` read it; the text never holds any of it.

import type { PackedSettings } from "../packed/types.js";
import type { Adsr } from "../program/model.js";

export interface TimingRules {
  /** The call, counted from the one that opens the gate, in which the pitch and each table of a note start. */
  starts: { pitch: number; wave: number; pulse: number; filter: number };
  /** `lead`: a release comes as many calls before its row as the instrument says; `row`: in the first call of the row. */
  release: "lead" | "row";
  /**
   * Calls of a row in which an effect stands still. `fetch` is the call in which the player reads the next row, `first` the
   * first call of a row.
   */
  rests: { pulse: "fetch" | "none"; pitch: "first" | "none" };
  /** The clock that the pitch table of the player was made for. */
  clock: number;
  /** The player writes one byte to both width registers when every width of the song is a multiple of 16. */
  widthByte: boolean;
  /** The player closes the gate before it writes the envelope of the restart. */
  releaseFirst?: boolean;
  /**
   * Cycles from the writes of one voice to those of the next (`player.write_gap`), for a player that calculates and writes one
   * voice after the other. An attack that the envelope counter misses begins 32768 cycles later, in the next call, and the
   * level that it reaches there depends on the time of the gate within the call.
   */
  voiceGap?: number;
  /** The envelope of a hard restart, for a player that has one for the whole song. */
  restart: Adsr;
}

/** GoatTracker 2 with its default options: -O1 (pulse) and -R1 (slides, vibrato) leave out one call of each row, -A is $0F00. */
export const GOATTRACKER_RULES: TimingRules = {
  starts: { pitch: 1, wave: 1, pulse: 1, filter: 1 },
  release: "lead",
  rests: { pulse: "fetch", pitch: "first" },
  clock: 985000,
  widthByte: true,
  // The player works for about 250 cycles before the first voice and for 230 on each. SIDSource writes the first voice at once.
  // This distance puts the second and the third voice nearest to their places, which are about 480 and 700.
  voiceGap: 300,
  restart: [0, 15, 0, 0],
};

/** The same for a tune that was packed with other options. */
export function packedRules(settings: PackedSettings): TimingRules {
  const adsr = settings.hardRestartAdsr, { voiceGap, ...rules } = GOATTRACKER_RULES;
  return {
    ...rules,
    // A player that copies all registers at the start of a call writes the voices one right after the other.
    ...(settings.copied ? {} : { voiceGap }),
    rests: { pulse: settings.pulseOptimization ? "fetch" : "none", pitch: settings.realtimeOptimization ? "first" : "none" },
    // Editors and packer options that keep all widths apart leave the one-byte form out, also for multiples of 16.
    widthByte: settings.simplePulse !== false,
    // With buffered registers and AD before SR (any -A but $0F00) the control register goes out before both.
    ...(settings.buffered && settings.alternative ? { releaseFirst: true } : {}),
    restart: [adsr >> 12, (adsr >> 8) & 15, (adsr >> 4) & 15, adsr & 15],
  };
}
