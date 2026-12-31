// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * The few values of a GoatTracker or GTUltra song file that the native adapter needs: which editor saved it, its
 * channel count, its subtunes, its editor settings and the restart settings of its instruments. The layout follows `loadsong` in
 * `src/gsong.c` of GoatTracker 2.77 and of GTUltra. This is not the SIDSource parser (V51); the relocator reads the song.
 */

import { AdapterError } from "./pinnedTool.js";

export type GtInstrument = { ad: number; sr: number; wavePointer: number; gateTimer: number };

/** The settings that GTUltra appends to a song. */
export type GtUltraSettings = { ntsc: boolean; sidModel: "6581" | "8580"; adParam: number; multiplier: number; channels: number };

export type GtContainer = {
  magic: string;
  /** Channels that the song plays on. */
  channels: number;
  /**
   * One entry for each subtune up to the last one with a pattern list that is not empty: whether its first three voices
   * all have one. The relocator exports only such songs (`greloc.c`), so the adapter reports the others as not run
   * (V40). `savesong` never stores a song without any pattern list at the end; a file has at least one.
   */
  subtunes: readonly boolean[];
  /** Instrument 1 first. */
  instruments: readonly GtInstrument[];
  settings?: GtUltraSettings;
};

const ULTRA_SETTINGS_ID = 0x1f;

export function readGoatTracker(bytes: Uint8Array): GtContainer {
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (!["GTS!", "GTS2", "GTS3", "GTS4", "GTS5"].includes(magic)) throw new AdapterError("no-adapter", "not a GoatTracker song file");
  let pos = 100;
  const u8 = (): number => {
    if (pos >= bytes.length) throw new AdapterError("unexplained-bytes", "the song file ends inside a structure");
    return bytes[pos++]!;
  };
  const u32 = (): number => (u8() | (u8() << 8) | (u8() << 16) | (u8() << 24)) >>> 0;
  const skip = (n: number): void => { pos += n; };

  // `determinechannels` of GTUltra: a stereo song has six order lists per subtune, each ending with $FF and a position.
  const songs = u8();
  const stereo = (): boolean => {
    let at = pos;
    for (let i = 0; i < songs * 6; i++) {
      const length = bytes[at]!;
      if (!(at + length + 1 < bytes.length) || length < 1 || bytes[at + length] !== 0xff || bytes[at + length + 1]! > length) return false;
      at += length + 2;
    }
    return songs > 0;
  };
  let channels = magic >= "GTS3" && stereo() ? 6 : 3;
  const filled: boolean[] = [];
  for (let i = 0; i < songs * channels; i++) {
    const length = u8();
    // `countpatternlengths` of `gsong.c`: the list ends at $FF.
    filled.push(length > 0 && (bytes[pos] ?? 0xff) !== 0xff);
    skip(length + 1);
  }
  const complete = Array.from({ length: songs }, (_, s) => filled.slice(s * channels, s * channels + 3).every(Boolean));
  const used = filled.reduce((n, list, i) => (list ? Math.floor(i / channels) + 1 : n), 1);
  const subtunes = complete.slice(0, used);

  const instruments: GtInstrument[] = [];
  if (magic === "GTS!") {
    // 31 instruments with their own wave tables. The loader sets the gate timer: 2, and no hard restart for pulse bit 0.
    for (let i = 0; i < 31; i++) {
      const ad = u8(), sr = u8(), pulse = u8();
      skip(4);
      const waveBytes = u8();
      skip(16 + waveBytes);
      instruments.push({ ad, sr, wavePointer: waveBytes ? 1 : 0, gateTimer: 2 | (pulse & 1 ? 0x80 : 0) });
    }
    return { magic, channels, subtunes, instruments };
  }

  const count = u8();
  for (let i = 0; i < count; i++) {
    const ad = u8(), sr = u8(), wavePointer = u8();
    // GTS2: pulse, filter, vibrato delay, vibrato speed. GTS3 to GTS5: pulse, filter, speed pointers, vibrato delay.
    skip(4);
    const gateTimer = u8();
    skip(1 + 16);
    instruments.push({ ad, sr, wavePointer, gateTimer });
  }
  if (magic === "GTS2") return { magic, channels, subtunes, instruments };
  for (let table = 0; table < 4; table++) skip(2 * u8());
  const patterns = u8();
  for (let i = 0; i < patterns; i++) skip(4 * u8());
  if (pos > bytes.length) throw new AdapterError("unexplained-bytes", "the song file ends inside a structure");

  if (bytes[pos] !== ULTRA_SETTINGS_ID || pos + 18 > bytes.length) return { magic, channels, subtunes, instruments };
  skip(4);
  const ntsc = u8() !== 0;
  const sidModel = u8() ? "8580" as const : "6581" as const;
  const settings = { ntsc, sidModel, adParam: u32() & 0xffff, multiplier: u32(), channels: u32() };
  channels = settings.channels;
  return { magic, channels, subtunes, instruments, settings };
}
