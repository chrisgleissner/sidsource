// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The song data of a tune packed by GoatTracker 2 (greloc.c, GPL-2.0-or-later): where the arrays lie, the song they hold,
// and the way back. `packSections` repeats the data transformations of the packer (greloc.c of GoatTracker 2.77), so that a
// decoded song can be compared byte for byte with the image it came from.

import { GT, parseGoatTracker, writeGoatTracker, type GtInstrument } from "../goattracker.js";
import type { PlayerMatch } from "./playerTemplate.js";
import { PackedError } from "./types.js";

/** GoatTracker's frequency table (gplay.c), note C-0 upwards. */
export const FREQUENCIES = [
  0x0117, 0x0127, 0x0139, 0x014b, 0x015f, 0x0174, 0x018a, 0x01a1, 0x01ba, 0x01d4, 0x01f0, 0x020e,
  0x022d, 0x024e, 0x0271, 0x0296, 0x02be, 0x02e8, 0x0314, 0x0343, 0x0374, 0x03a9, 0x03e1, 0x041c,
  0x045a, 0x049c, 0x04e2, 0x052d, 0x057c, 0x05cf, 0x0628, 0x0685, 0x06e8, 0x0752, 0x07c1, 0x0837,
  0x08b4, 0x0939, 0x09c5, 0x0a5a, 0x0af7, 0x0b9e, 0x0c4f, 0x0d0a, 0x0dd1, 0x0ea3, 0x0f82, 0x106e,
  0x1168, 0x1271, 0x138a, 0x14b3, 0x15ee, 0x173c, 0x189e, 0x1a15, 0x1ba2, 0x1d46, 0x1f04, 0x20dc,
  0x22d0, 0x24e2, 0x2714, 0x2967, 0x2bdd, 0x2e79, 0x313c, 0x3429, 0x3744, 0x3a8d, 0x3e08, 0x41b8,
  0x45a1, 0x49c5, 0x4e28, 0x52cd, 0x57ba, 0x5cf1, 0x6278, 0x6853, 0x6e87, 0x751a, 0x7c10, 0x8371,
  0x8b42, 0x9389, 0x9c4f, 0xa59b, 0xaf74, 0xb9e2, 0xc4f0, 0xd0a6, 0xdd0e, 0xea33, 0xf820, 0xffff,
];

const FX = 0x40, FXONLY = 0x50, PACKEDREST = 0xc0;
/** Wave table values of the packer: 0xf0 to 0xfe run a pattern command. */
const WAVECMD = 0xf0;

/** The data arrays of one image, as slices of it. */
export interface Sections {
  songs: Uint8Array[];
  patterns: Uint8Array[];
  /** Instrument arrays in the order of the packer; the ones the player does not have are absent. */
  columns: Partial<Record<Column, Uint8Array>>;
  instruments: number;
  /** Left and right side of the wave, pulse, filter and speed tables (without the leading zero of the speed table). */
  left: Uint8Array[];
  right: Uint8Array[];
  /** First address after the last pattern. */
  end: number;
  tuning: Tuning;
}

/**
 * The pitches of the frequency table: GoatTracker's own, equal temperament from another pitch of A-4 (the packer's -G
 * option), or another rising table (a custom scale of the editor). A song file holds none of the three.
 */
export type Tuning = { kind: "default" } | { kind: "pitch"; hz: number } | { kind: "custom" };

/** calculatefreqtable() of gt2reloc.c. */
function frequencyOf(hz: number, note: number): number {
  const base = (Math.fround(hz) * (16777216 / 985248) * 2 ** 0.25) / 32;
  return Math.min(0xffff, Math.floor(base * 2 ** (note / 12) + 0.5));
}

function tuningOf(table: readonly number[], first: number): Tuning {
  if (table.every((value, i) => value === FREQUENCIES[first + i])) return { kind: "default" };
  if (table.some((value, i) => i > 0 && value < table[i - 1]!)) throw new PackedError("the frequency table does not rise: the player or its data was changed");
  // The range of pitches that gives every entry.
  const unit = ((16777216 / 985248) * 2 ** 0.25) / 32;
  let low = 0, high = Infinity;
  table.forEach((value, i) => {
    const step = unit * 2 ** ((first + i) / 12);
    low = Math.max(low, (value - 0.5) / step);
    if (value < 0xffff) high = Math.min(high, (value + 0.5) / step);
  });
  const middle = (low + high) / 2;
  for (const digits of [0, 1, 2, 3]) {
    const hz = Number(middle.toFixed(digits));
    if (table.every((value, i) => value === frequencyOf(hz, first + i))) return { kind: "pitch", hz };
  }
  return { kind: "custom" };
}

/** The frequency table of the image as the packer builds it; a custom table cannot be built and is taken from the image. */
export function frequencyTable(tuning: Tuning, first: number, memory: Uint8Array, match: PlayerMatch, sections: Sections): number[] {
  const low = match.end, notes = require(match, "mt_freqtblhi") - low;
  return Array.from({ length: notes }, (_, i) => {
    if (tuning.kind === "default") return FREQUENCIES[first + i]!;
    if (tuning.kind === "pitch") return frequencyOf(tuning.hz, first + i);
    return memory[low + i]! | (memory[low + notes + i]! << 8);
  });
}

const COLUMNS = ["mt_insad", "mt_inssr", "mt_inswaveptr", "mt_inspulseptr", "mt_insfiltptr", "mt_insvibparam", "mt_insvibdelay", "mt_insgatetimer", "mt_insfirstwave"] as const;
type Column = (typeof COLUMNS)[number];

const hex = (value: number, digits = 4): string => `$${value.toString(16).toUpperCase().padStart(digits, "0")}`;

function require(match: PlayerMatch, name: string): number {
  const value = match.symbols.get(name);
  if (value === undefined) throw new PackedError(`the player does not say where ${name} is`);
  return value;
}

/** Splits the data behind the player into its arrays. Every byte between the player and the last pattern belongs to one. */
export function readSections(memory: Uint8Array, end: number, match: PlayerMatch): Sections {
  let at = match.end;
  const take = (size: number, what: string): Uint8Array => {
    if (size < 0 || at + size > end) throw new PackedError(`${what} does not fit in the file (${size} bytes at ${hex(at)})`);
    const out = memory.subarray(at, at + size);
    at += size;
    return out;
  };
  const expect = (name: string, offset = 0): void => {
    const value = match.symbols.get(name);
    if (value !== undefined && value !== at + offset) throw new PackedError(`${name} is at ${hex(value)}, not at ${hex(at + offset)} where the data puts it`);
  };
  const word = (lo: number, hi: number, i: number): number => memory[lo + i]! | (memory[hi + i]! << 8);

  // Frequency table: a slice of GoatTracker's own table, from FIRSTNOTE.
  const freqHi = require(match, "mt_freqtblhi"), notes = freqHi - at, first = match.symbols.get("FIRSTNOTE") ?? 0;
  if (notes < 1 || first + notes > FREQUENCIES.length) throw new PackedError(`the frequency table has ${notes} notes from note ${first}`);
  const low = take(notes, "the frequency table"), high = take(notes, "the frequency table");
  const tuning = tuningOf(Array.from(low, (value, i) => value | (high[i]! << 8)), first);

  const songLo = at;
  expect("mt_songtbllo");
  const songHi = require(match, "mt_songtblhi"), lists = songHi - songLo;
  if (lists < 3 || lists % 3 || lists > GT.MAX_SONGS * 3) throw new PackedError(`the song table has ${lists} entries`);
  take(lists * 2, "the song table");
  expect("mt_patttbllo");
  const pattLo = at, pattHi = require(match, "mt_patttblhi"), count = pattHi - pattLo;
  if (count < 1 || count > GT.MAX_PATT) throw new PackedError(`the pattern table has ${count} entries`);
  take(count * 2, "the pattern table");

  const instruments = require(match, "mt_inssr") - require(match, "mt_insad");
  if (instruments < 1 || instruments > GT.MAX_INSTR - 1) throw new PackedError(`the player has ${instruments} instruments`);
  const columns: Partial<Record<Column, Uint8Array>> = {};
  for (const name of COLUMNS) {
    // Absent columns are the ones the player has no code for.
    if (!match.symbols.has(name)) continue;
    expect(name);
    columns[name] = take(instruments, name);
  }

  const songPointers = Array.from({ length: lists }, (_, i) => word(songLo, songHi, i));
  const pattPointers = Array.from({ length: count }, (_, i) => word(pattLo, pattHi, i));
  const left: Uint8Array[] = [], right: Uint8Array[] = [];
  const table = (leftName: string, rightName: string, size: number): void => {
    left.push(take(size, leftName));
    expect(rightName);
    right.push(take(size, rightName));
  };
  expect("mt_wavetbl");
  table("mt_wavetbl", "mt_notetbl", require(match, "mt_notetbl") - at);
  for (const [leftName, rightName] of [["mt_pulsetimetbl", "mt_pulsespdtbl"], ["mt_filttimetbl", "mt_filtspdtbl"]] as const) {
    if (!match.symbols.has(leftName)) { table(leftName, rightName, 0); continue; }
    expect(leftName);
    table(leftName, rightName, require(match, rightName) - at);
  }
  // The speed table has a zero in front of each side and fills the gap up to the first order list.
  const gap = songPointers[0]! - at;
  if (gap < 0 || gap % 2 || gap > 2 * (GT.MAX_TABLELEN + 1)) throw new PackedError("the speed table does not end at the first order list");
  if (gap) {
    const size = gap / 2 - 1;
    const zero = (): void => { if (take(1, "the speed table")[0] !== 0) throw new PackedError("the speed table does not start with a zero"); };
    zero();
    expect("mt_speedlefttbl");
    left.push(take(size, "mt_speedlefttbl"));
    zero();
    expect("mt_speedrighttbl");
    right.push(take(size, "mt_speedrighttbl"));
  } else {
    left.push(memory.subarray(at, at));
    right.push(memory.subarray(at, at));
  }
  if (left.some((side) => side.length > GT.MAX_TABLELEN)) throw new PackedError("a table has more than 255 rows");

  const songs = songPointers.map((start, i) => {
    if (start !== at) throw new PackedError(`order list ${i} starts at ${hex(start)}, not at ${hex(at)}`);
    const stop = i + 1 < lists ? songPointers[i + 1]! : pattPointers[0]!;
    const list = take(stop - start, `order list ${i}`);
    if (list.length < 2 || list[list.length - 2] !== GT.LOOPSONG) throw new PackedError(`order list ${i} has no end mark`);
    return list;
  });
  const patterns = pattPointers.map((start, i) => {
    if (start !== at) throw new PackedError(`pattern ${i} starts at ${hex(start)}, not at ${hex(at)}`);
    let size = i + 1 < count ? pattPointers[i + 1]! - start : decodePattern(memory.subarray(start, Math.min(end, start + 256))).size;
    if (size > 256) size = -1;
    return take(size, `pattern ${i}`);
  });
  return { songs, patterns, columns, instruments, left, right, end: at, tuning };
}

/** Rows of a packed pattern (note, instrument, command, data as the player sees them) and its length in bytes. */
function decodePattern(bytes: Uint8Array): { rows: number[][]; size: number } {
  const rows: number[][] = [];
  let at = 0, command = 0, data = 0;
  const next = (): number => {
    if (at >= bytes.length) throw new PackedError("a pattern runs past its end");
    return bytes[at++]!;
  };
  for (;;) {
    // A pattern of exactly 256 bytes has no end mark.
    if (at === 256 || (at === bytes.length && at > 0)) return { rows, size: at };
    let byte = next();
    if (byte === 0) return { rows, size: at };
    let instrument = 0;
    if (byte < FX) { instrument = byte; byte = next(); }
    let note: number;
    if (byte >= FX && byte < GT.FIRSTNOTE) {
      command = byte & 0x0f;
      data = command ? next() : 0;
      note = byte >= FXONLY ? GT.REST : next();
    } else if (byte >= PACKEDREST) {
      if (instrument) throw new PackedError("a pattern has an instrument on a packed rest");
      for (let i = 0; i < 0x100 - byte; i++) rows.push([GT.REST, 0, command, data]);
      continue;
    } else note = byte;
    if (note < GT.FIRSTNOTE || note > GT.KEYON) throw new PackedError(`a pattern has the note byte ${hex(note, 2)}`);
    rows.push([note, instrument, command, data]);
    if (rows.length > GT.MAX_PATTROWS) throw new PackedError(`a pattern has more than ${GT.MAX_PATTROWS} rows`);
  }
}

export interface DecodedData {
  /** The song as a GTS5 file. */
  sng: Uint8Array;
  songs: number;
  patterns: number;
  instruments: number;
  /** The tempo in player calls per row that songs start with. */
  defaultTempo: number;
  tableRows: number[];
}

/** Portamento, tone portamento, vibrato and funk tempo take their parameter from the speed table. */
const usesSpeed = (command: number): boolean => (command >= GT.CMD_PORTAUP && command <= GT.CMD_VIBRATO) || command === GT.CMD_FUNKTEMPO;

export interface SongTexts { name: string; author: string; copyright: string; textBytes?: [Uint8Array, Uint8Array, Uint8Array] }

/** The player options that the data arrays depend on. */
export interface PackOptions { noEffects: boolean; simplePulse: boolean; noWaveDelay: boolean }

export function packOptions(match: PlayerMatch, sections: Sections): PackOptions {
  // The packer writes the patterns before it looks at the wave table, so the player's NOEFFECTS does not say how they were
  // written: with no command in any pattern, the first row of a pattern has no command byte.
  const first = sections.patterns[0]!, byte = first[0]! < FX ? first[1]! : first[0]!;
  return {
    noEffects: byte < FX || byte >= GT.FIRSTNOTE,
    simplePulse: match.symbols.get("SIMPLEPULSE") === 1,
    noWaveDelay: match.symbols.get("NOWAVEDELAY") === 1,
  };
}

/**
 * Reverses the packer. `multiplier` is the speed multiplier of the tune, which decides the tempo that needs no setting;
 * `packedMultiplier` is the one the packer was given, which the player code shows.
 */
export function decodeSections(sections: Sections, match: PlayerMatch, multiplier: number, texts: SongTexts, packedMultiplier: number): DecodedData {
  const { columns, instruments: count, left, right } = sections;
  const options = packOptions(match, sections);
  const symbol = (name: string): number => require(match, name);

  const songs: Uint8Array[][] = [];
  for (let s = 0; s < sections.songs.length; s += 3) {
    songs.push(sections.songs.slice(s, s + 3).map((packed) => {
      const entries = Array.from(packed.subarray(0, packed.length - 2));
      // The packer puts REPEAT behind the pattern it repeats; the song has it in front.
      for (let i = 0; i + 1 < entries.length; i++) {
        const [pattern, repeat] = [entries[i]!, entries[i + 1]!];
        if (pattern < GT.REPEAT && repeat >= GT.REPEAT && repeat < GT.TRANSDOWN) { entries[i] = repeat; entries[i + 1] = pattern; i++; }
      }
      for (const entry of entries) {
        if (entry < GT.REPEAT && entry >= sections.patterns.length) throw new PackedError(`an order list names pattern ${entry}, which does not exist`);
      }
      const restart = packed[packed.length - 1]!;
      if (restart >= entries.length) throw new PackedError("an order list restarts behind its end");
      return Uint8Array.from([...entries, GT.LOOPSONG, restart]);
    }));
  }

  const patterns = sections.patterns.map((packed) => {
    const { rows } = decodePattern(packed);
    for (const row of rows) {
      // Tempo values from 3 are stored one lower. 2 was 3 (or 2, which plays the same).
      if (row[2] === GT.CMD_SETTEMPO && (row[3]! & 0x7f) >= 2) row[3]!++;
    }
    return Uint8Array.from([...rows.flat(), GT.ENDPATT, 0, 0, 0]);
  });

  // Instruments are ordered: with hard restart, without it, legato. The player compares against the first of each group.
  const fixedNohr = match.symbols.get("NUMHRINSTR") === 0 ? 1 : count + 1;
  const firstNohr = match.symbols.get("FIRSTNOHRINSTR") ?? fixedNohr;
  // For multispeed the packer counts one instrument without hard restart more than there is, which moves the first legato
  // instrument one number up.
  const firstLegato = (match.symbols.get("FIRSTLEGATOINSTR") ?? count + 1) - (packedMultiplier > 1 ? 1 : 0);
  const instruments: GtInstrument[] = Array.from({ length: GT.MAX_INSTR }, () => ({ ad: 0, sr: 0, ptr: [0, 0, 0, 0] as [number, number, number, number], vibdelay: 0, gatetimer: 0, firstwave: 0, name: "" }));
  const at = (column: Column, i: number): number => columns[column]?.[i] ?? 0;
  for (const column of ["mt_insad", "mt_inssr", "mt_inswaveptr"] as const) if (!columns[column]) throw new PackedError(`the player has no ${column}`);
  if (Boolean(columns.mt_insvibparam) !== Boolean(columns.mt_insvibdelay)) throw new PackedError("the player has half of the instrument vibrato");
  if (Boolean(columns.mt_insgatetimer) !== Boolean(columns.mt_insfirstwave)) throw new PackedError("the player has half of the gate timer parameters");
  for (let i = 0; i < count; i++) {
    const number = i + 1, instrument = instruments[number]!;
    instrument.ad = at("mt_insad", i);
    instrument.sr = at("mt_inssr", i);
    instrument.ptr = [at("mt_inswaveptr", i), at("mt_inspulseptr", i), at("mt_insfiltptr", i), at("mt_insvibparam", i)];
    // The delay is stored one lower; a delay of zero with no parameter means no instrument vibrato.
    instrument.vibdelay = at("mt_insvibparam", i) || at("mt_insvibdelay", i) ? at("mt_insvibdelay", i) + 1 : 0;
    const timer = columns.mt_insgatetimer ? at("mt_insgatetimer", i) : symbol("GATETIMERPARAM");
    instrument.gatetimer = timer | (number >= firstLegato ? 0x40 : number >= firstNohr ? 0x80 : 0);
    instrument.firstwave = columns.mt_insfirstwave ? at("mt_insfirstwave", i) : symbol("FIRSTWAVEPARAM");
  }

  const ltable = Array.from({ length: 4 }, () => new Uint8Array(GT.MAX_TABLELEN));
  const rtable = Array.from({ length: 4 }, () => new Uint8Array(GT.MAX_TABLELEN));
  left.forEach((side, table) => side.forEach((value, row) => {
    let l = value, r = right[table]![row]!;
    if (table === GT.WTBL && l !== GT.LOOPSONG) {
      if (l < WAVECMD) {
        // Silent waveforms 0xE0-0xEF are stored as 0x00-0x0F, and with wave delays all waveforms 16 higher.
        if (options.noWaveDelay) { if (l > 0 && l < 0x10) l += 0xe0; }
        else if (l >= 0x10) { l -= 0x10; if (l < 0x10) l += 0xe0; }
        r ^= 0x80;
      }
    } else if (table === GT.PTBL) {
      if (options.simplePulse && l !== GT.LOOPSONG) {
        if (l >= 0x80) { l = 0x80 | (r & 0x0f); r &= 0xf0; }
        else {
          let speed = ((r << 4) | (r >> 4)) & 0xff;
          if (speed & 0x80) speed = (speed + 1) & 0xff;
          r = (speed << 4) & 0xff;
        }
      }
    } else if (table === GT.FTBL && l !== GT.LOOPSONG && l > 0x80) l = 0x80 | ((l & 0x38) << 1);
    ltable[table]![row] = l;
    rtable[table]![row] = r;
  }));

  // The packer keeps the speed table row of an instrument without vibrato delay, but writes no pointer to it. Such a row is
  // given back to an instrument of that kind, so that packing keeps it.
  const referenced = new Set<number>(columns.mt_insvibparam);
  for (const rows of patterns) {
    for (let at = 0; at < rows.length; at += 4) if (usesSpeed(rows[at + 2]!)) referenced.add(rows[at + 3]!);
  }
  ltable[GT.WTBL]!.forEach((l, row) => { if (l >= WAVECMD && l !== GT.LOOPSONG && usesSpeed(l & 0x0f)) referenced.add(rtable[GT.WTBL]![row]!); });
  let owner = 1;
  for (let entry = 1; entry <= left[GT.STBL]!.length; entry++) {
    if (referenced.has(entry)) continue;
    while (owner <= count && instruments[owner]!.vibdelay) owner++;
    if (owner <= count) instruments[owner++]!.ptr[GT.STBL] = entry;
  }

  // The tempo that a song starts with, when it is not the one of the multiplier, is kept in instrument 63.
  const defaultTempo = symbol("DEFAULTTEMPO");
  if (defaultTempo !== Math.max(1, multiplier * 6 - 1)) {
    if (count >= GT.MAX_INSTR - 1 || defaultTempo < 1 || defaultTempo > 254) throw new PackedError(`the tempo ${defaultTempo} that the songs start with cannot be written`);
    instruments[GT.MAX_INSTR - 1]!.ad = defaultTempo + 1;
  }

  const sng = writeGoatTracker({ ...texts, songs, instruments, ltable, rtable, patterns, instrumentCount: defaultTempo !== Math.max(1, multiplier * 6 - 1) ? GT.MAX_INSTR - 1 : count, tableLengths: left.map((side) => side.length) });
  return { sng, songs: songs.length, patterns: patterns.length, instruments: count, defaultTempo, tableRows: left.map((side) => side.length) };
}

/** The data arrays that the packer writes for a song of which everything is used. */
export function packSections(sng: Uint8Array, instruments: number, tableRows: readonly number[], options: PackOptions): Pick<Sections, "songs" | "patterns" | "columns" | "left" | "right"> {
  const song = parseGoatTracker(sng);
  const songs = song.songs.flat().map((list) => {
    const out: number[] = [];
    for (let i = 0; i < list.length - 2; i++) {
      const entry = list[i]!;
      if (entry < GT.REPEAT || entry >= GT.TRANSDOWN) out.push(entry);
      else if (entry > GT.REPEAT) {
        if (list[i + 1]! < GT.REPEAT) { out.push(list[i + 1]!, entry); i++; }
        else out.push(entry);
      }
    }
    out.push(list[list.length - 2]!, list[list.length - 1]!);
    return Uint8Array.from(out);
  });
  const patterns = song.patterns.map((rows) => packPattern(rows, options.noEffects));

  const used = song.instruments.slice(1, instruments + 1);
  const column = (value: (i: GtInstrument) => number): Uint8Array => Uint8Array.from(used, value);
  const columns: Record<Column, Uint8Array> = {
    mt_insad: column((i) => i.ad), mt_inssr: column((i) => i.sr), mt_inswaveptr: column((i) => i.ptr[GT.WTBL]),
    mt_inspulseptr: column((i) => i.ptr[GT.PTBL]), mt_insfiltptr: column((i) => i.ptr[GT.FTBL]),
    mt_insvibparam: column((i) => (i.vibdelay ? i.ptr[GT.STBL] : 0)), mt_insvibdelay: column((i) => (i.vibdelay ? i.vibdelay - 1 : 0)),
    mt_insgatetimer: column((i) => i.gatetimer & 0x3f), mt_insfirstwave: column((i) => i.firstwave),
  };

  const left = tableRows.map((size, table) => song.ltable[table]!.slice(0, size));
  const right = tableRows.map((size, table) => song.rtable[table]!.slice(0, size));
  for (let row = 0; row < tableRows[GT.WTBL]!; row++) {
    const l = left[0]![row]!;
    if (l >= 0xe0 && l <= 0xef) left[0]![row] = l & 0x0f;
    if (l > 0x0f && l <= 0xef && !options.noWaveDelay) left[0]![row] = left[0]![row]! + 0x10;
    if (l < WAVECMD) right[0]![row] = right[0]![row]! ^ 0x80;
  }
  if (options.simplePulse) {
    for (let row = 0; row < tableRows[GT.PTBL]!; row++) {
      const l = left[1]![row]!, r = right[1]![row]!;
      if (l === GT.LOOPSONG) continue;
      if (l > 0x80) left[1]![row] = 0x80;
      if (l >= 0x80) right[1]![row] = (l & 0x0f) | (r & 0xf0);
      else {
        let speed = r >> 4;
        if (r & 0x80) speed = ((speed | 0xf0) - 1) & 0xff;
        right[1]![row] = ((speed << 4) | (speed >> 4)) & 0xff;
      }
    }
  }
  for (let row = 0; row < tableRows[GT.FTBL]!; row++) {
    const l = left[2]![row]!;
    if (l !== GT.LOOPSONG && l > 0x80) left[2]![row] = ((l & 0x70) >> 1) | 0x80;
  }
  return { songs, patterns, columns, left, right };
}

/** packpattern() of greloc.c for a song whose instruments and table rows are numbered as the player has them. */
function packPattern(rows: Uint8Array, noEffects: boolean): Uint8Array {
  const flat: number[] = [];
  let command = noEffects ? 0 : -1, data = noEffects ? 0 : -1, previous = 0;
  for (let c = 0; c * 4 < rows.length && rows[c * 4] !== GT.ENDPATT; c++) {
    const note = rows[c * 4]!, cmd = rows[c * 4 + 2]!;
    let instrument = rows[c * 4 + 1]!, value = rows[c * 4 + 3]!;
    if (c && instrument === previous) instrument = 0;
    else if (instrument) previous = instrument;
    if (cmd === GT.CMD_SETTEMPO && (value & 0x7f) >= 3) value--;
    if (instrument) flat.push(instrument);
    const changed = cmd !== command || value !== data;
    if (changed) { command = cmd; data = value; }
    if (note === GT.REST) {
      if (changed) flat.push(FXONLY + cmd, ...(cmd ? [value] : []));
      else flat.push(GT.REST);
    } else {
      if (changed) flat.push(FX + cmd, ...(cmd ? [value] : []));
      flat.push(note);
    }
  }
  const out: number[] = [];
  for (let c = 0; c < flat.length;) {
    let packable = c > 0;
    if (flat[c]! < FX) { out.push(flat[c++]!); packable = false; }
    if (flat[c]! >= FXONLY && flat[c]! < GT.FIRSTNOTE) {
      const number = flat[c]! - FXONLY;
      out.push(flat[c++]!);
      if (number) out.push(flat[c++]!);
      continue;
    }
    if (flat[c]! < FXONLY) {
      const number = flat[c]! - FX;
      out.push(flat[c++]!);
      if (number) out.push(flat[c++]!);
      packable = false;
    }
    if (flat[c] !== GT.REST) packable = false;
    if (!packable) { out.push(flat[c++]!); continue; }
    let run = 0;
    while (run < 64 && flat[c + run] === GT.REST) run++;
    if (run > 1) { out.push(0x100 - run); c += run; }
    else out.push(flat[c++]!);
  }
  if (out.length < 256) out.push(0);
  return Uint8Array.from(out);
}
