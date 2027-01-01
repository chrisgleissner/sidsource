// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// How the player of a tracker differs in time from "When things happen" (data/sound/sidsource.md): a column of
// doc/design/meaning.md as data. `lift` and `lower` read it; the text never holds any of it.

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
  /** PROTOTYPE (audit/lang): which of the proposed fields the text may use. */
  say?: { tablesEnd?: boolean; pitchOnly?: boolean; rest?: { pitch?: number; pulse?: number } };
  /** The envelope of a hard restart, for a player that has one for the whole song. */
  restart: Adsr;
}

/** GoatTracker 2 with its default options: -O1 (pulse) and -R1 (slides, vibrato) leave out one call of each row, -A is $0F00. */
export const GOATTRACKER_RULES: TimingRules = {
  starts: { pitch: 1, wave: 1, pulse: 1, filter: 1 },
  release: "lead",
  rests: { pulse: "fetch", pitch: "first" },
  restart: [0, 15, 0, 0],
};
