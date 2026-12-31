// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The music data of a tune saved by SID-Maker, SID-Wizard's exporter. The layout follows `preparetunedata` in
// `exporter.asm` and `packdepack.inc` of SID-Wizard, which declares itself WTF-licensed; no code is copied.
//
// Behind the player, in this order:
//   sequences          [bytes][size]                     as in the module
//   patterns           [row bytes][$FF][row count]       the module's size byte is replaced by $FF
//   instruments        [data][$FF]                       without size and name; a first waveform of 0 is stored as $09
//   chord table
//   tempo table        shifted up by 2 + 6 * SIDs bytes, the bytes below keep their old values
//   subtune table      one record per subtune: 3 * SIDs sequence pointers and 2 tempos, 8 * SIDs bytes apart
//   tempo and chord program positions, instrument and pattern pointers (low bytes, then high bytes); neighbouring
//   tables share a byte where the first entry of one is never read

import { decodePatternRows, swmText, type SwmModule, type SwmPattern } from "../swm.js";
import { PackedError } from "./types.js";

export interface SwPointers {
  subtuneadd: number; tempoptadd: number; tempotbadd: number; chordptadd: number; chordtbadd: number;
  insptloadd: number; inspthiadd: number; ptnptloadd: number; ptnpthiadd: number;
}

export interface SwParts {
  /** Sequences in file order, without the size byte. */
  sequences: Uint8Array[];
  /** Row bytes as stored, and the row count. */
  patterns: Array<{ data: Uint8Array; rows: number }>;
  instruments: Uint8Array[];
  chordTable: Uint8Array;
  tempoTable: Uint8Array;
  /** Two tempo bytes per subtune. */
  tempos: Uint8Array;
}

export interface SwPacked {
  /** Address of the first byte, the end of the player. */
  base: number;
  data: Uint8Array;
  /** 1 where the byte holds whatever the exporter's memory held, which no player reads. */
  unused: Uint8Array;
  pointers: SwPointers;
  /** Start address of every sequence. */
  sequenceAt: number[];
}

/** Position of the two tempos in a subtune record. */
export const tempoOffset = (sids: number): number => 8 * sids - 2;

export function packSidWizard(parts: SwParts, base: number, sids: number): SwPacked {
  const out: number[] = [], unused: number[] = [];
  const at = (): number => base + out.length;
  const put = (bytes: ArrayLike<number>, dontCare = 0): void => {
    for (let i = 0; i < bytes.length; i++) { out.push(bytes[i]!); unused.push(dontCare); }
  };
  const sequenceAt: number[] = [], patternAt: number[] = [], instrumentAt: number[] = [];
  for (const sequence of parts.sequences) { sequenceAt.push(at()); put(sequence); put([sequence.length]); }
  for (const pattern of parts.patterns) { patternAt.push(at()); put(pattern.data); put([0xff, pattern.rows]); }
  for (const instrument of parts.instruments) {
    instrumentAt.push(at());
    const data = Uint8Array.from(instrument);
    if (data[15] === 0) data[15] = 9;
    put(data); put([0xff]);
  }
  const chordtbadd = at();
  put(parts.chordTable);

  const channels = 3 * sids, shift = 2 + 2 * channels, length = parts.tempoTable.length;
  const tempotbadd = at();
  const original = [...parts.tempoTable, ...parts.tempos];
  const moved = [...original, ...new Array<number>(shift).fill(0)].slice(0, length + shift);
  while (moved.length < length + shift) moved.push(0);
  for (let y = length - 1; y >= 0; y--) moved[y + shift] = moved[y]!;
  for (let i = 0; i < moved.length; i++) put([moved[i]!], i >= original.length && i < shift && i >= length ? 1 : 0);

  const subtuneadd = at(), subtunes = parts.tempos.length / 2, record = 8 * sids;
  for (let s = 0; s < subtunes; s++) {
    for (let c = 0; c < channels; c++) {
      const address = sequenceAt[s * channels + c] ?? 0;
      put([address & 0xff, address >> 8]);
    }
    for (let i = 2 * channels; i < tempoOffset(sids); i++) put([0], 1);
    put([parts.tempos[2 * s]!, parts.tempos[2 * s + 1]!]);
    for (let i = tempoOffset(sids) + 2; i < record; i++) put([0], 1);
  }

  const tempoEnds: number[] = [], chordEnds: number[] = [];
  parts.tempoTable.forEach((byte, y) => { if (byte & 0x80) tempoEnds.push(y + 1 + shift); });
  parts.chordTable.forEach((byte, y) => { if (byte === 0x7e || byte === 0x7f) chordEnds.push(y + 1); });
  const tempoptadd = at();
  // Position 0 is never written; the last tempo program's end shares its byte with chord position 0.
  put([0], 1);
  const programs = [shift, ...tempoEnds];
  put(programs.slice(0, -1));
  const chordptadd = at();
  put([programs[programs.length - 1]!, 0, ...chordEnds]);

  const insptloadd = at(), instruments = parts.instruments.length, patterns = parts.patterns.length;
  const inspthiadd = insptloadd + instruments + 1, ptnptloadd = inspthiadd + instruments, ptnpthiadd = ptnptloadd + patterns;
  // Entry 0 of the instrument pointers is the first instrument; a tune without instruments points into the player.
  const pointers = [instrumentAt[0] ?? 0, ...instrumentAt];
  put(pointers.map((p) => p & 0xff), instruments === 0 ? 1 : 0);
  put(pointers.slice(0, -1).map((p) => p >> 8), instruments === 0 ? 1 : 0);
  // The last instrument's high byte is also pattern position 0, the last pattern's low byte high position 0.
  const patternLow = [pointers[pointers.length - 1]! >> 8, ...patternAt.map((p) => p & 0xff)];
  put(patternLow, instruments === 0 ? 1 : 0);
  if (patterns > 0) put(patternAt.map((p) => p >> 8));

  return {
    base, data: Uint8Array.from(out), unused: Uint8Array.from(unused), sequenceAt,
    pointers: { subtuneadd, tempoptadd, tempotbadd, chordptadd, chordtbadd, insptloadd, inspthiadd, ptnptloadd, ptnpthiadd },
  };
}

const hex = (value: number): string => `$${value.toString(16).toUpperCase().padStart(4, "0")}`;

export interface SwCounts { sequences: number; patterns: number; instruments: number; chordLength: number; tempoLength: number }

/**
 * Takes the parts apart again. `memory` holds the image, `base` is the end of the player, `pointers` are the values that
 * the player's instructions name (not every player names every table).
 */
export function readSidWizardData(memory: Uint8Array, end: number, base: number, sids: number, counts: SwCounts, pointers: Partial<SwPointers>): SwParts {
  const word = (low: number, high: number): number => memory[low]! | (memory[high]! << 8);
  const need = (value: number | undefined, what: string): number => {
    if (value === undefined) throw new PackedError(`the player names no ${what}`);
    return value;
  };
  const { patterns, instruments, chordLength, tempoLength } = counts;
  const channels = 3 * sids, shift = 2 + 2 * channels;
  if (counts.sequences < 1 || counts.sequences % channels !== 0 && counts.sequences > 48) throw new PackedError(`${counts.sequences} sequences are not possible`);
  const subtunes = Math.ceil(counts.sequences / channels);
  const tempotbadd = need(pointers.tempotbadd, "tempo table");
  const chordtbadd = pointers.chordtbadd ?? tempotbadd - chordLength;
  const subtuneadd = tempotbadd + shift + tempoLength;
  if (pointers.subtuneadd !== undefined && pointers.subtuneadd !== subtuneadd) throw new PackedError(`the subtune table is at ${hex(pointers.subtuneadd)}, the tune header puts it at ${hex(subtuneadd)}`);
  const slice = (from: number, to: number, what: string): Uint8Array => {
    if (from < base || to < from || to > end) throw new PackedError(`${what} from ${hex(from & 0xffff)} to ${hex(to & 0xffff)} is not inside the music data`);
    return memory.slice(from, to);
  };
  const insptlo = need(pointers.insptloadd, "instrument pointers"), inspthi = need(pointers.inspthiadd, "instrument pointers");
  const ptnlo = need(pointers.ptnptloadd, "pattern pointers"), ptnhi = need(pointers.ptnpthiadd, "pattern pointers");
  const instrumentAt = Array.from({ length: instruments }, (_, i) => word(insptlo + 1 + i, inspthi + 1 + i));
  const patternAt = Array.from({ length: patterns }, (_, i) => word(ptnlo + 1 + i, ptnhi + 1 + i));
  const sequenceAt = Array.from({ length: counts.sequences }, (_, i) => {
    const record = subtuneadd + Math.floor(i / channels) * 8 * sids + 2 * (i % channels);
    return word(record, record + 1);
  });

  const firstInstrument = instrumentAt[0] ?? chordtbadd;
  const firstPattern = patternAt[0] ?? firstInstrument;
  const sequences = sequenceAt.map((from, i) => {
    const next = sequenceAt[i + 1] ?? firstPattern;
    const data = slice(from, next - 1, `sequence ${i + 1}`);
    if (data.length < 1 || memory[next - 1] !== data.length) throw new PackedError(`sequence ${i + 1} does not end with its size`);
    return data;
  });
  const patternParts = patternAt.map((from, i) => {
    const next = patternAt[i + 1] ?? firstInstrument;
    const data = slice(from, next - 2, `pattern ${i + 1}`);
    if (memory[next - 2] !== 0xff) throw new PackedError(`pattern ${i + 1} does not end with its end mark`);
    return { data, rows: memory[next - 1]! };
  });
  const instrumentParts = instrumentAt.map((from, i) => {
    const next = instrumentAt[i + 1] ?? chordtbadd;
    const data = slice(from, next - 1, `instrument ${i + 1}`);
    if (data.length < 17 || data.length > 255 || memory[next - 1] !== 0xff) throw new PackedError(`instrument ${i + 1} does not end with its end mark`);
    return data;
  });
  const tempos = new Uint8Array(2 * subtunes);
  for (let s = 0; s < subtunes; s++) {
    const record = subtuneadd + s * 8 * sids + tempoOffset(sids);
    tempos.set(slice(record, record + 2, `the tempos of subtune ${s + 1}`), 2 * s);
  }
  return {
    sequences, patterns: patternParts, instruments: instrumentParts, tempos,
    chordTable: slice(chordtbadd, chordtbadd + chordLength, "the chord table"),
    tempoTable: slice(tempotbadd + shift, subtuneadd, "the tempo table"),
  };
}

/** The module that the parts are, with the 64 header bytes that the tune keeps. Instrument names are not in a tune. */
export function sidWizardModule(header: Uint8Array, parts: SwParts, sids: number): SwmModule {
  const patterns: SwmPattern[] = parts.patterns.map(({ data, rows }, i) => {
    try { return { length: rows, rows: decodePatternRows(data, rows, `pattern ${i + 1}`), packed: data }; } catch (error) {
      throw new PackedError((error as Error).message);
    }
  });
  for (const [i, sequence] of parts.sequences.entries()) {
    const size = sequence.length;
    if (sequence[size - 1] !== 0xfe && !(size >= 2 && sequence[size - 2] === 0xff)) throw new PackedError(`sequence ${i + 1} has no end mark`);
  }
  return {
    kind: sids === 1 ? "swm" : "sws", loadAddress: 0x2000, speed: header[4]!, defaultPatternLength: header[11]!, driver: header[19]!,
    tuning: header[20]!, author: swmText(header.subarray(24)), sequences: parts.sequences, patterns,
    instruments: parts.instruments.map((data) => ({ name: "", data })), chordTable: parts.chordTable, tempoTable: parts.tempoTable,
    subtuneTempos: Array.from({ length: parts.tempos.length / 2 }, (_, i) => [parts.tempos[2 * i]!, parts.tempos[2 * i + 1]!] as [number, number]),
    header: Uint8Array.from(header),
  };
}
