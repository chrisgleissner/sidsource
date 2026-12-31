// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// A packed tune: an editor's player and its song data as one memory image.

import { InterchangeInputError } from "../errors.js";

export interface PackedImage {
  /** The C64 data of the file, without a load address. */
  data: Uint8Array;
  load: number;
  /** Header fields of a PSID or RSID; a PRG has none of them. */
  sid?: {
    init: number; play: number; songs: number; startSong: number; speed: number; name: string; author: string; released: string;
    clock: string; model: string;
    /** The stored 32-byte title, author and release fields. */
    textBytes: [Uint8Array, Uint8Array, Uint8Array];
    /** For each song: the header calls the player from the CIA timer, not once per video frame. */
    cia: boolean[];
  };
}

export interface PackedNote {
  severity: "info" | "approx" | "lost";
  code: string;
  message: string;
}

export interface PackedSettings {
  /** Player calls per video frame as the file plays; 0 is every second frame. */
  speed: number;
  hardRestartAdsr: number;
  clock?: string;
  model?: string;
  /** The tune has another A-4 than the standard table. */
  tuningHz?: number;
  customTuning?: boolean;
  /** The register values of the notes from `first` on, as the file's table holds them. */
  pitches: { first: number; values: number[] };
  /** The player writes AD before SR at hard restart. */
  alternative: boolean;
  buffered: boolean;
  /** An older player that writes the registers of a call in another order than GoatTracker 2.77. */
  olderPlayer?: string;
}

export interface PackedSong {
  /** The song in the format of the target, ready for its reader. */
  bytes: Uint8Array;
  /** The player that was found, such as "GoatTracker 2.73 to 2.75". */
  player: string;
  /** What a packed file does not hold, and player settings that are not part of the song file. */
  notes: PackedNote[];
  /** Settings that the song is meant to be played with; a song file holds none of them. */
  settings: PackedSettings;
  /** Facts for reports and `info`. */
  facts: Record<string, string | number | boolean | string[]>;
}

export interface DecodeOptions {
  /** Decode also when the file's own code that drives the player cannot be checked; the song notes it. */
  unverifiedEntry?: boolean;
}

/** CPU time that decoding one file may take; `info` calls it on files of unknown origin. */
export const DECODE_CPU_MS = 2000;

export interface CpuBudget {
  expired(): boolean;
  /** Throws `PackedError` once the time is used up. */
  check(): void;
}

export function cpuBudget(ms = DECODE_CPU_MS): CpuBudget {
  const from = process.cpuUsage();
  const expired = (): boolean => { const used = process.cpuUsage(from); return (used.user + used.system) / 1000 > ms; };
  return { expired, check: () => { if (expired()) throw new PackedError(`decoding needs more than ${ms / 1000} s of CPU time`); } };
}

export interface PackedFormat<Match = unknown> {
  id: string;
  name: string;
  /** Format id of the decoded song. */
  target: string;
  /** Finds the player by its code; undefined when the image does not hold it. */
  recognise(image: PackedImage, budget: CpuBudget): Match | undefined;
  /** Decodes the song; throws `PackedError` when the result cannot be shown to be exact. */
  decode(image: PackedImage, match: Match, options: DecodeOptions, budget: CpuBudget): PackedSong;
}

/** A recognised tune that cannot be decoded exactly; the message is the reason. */
export class PackedError extends InterchangeInputError {
  constructor(message: string) { super(message); this.name = "PackedError"; }
}
