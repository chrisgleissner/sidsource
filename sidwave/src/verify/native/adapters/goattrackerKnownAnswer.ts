// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * The known-answer test of `gt2reloc` (V52). The relocator is compiled locally, so its own hash differs from compiler to
 * compiler and cannot be pinned. What it writes does not: before the adapter uses a binary, the binary relocates two
 * small songs that are built here, and both PSID files must have the pinned SHA-256. The songs are original.
 */

/** Pattern rows as [note, instrument, command, data]. $BD is a rest, $BE a key off; C-4 is $90. */
type Row = readonly [number, number, number, number];
const REST: Row = [0xbd, 0, 0, 0];
const rows = (length: number, events: Readonly<Record<number, Row>>): Row[] => Array.from({ length }, (_, i) => events[i] ?? REST);

type Instrument = readonly [ad: number, sr: number, wave: number, pulse: number, filter: number, speed: number, delay: number, gateTimer: number, firstWave: number];
/** Table entries as [left, right]. */
type Table = readonly (readonly [number, number])[];

type Song = {
  /** For each subtune, the pattern of each channel. */
  songs: readonly (readonly number[])[];
  instruments: readonly Instrument[];
  /** Wave, pulse, filter and speed table. */
  tables: readonly [Table, Table, Table, Table];
  patterns: readonly Row[][];
};

/** A GTS5 song file (`loadsong` in `src/gsong.c`). */
function gts5({ songs, instruments, tables, patterns }: Song): Buffer {
  const out = [...Buffer.from("GTS5", "latin1"), ...new Array<number>(96).fill(0), songs.length];
  for (const pattern of songs.flat()) out.push(2, pattern, 0xff, 0x00);
  out.push(instruments.length);
  for (const instrument of instruments) out.push(...instrument, ...new Array<number>(16).fill(0));
  for (const table of tables) out.push(table.length, ...table.map((e) => e[0]), ...table.map((e) => e[1]));
  out.push(patterns.length);
  for (const pattern of patterns) out.push(pattern.length + 1, ...pattern.flat(), 0xff, 0, 0, 0);
  return Buffer.from(out);
}

const LEAD = rows(16, { 0: [0x90, 1, 0, 0], 4: [0x94, 1, 1, 0x20], 6: [0xbe, 0, 0, 0], 8: [0x97, 1, 4, 1], 12: [0x9c, 2, 0x0f, 0x05] });
const LOW = rows(16, { 0: [0x78, 2, 0, 0], 8: [0x7d, 2, 3, 1], 11: [0xbe, 0, 0, 0] });
const HIGH = rows(12, { 0: [0x9c, 1, 0, 0], 3: [0x9f, 1, 2, 1], 9: [0xbe, 0, 0, 0] });
const SILENT = rows(16, {});

const PLAIN: Song = {
  songs: [[0, 1, 2]],
  instruments: [[0x09, 0xa4, 1, 0, 0, 0, 0, 2, 0x09], [0x08, 0x96, 3, 1, 1, 0, 0, 2, 0x09]],
  tables: [
    [[0x11, 0x00], [0xff, 0x00], [0x41, 0x00], [0xff, 0x00]],
    [[0x88, 0x00], [0x20, 0x20], [0xff, 0x02]],
    [[0x90, 0xf1], [0x00, 0x40], [0x10, 0x02], [0xff, 0x00]],
    [[0x00, 0x20]],
  ],
  patterns: [LEAD, LOW, SILENT],
};

/** Two subtunes, other patterns and another vibrato. */
const SUBTUNES: Song = { ...PLAIN, songs: [[2, 0, 1], [1, 2, 0]], tables: [PLAIN.tables[0], PLAIN.tables[1], PLAIN.tables[2], [[0x03, 0x40]]], patterns: [HIGH, LOW, LEAD] };

/** Six channels. */
const STEREO: Song = { ...PLAIN, songs: [[0, 1, 2, 2, 0, 1]], patterns: [HIGH, LEAD, LOW] };

/** The two songs of each editor and the SHA-256 of the PSID that its pinned version builds from them. */
export const KNOWN_ANSWERS = {
  GoatTracker: [
    { song: gts5(PLAIN), channels: 3, psid: "82a9b9c641ab636e202399bebb088260063258b11314de25ac1cdc136a341f12" },
    { song: gts5(SUBTUNES), channels: 3, psid: "c4867cd20e4d2a45f15b4794366049d626bcc3c1ee7152a6e784622c54001289" },
  ],
  GTUltra: [
    { song: gts5(PLAIN), channels: 3, psid: "82a9b9c641ab636e202399bebb088260063258b11314de25ac1cdc136a341f12" },
    { song: gts5(STEREO), channels: 6, psid: "31d686f6f9102c814bd21fa15abd15fdef941da0d2d3cd7750ca73e838c5c50e" },
  ],
} as const;
