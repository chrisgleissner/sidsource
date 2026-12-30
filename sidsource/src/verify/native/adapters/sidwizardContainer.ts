// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * The few values of a SID-Wizard module that the native adapter needs, from the layout in `SWM-spec.src`. This is not the
 * SIDSource parser (V51); the player reads the module. A file starts with a two-byte load address and a 64-byte header.
 * The sequences follow, each with a length byte after it. The other areas are read from the end of the file: two tempo
 * bytes per subtune, the tempo programs, the chords, and before them the instruments, each followed by its length byte
 * and its name.
 */

import { AdapterError } from "./pinnedTool.js";

export type SwmInstrument = { control: number; ad: number; sr: number };

export type SwmContainer = {
  sids: 1 | 2;
  frameSpeed: number;
  driverType: number;
  /** Encoded base address of the second SID, as `CalcSIDaddID` in `settings.cfg` decodes it. */
  secondSidId: number;
  subtunes: number;
  instruments: readonly SwmInstrument[];
  /** For each channel of each subtune, the calls per row before its first pattern. */
  startTempos: readonly number[];
};

const HEADER = 2, DATA = 66;

export function readSidWizard(bytes: Uint8Array): SwmContainer {
  const magic = String.fromCharCode(...bytes.subarray(HEADER, HEADER + 4));
  if (magic !== "SWM1" && magic !== "SWMS") throw new AdapterError("no-adapter", "not a SID-Wizard module for one or two SIDs");
  const broken = () => new AdapterError("unexplained-bytes", "the module does not have the layout that its header describes");
  if (bytes.length < DATA) throw broken();
  const h = (n: number) => bytes[HEADER + n]!;
  const sids = magic === "SWMS" ? 2 : 1;
  const channels = 3 * sids;
  const sequences = h(12), instrumentCount = h(14), chordBytes = h(15), tempoBytes = h(16);
  const subtunes = sequences === 0 ? 1 : Math.floor((sequences - 1) / channels) + 1;

  // Subtune tempos, tempo programs and chords, from the end.
  const temposAt = bytes.length - 2 * subtunes;
  let end = temposAt - tempoBytes - chordBytes;
  const instruments: SwmInstrument[] = [];
  for (let i = 0; i < instrumentCount; i++) {
    const length = bytes[end - 9]!;
    const start = end - 9 - length;
    if (!(start >= DATA) || length < 16) throw broken();
    instruments.unshift({ control: bytes[start]!, ad: bytes[start + 3]!, sr: bytes[start + 4]! });
    end = start;
  }

  const startTempos: number[] = [];
  let at = DATA;
  for (let s = 0; s < sequences; s++) {
    const first = at;
    // $FE ends a sequence, $FF is followed by the position of its loop.
    while (at < end && bytes[at] !== 0xfe && bytes[at] !== 0xff) at++;
    const length = at + (bytes[at] === 0xff ? 2 : 1) - first;
    if (at >= end || bytes[first + length] !== length) throw broken();
    let tempo = bytes[temposAt + 2 * Math.floor(s / channels)]! & 0x7f;
    // Orderlist commands $B0 to $EF before the first pattern set the tempo of the track (`SEQ_FX`).
    for (let i = first; i < at && bytes[i]! >= 0x80; i++) if (bytes[i]! >= 0xb0 && bytes[i]! < 0xf0) tempo = bytes[i]! - 0xb0;
    startTempos.push(tempo);
    at = first + length + 1;
  }
  return { sids, frameSpeed: h(4), driverType: h(19), secondSidId: h(22), subtunes, instruments, startTempos };
}
