// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// SID-Wizard modules and the tracker project model. The byte meanings follow SWM-spec.src and include/player.asm of
// SID-Wizard 1.97 (normal player: fine filter sweep, keyboard tracking); no source is copied. A count or rate of a part of
// the player that runs once a frame counts its runs; `advance` names these parts.
//
// The model holds what the player does. Bytes that mean the same as the ones written from the model, and bytes the player
// does not read, are kept as "spellings" in `extras`; the writer uses one only while it still decodes to the element.

import { isDeepStrictEqual } from "../deepEqual.js";
import { InterchangeInputError } from "../errors.js";
import { LossCode } from "../loss.js";
import { defaultSwmHeader, parseSwm, patternUnpackedBytes, swmText, writeSwm, SWM_HEADER_BYTES, SWM_MAX_INSTRUMENTS, type SwmModule, type SwmRow } from "../swm.js";
import { TARGET_CAPABILITIES } from "./capabilities.js";
import { compared, defined, exact, type Classified } from "./classification.js";
import { splitPatterns } from "./patterns.js";
import {
  projectProblems, type Channel, type Command, type Extra, type Instrument, type Note, type OrderEntry, type Pattern, type Row,
  type Table, type TableEntry, type TableRef, type TrackerProject, type TrackerText, type TypedEntry, type VibratoShape,
} from "./model.js";

const CAPABILITIES = TARGET_CAPABILITIES.sidwizard!;
/** Table ids: the song's chords and tempo programs, then wave, pulse and filter of each instrument (from 1). */
const CHORDS = 0, TEMPOS = 1;
const tableId = (instrument: number, kind: number): number => 3 * instrument - 1 + kind;
const INSTRUMENT_TABLES = ["wave", "pulse", "filter"] as const;
/** Bytes before the wave table of an instrument, and the bytes one instrument may take. */
const FIXED = 16, MAX_INSTRUMENT = 128;
/** The player selects instruments 1 to 36; the column value 63 is legato. */
const MAX_SELECTED = 36, LEGATO = 0x3f;
const SPELLING = "sid-wizard-spelling", HEADER = "sid-wizard-header", SEQUENCES = "sid-wizard-sequence-count";

const signed = (v: number): number => (v < 0x80 ? v : v - 256);
const clamped = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, Math.round(value) || 0));
const nibble = (value: number | undefined): boolean => value !== undefined && Number.isInteger(value) && value >= 0 && value <= 15;
const isByte = (value: number): boolean => Number.isInteger(value) && value >= 0 && value <= 255;

/** The start of each chord or tempo program: entry positions, program number 1 first. */
function programStarts(entries: readonly TableEntry[]): number[] {
  const starts: number[] = [];
  entries.forEach((entry, i) => {
    const before = entries[i - 1]?.kind;
    if (before === undefined || before === "end" || before === "jump") starts.push(i);
  });
  return starts;
}
/** The chords by number. Chord 1 starts the table, also an empty one: instruments name it in songs without chords. */
const chordStarts = (entries: readonly TableEntry[]): number[] => (entries.length ? programStarts(entries) : [0]);
/** The values of the tempo program that starts at `position`. */
function programCalls(entries: readonly TableEntry[], position: number): number[] {
  const calls: number[] = [];
  for (let i = position; entries[i]?.kind === "tempo"; i++) calls.push((entries[i] as { calls: number }).calls);
  return calls;
}

function chordEntries(bytes: Uint8Array): TableEntry[] {
  let start = 0;
  return [...bytes].map((v, i): TableEntry => {
    if (v !== 0x7e && v !== 0x7f) return { kind: "chord", semitones: signed(v) };
    const entry: TableEntry = v === 0x7e ? { kind: "end" } : { kind: "jump", jump: start };
    start = i + 1;
    return entry;
  });
}
const chordBytes = (entries: readonly TableEntry[]): number[] => entries.map((e) => (e.kind === "end" ? 0x7e : e.kind === "jump" ? 0x7f : e.kind === "chord" ? e.semitones & 0xff : 0));

/** A byte with bit 7 is the last value of its program, which then starts again. */
function tempoEntries(bytes: Uint8Array): TableEntry[] {
  const entries: TableEntry[] = [];
  let start = 0;
  for (const v of bytes) {
    entries.push({ kind: "tempo", calls: v & 0x7f });
    if (v & 0x80) { entries.push({ kind: "jump", jump: start }); start = entries.length; }
  }
  return entries;
}
function tempoBytes(entries: readonly TableEntry[]): number[] {
  const out: number[] = [];
  for (const e of entries) {
    if (e.kind === "tempo") out.push(e.calls & 0x7f);
    else if ((e.kind === "jump" || e.kind === "end") && out.length) out[out.length - 1]! |= 0x80;
  }
  return out;
}

interface Programs { chords: TableEntry[]; tempos: TableEntry[] }

const chordRef = (n: number, p: Programs): TableRef | undefined => {
  const position = chordStarts(p.chords)[n - 1];
  return position === undefined ? undefined : { table: CHORDS, position };
};

// ---------------------------------------------------------------------------------------------------------
// Commands

type Column = "note" | "instrument" | "effect";
interface Cell { fx: number; value?: number }

const raw = (code: number, value: number, meaning: string): Command => ({ kind: "raw", code, value, meaning });

/** A small effect: the high nibble names it and the low nibble is its value. */
function smallCommand(byte: number, p: Programs): Command {
  const x = byte & 15;
  switch (byte >> 4) {
    case 2: return { kind: "envelope", attack: x };
    case 3: return { kind: "envelope", decay: x };
    case 4: return raw(byte, 0, "sets the upper four bits of the control register");
    case 5: return { kind: "envelope", sustain: x };
    case 6: return { kind: "envelope", release: x };
    case 7: { const ref = chordRef(x, p); return ref || !x ? { kind: "chord", ref: ref ?? null } : raw(byte, 0, "selects a chord that the song does not have"); }
    case 8: return raw(byte, 0, "sets the depth of the vibrato");
    case 9: return raw(byte, 0, "sets the speed of the vibrato");
    case 10: return { kind: "volume", value: x };
    case 11: return { kind: "filter", mode: x << 4 };
    case 12: return raw(byte, 0, "sets the calls of each wave table step");
    case 13: return { kind: "detune", value: x << 3 };
    case 14: return raw(byte, 0, "sets the lower four bits of the control register");
    default: return { kind: "filter", resonance: x };
  }
}

const tempo = (scope: "voice" | "all", cycle: number[]): Command => ({ kind: "tempo", scope, cycle });
/** A triangle of the vibrato command; its start follows the vibrato type of the sounding instrument. */
const commandShape = (v: number): VibratoShape => triangle(v >> 4, v & 15, 1);

function bigCommand(fx: number, v: number, p: Programs): Command {
  const rate = { unit: "exponential" as const, index: v };
  const program = (scope: "voice" | "all"): Command => {
    const position = programStarts(p.tempos)[v - 1];
    return position === undefined ? raw(fx, v, "selects a tempo program that the song does not have")
      : { kind: "tempo", scope, cycle: programCalls(p.tempos, position), ref: { table: TEMPOS, position } };
  };
  switch (fx) {
    case 0x01: return { kind: "slide", direction: "up", rate, lasts: "note" };
    case 0x02: return { kind: "slide", direction: "down", rate, lasts: "note" };
    case 0x03: return { kind: "portamento", rate, lasts: "note" };
    case 0x04: return { kind: "waveform", value: v };
    case 0x05: return { kind: "envelope", attack: v >> 4, decay: v & 15 };
    case 0x06: return { kind: "envelope", sustain: v >> 4, release: v & 15 };
    case 0x07: { const ref = chordRef(v, p); return ref || !v ? { kind: "chord", ref: ref ?? null } : raw(fx, v, "selects a chord that the song does not have"); }
    case 0x08: return { kind: "vibrato", shape: commandShape(v), lasts: "note" };
    case 0x09: case 0x0a: case 0x0b: return { kind: "table", table: INSTRUMENT_TABLES[fx - 9]!, ref: { position: v }, relative: true };
    case 0x0c: return raw(fx, v, "sets the calls of each wave table step");
    case 0x0d: return { kind: "detune", value: v };
    case 0x0e: return { kind: "pulse", value: (v & 15) << 8 };
    case 0x0f: return { kind: "filter", cutoff: v * 16 };
    case 0x10: return tempo("all", [v & 0x7f]);
    case 0x11: return tempo("all", [v >> 4, v & 15]);
    case 0x12: return program("all");
    case 0x13: return tempo("voice", [v & 0x7f]);
    case 0x14: return tempo("voice", [v >> 4, v & 15]);
    case 0x15: return program("voice");
    case 0x16: return raw(fx, v, "selects the type of the vibrato");
    case 0x1c: return raw(fx, v, "shifts the filter cutoff of the song");
    case 0x1d: return raw(fx, v, "delays the track by a number of frames");
    case 0x1e: return { kind: "delay", calls: v };
    case 0x1f: return { kind: "filter", resonance: v >> 4, route: v & 15 };
    default: return raw(fx, v, "no effect");
  }
}

/** The bytes of a command in the effect column; undefined when the column has no such command. */
function effectCell(c: Command, p: Programs): Cell | undefined {
  const big = (fx: number, value: number): Cell | undefined => (isByte(value) ? { fx, value } : undefined);
  const small = (high: number, x: number): Cell | undefined => (nibble(x) ? { fx: (high << 4) | x } : undefined);
  const chordNumber = (ref: TableRef | null): number | undefined => {
    if (!ref) return 0;
    const at = ref.table === CHORDS ? chordStarts(p.chords).indexOf(ref.position) : -1;
    return at < 0 ? undefined : at + 1;
  };
  const exponential = (rate: { unit: string; index?: number } | null): number | undefined => (rate === null ? 0 : rate.unit === "exponential" ? rate.index : undefined);
  switch (c.kind) {
    case "slide": { const v = exponential(c.rate); return v === undefined ? undefined : big(c.direction === "up" ? 1 : 2, v); }
    case "portamento": { const v = c.rate === "immediate" ? undefined : exponential(c.rate); return v === undefined ? undefined : big(3, v); }
    case "vibrato": {
      if (!c.shape) return big(8, 0);
      const { depth, callsPerDirection } = c.shape;
      if (depth.unit !== "exponential") return undefined;
      return big(8, (clamped(depth.index / 8, 0, 15) << 4) | clamped(callsPerDirection, 0, 15));
    }
    case "waveform": return big(4, c.value);
    case "envelope": {
      const has = [c.attack, c.decay, c.sustain, c.release].map((v) => v !== undefined);
      if (has[0] && has[1] && !has[2] && !has[3]) return nibble(c.attack) && nibble(c.decay) ? big(5, (c.attack! << 4) | c.decay!) : undefined;
      if (has[2] && has[3] && !has[0] && !has[1]) return nibble(c.sustain) && nibble(c.release) ? big(6, (c.sustain! << 4) | c.release!) : undefined;
      if (has.filter(Boolean).length !== 1) return undefined;
      return c.attack !== undefined ? small(2, c.attack) : c.decay !== undefined ? small(3, c.decay) : c.sustain !== undefined ? small(5, c.sustain) : small(6, c.release!);
    }
    // The small effect takes one byte less than the big one.
    case "chord": { const n = chordNumber(c.ref); return n === undefined ? undefined : n > 0 && n < 16 ? small(7, n) : big(7, n); }
    case "table": {
      const kind = (INSTRUMENT_TABLES as readonly string[]).indexOf(c.table);
      return kind >= 0 && c.relative && c.ref ? big(9 + kind, c.ref.position) : undefined;
    }
    case "filter": {
      const { cutoff, resonance, route, mode } = c;
      const given = [cutoff, resonance, route, mode].filter((v) => v !== undefined).length;
      if (given === 1 && cutoff !== undefined) return big(0x0f, clamped(cutoff / 16, 0, 255));
      if (given === 1 && mode !== undefined) return small(11, mode >> 4);
      if (given === 1 && resonance !== undefined) return small(15, resonance);
      if (given === 2 && nibble(resonance) && typeof route === "number" && nibble(route)) return big(0x1f, (resonance! << 4) | route);
      return undefined;
    }
    case "volume": return small(10, c.value);
    case "detune": return big(0x0d, c.value);
    case "pulse": return big(0x0e, clamped(c.value >> 8, 0, 15));
    case "delay": return big(0x1e, c.calls);
    case "tempo": {
      const voice = c.scope === "voice" ? 3 : 0, cycle = c.cycle;
      if (!cycle) return undefined;
      const at = c.ref?.table === TEMPOS ? programStarts(p.tempos).indexOf(c.ref.position) : -1;
      if (at >= 0 && isDeepStrictEqual(programCalls(p.tempos, c.ref!.position), cycle)) return big(0x12 + voice, at + 1);
      if (cycle.length === 1) return cycle[0]! < 128 ? big(0x10 + voice, cycle[0]!) : undefined;
      if (cycle.length === 2 && cycle.every(nibble)) return big(0x11 + voice, (cycle[0]! << 4) | cycle[1]!);
      const found = programStarts(p.tempos).findIndex((s) => isDeepStrictEqual(programCalls(p.tempos, s), cycle));
      return found < 0 ? undefined : big(0x12 + voice, found + 1);
    }
    case "raw": return c.code > 0 && c.code < 0x100 && isByte(c.value) ? (c.code < 0x20 ? { fx: c.code, value: c.value } : { fx: c.code }) : undefined;
    case "offset": return undefined;
  }
}

/** The instrument column holds the small effects 4 to 7. */
function instrumentCell(c: Command, p: Programs): number | undefined {
  if (c.kind === "raw") return c.code > 0 && c.code < 0x80 && c.code !== LEGATO ? c.code : undefined;
  const cell = effectCell(c, p);
  if (cell && cell.value === undefined && cell.fx >= 0x40 && cell.fx < 0x80) return cell.fx;
  if (cell?.fx === 0x07 && cell.value === 0) return 0x70;
  return undefined;
}

const NOTE_EFFECTS: Record<number, string> = {
  0x78: "the next note slides to its pitch instead of starting", 0x79: "switches oscillator sync on", 0x7a: "switches oscillator sync off",
  0x7b: "switches ring modulation on", 0x7c: "switches ring modulation off",
};

// ---------------------------------------------------------------------------------------------------------
// Rows

function decodeRow(row: SwmRow, p: Programs): Row {
  const commands: Command[] = [], columns: Column[] = [];
  const add = (command: Command, column: Column): void => { commands.push(command); columns.push(column); };
  const n = row.note, column = row.inst ?? 0;
  let note: Note = n >= 1 && n <= 0x5f ? { kind: "on", pitch: n - 1, restart: column !== LEGATO && row.fx !== 0x03 }
    : n === 0x7d ? { kind: "gate-on" } : n === 0x7e ? { kind: "off" } : { kind: "rest" };
  if (n >= 0x60 && n < 0x70) add(raw(n, 0, "starts a vibrato of this depth with the speed of the instrument"), "note");
  else if (NOTE_EFFECTS[n]) add(raw(n, 0, NOTE_EFFECTS[n]!), "note");
  else if (n >= 0x70 && n !== 0x7d && n !== 0x7e) note = { kind: "raw", value: n };
  let instrument: number | undefined;
  if (column >= 1 && column <= MAX_SELECTED) instrument = column;
  else if (column > MAX_SELECTED && column < LEGATO) add(raw(column, 0, "names an instrument that the player does not select"), "instrument");
  else if (column === LEGATO && note.kind !== "on") add(raw(column, 0, "legato without a note"), "instrument");
  else if (column > LEGATO) add(smallCommand(column, p), "instrument");
  if (row.fx) add(row.fx < 0x20 ? bigCommand(row.fx, row.value ?? 0, p) : smallCommand(row.fx, p), "effect");
  return { note, ...(instrument === undefined ? {} : { instrument }), commands, ...(columns.some((c) => c !== "effect") ? { columns } : {}) };
}

function encodeRow(row: Row, p: Programs): { row: SwmRow; dropped: Command[] } {
  const { note, commands } = row;
  const dropped: Command[] = [];
  let noteByte = note.kind === "on" ? (note.pitch >= 0 && note.pitch < 0x5f ? note.pitch + 1 : 0)
    : note.kind === "gate-on" ? 0x7d : note.kind === "off" ? 0x7e : note.kind === "raw" ? note.value & 0x7f : 0;
  let inst = row.instrument, cell: Cell | undefined;
  const portamento = commands.some((c) => c.kind === "portamento" && c.rate !== "immediate");
  commands.forEach((command, i) => {
    const column = row.columns?.[i] ?? "effect";
    if (column === "note" && command.kind === "raw" && !noteByte && command.code > 0x5f && command.code < 0x80) { noteByte = command.code; return; }
    // An immediate portamento on a note is what legato does.
    if (command.kind === "portamento" && command.rate === "immediate" && note.kind === "on" && !note.restart) return;
    const small = instrumentCell(command, p);
    if (column === "instrument" && inst === undefined && small !== undefined) { inst = small; return; }
    const effect = effectCell(command, p);
    if (effect && !cell) cell = effect;
    else if (small !== undefined && inst === undefined) inst = small;
    else dropped.push(command);
  });
  if (note.kind === "on" && !note.restart && !portamento && inst === undefined) inst = LEGATO;
  return {
    dropped,
    row: { note: noteByte, ...(inst === undefined && !cell ? {} : { inst: inst ?? 0 }), ...(cell ? { fx: cell.fx, ...(cell.value === undefined ? {} : { value: cell.value }) } : {}) },
  };
}

const rowBytes = (row: SwmRow): number[] => [row.note, row.inst === undefined ? 0xff : row.inst, row.fx ?? 0, row.value ?? 0];
const rowOfBytes = ([note, inst, fx, value]: number[]): SwmRow => ({
  note: note!, ...(inst === 0xff ? {} : { inst: inst! }), ...(fx ? { fx, ...(fx < 0x20 ? { value: value! } : {}) } : {}),
});

// ---------------------------------------------------------------------------------------------------------
// Instrument tables

function tableEntry(kind: number, a: number, b: number, c: number, start: number, rows: number): TableEntry {
  if (a === 0xff) return { kind: "end" };
  if (a === 0xfe) {
    const at = (b - start) / 3;
    // A jump that leaves the table, or one to a row above $7F in a wave table, has no position in it.
    return Number.isInteger(at) && at >= 0 && at <= rows && (kind || b < 0x80) ? { kind: "jump", jump: at } : { kind: "raw", left: a, right: b, meaning: { kind: "end" } };
  }
  if (kind === 0) {
    const pitch = b === 0x7f ? "chord" : b === 0x80 ? "hold" : b > 0x80 && b < 0xe0 ? { abs: (b & 0x7f) - 1 } : { rel: signed(b) };
    return {
      kind: "wave", wait: 0, ...(a < 0x10 ? { hold: a } : {}), control: a < 0x10 ? null : a, pitch,
      // A chord row always sets the detune, another row unless it holds $FF.
      ...(pitch === "chord" || c !== 0xff ? { detune: c } : {}),
    };
  }
  const track = kind === 2 && c >= 0x80 && c < 0x90 ? { route: c & 15 } : c ? { track: c } : {};
  if (a >= 0x80) {
    return kind === 1 ? { kind: "pulse", set: ((a & 15) << 8) | b, calls: 1, ...track }
      : { kind: "filter", mode: a & 0x70, resonance: a & 15, set: b * 16, calls: 1, ...track };
  }
  // The sweep takes `a` calls and one more in which the player only advances.
  return kind === 1 ? { kind: "pulse", add: signed(b), calls: a, idle: 1, ...track } : { kind: "filter", add: signed(b) * 2, calls: a, idle: 1, ...track };
}

/** The three bytes of an entry, or null for one that ends the table. */
function entryBytes(entry: TableEntry, kind: number, start: number, speed: number): [number, number, number] {
  switch (entry.kind) {
    case "raw": return [entry.left & 0xff, entry.right & 0xff, 0];
    case "end": return [0xff, 0, 0];
    case "jump": return [0xfe, (start + 3 * entry.jump) & 0xff, 0];
    case "wave": {
      if (kind !== 0) break;
      const { pitch, control } = entry;
      const arp = pitch === "chord" ? 0x7f : pitch === "hold" ? 0x80 : "abs" in pitch ? 0x80 | clamped(pitch.abs + 1, 1, 0x5f)
        : "rel" in pitch ? clamped(pitch.rel, -32, 0x7e) & 0xff : 0x80;
      // A row without a waveform lasts its repeat count and one more call; a waveform below $10 cannot be written.
      const first = control !== null && control >= 0x10 && control < 0xfe ? control : clamped(entry.hold ?? speed - 1, 0, 15);
      return [first, arp, entry.detune === undefined ? (pitch === "chord" ? 0 : 0xff) : entry.detune & 0xff];
    }
    case "pulse": case "filter": {
      if (entry.kind !== (kind === 1 ? "pulse" : kind === 2 ? "filter" : "")) break;
      const third = entry.kind === "filter" && typeof entry.route === "number" ? 0x80 | (entry.route & 15) : (entry.track ?? 0) & 0xff;
      if (entry.set !== undefined) {
        if (entry.kind === "pulse") return [0x80 | ((entry.set >> 8) & 15), entry.set & 255, third];
        return [0x80 | ((entry.mode ?? 0) & 0x70) | ((entry.resonance ?? 0) & 15), clamped(entry.set / 16, 0, 255), third];
      }
      const add = entry.kind === "pulse" ? entry.add ?? 0 : (entry.add ?? 0) / 2;
      return [clamped(entry.calls, 0, 127), clamped(add, -128, 127) & 0xff, third];
    }
  }
  // An entry of another kind leaves the values as they are for one call.
  return kind === 0 ? [0, 0x80, 0xff] : [0, 0, 0];
}

/** The rows of the table in `data[start, end)`; `$FF` ends it, and rows after it are reached by jumps. */
function decodeTable(data: Uint8Array, start: number, end: number, kind: number): TableEntry[] {
  const whole = end > start && (end - start - 1) % 3 === 0 && data[end - 1] === 0xff;
  let rows = whole ? (end - start - 1) / 3 : 0;
  if (!whole) while (start + 3 * rows + 2 < end && data[start + 3 * rows] !== 0xff) rows++;
  return Array.from({ length: rows }, (_, i) => tableEntry(kind, data[start + 3 * i]!, data[start + 3 * i + 1]!, data[start + 3 * i + 2]!, start, rows));
}

// ---------------------------------------------------------------------------------------------------------
// Instruments

/**
 * A vibrato of amplitude `a` and `half` calls each way. The depth is that of the exponential table at 8a, to which the
 * player adds the note. The type of the instrument sets where the triangle starts.
 */
function triangle(a: number, half: number, type: number): VibratoShape {
  const counter = type === 2 ? half : type === 3 ? 0 : half >> 1;
  return {
    depth: { unit: "exponential", index: 8 * a },
    callsPerDirection: half,
    ...(half && counter ? { firstCalls: counter, firstDirection: "up" as const } : { firstCalls: half, firstDirection: "down" as const }),
  };
}

function vibratoOf(control: number, byte5: number, byte6: number): { shape: VibratoShape; delay: number } {
  const type = (control >> 4) & 3;
  const shape = triangle(byte5 >> 4, byte5 & 15, type);
  // Type 0 grows from the first call; the others wait for the delay counter to pass zero.
  return type === 0 ? { shape: byte6 ? { ...shape, growth: byte6 } : shape, delay: 0 } : { shape, delay: byte6 < 0x80 ? byte6 + 1 : 0 };
}

/** The vibrato type and the bytes 5 and 6 for a shape and a delay, the nearest when the player has no such one. */
function vibratoBytes(vibrato: Instrument["vibrato"]): { type: number; byte5: number; byte6: number } {
  const { shape, delay } = vibrato;
  if (!shape || delay === null) return { type: 0, byte5: 0, byte6: 0 };
  const depth = shape.depth.unit === "exponential" ? clamped(shape.depth.index / 8, 0, 15) : 0;
  const byte5 = (depth << 4) | clamped(shape.callsPerDirection, 0, 15);
  const delayByte = delay === 0 ? 0x80 : clamped(delay - 1, 0, 0x7f);
  for (const type of [0, 1, 2, 3]) {
    const byte6 = type === 0 ? clamped(shape.growth ?? 0, 0, 255) : delayByte;
    if (isDeepStrictEqual(vibratoOf(type << 4, byte5, byte6), defined({ shape, delay }))) return { type, byte5, byte6 };
  }
  const type = shape.growth ? 0 : shape.firstDirection === "down" ? 3 : 2;
  return { type, byte5, byte6: type === 0 ? clamped(shape.growth ?? 0, 0, 255) : delayByte };
}

const adsr = (ad: number, sr: number): [number, number, number, number] => [ad >> 4, ad & 15, sr >> 4, sr & 15];

interface DecodedInstrument { instrument: Instrument; tables: Table[] }

function decodeInstrument(data: Uint8Array, name: TrackerText, id: number, p: Programs): DecodedInstrument {
  const d = (i: number): number => data[i] ?? 0;
  const control = d(0);
  const starts = [FIXED, Math.min(Math.max(d(10), FIXED), data.length), Math.min(Math.max(d(11), FIXED), data.length)];
  const tables: Table[] = INSTRUMENT_TABLES.map((kind, k) => ({
    id: tableId(id, k), kind, entries: decodeTable(data, starts[k]!, k === 2 ? data.length : Math.max(starts[k]!, starts[k + 1]!), k),
  }));
  const gateOff: NonNullable<Instrument["gateOff"]> = {};
  INSTRUMENT_TABLES.forEach((kind, k) => {
    const at = (d(12 + k) - starts[k]!) / 3;
    if (d(12 + k) && Number.isInteger(at) && at >= 0 && at <= tables[k]!.entries.length) gateOff[kind] = at;
  });
  const ref = (k: number, reset?: "note" | "instrument"): TableRef => ({ table: tableId(id, k), position: 0, ...(reset ? { reset } : {}) });
  const chord = chordRef(d(8), p);
  const speed = (d(7) & 0x3f) + 1;
  const lead = control & 2 ? 2 : control & 1;
  return {
    tables,
    instrument: {
      id, name,
      envelope: adsr(d(3), d(4)),
      start: { control: control & 8 ? d(15) : null, gate: null },
      gateLead: lead,
      restart: { gateOff: true, envelope: adsr(d(1), d(2)), control: control & 4 ? 0x18 : null },
      vibrato: vibratoOf(control, d(5), d(6)),
      tables: {
        wave: ref(0),
        pulse: ref(1, control & 0x40 ? "instrument" : "note"),
        filter: ref(2, control & 0x80 ? "instrument" : "note"),
        ...(chord ? { chord } : {}),
      },
      ...(Object.keys(gateOff).length ? { gateOff } : {}),
      ...(d(9) ? { transpose: signed(d(9)) } : {}),
      ...(speed > 1 ? { waveSpeed: speed } : {}),
      ...(d(7) & 0x80 ? { advance: { pulse: "call" as const, filter: "call" as const } } : d(7) & 0x40 ? { advance: { pulse: "call" as const } } : {}),
    },
  };
}

/** The bytes of the instrument that are written from the model alone. */
function encodeInstrument(instrument: Instrument, tables: ReadonlyMap<number, Table>, p: Programs): Uint8Array {
  const speed = clamped(instrument.waveSpeed ?? 1, 1, 64);
  const vibrato = vibratoBytes(instrument.vibrato);
  const restart = instrument.restart;
  const [attack, decay, sustain, release] = instrument.envelope;
  const hard = restart && typeof restart.envelope === "object" && restart.envelope ? restart.envelope : [0, 15, 15, 0];
  const lead = restart ? clamped(instrument.gateLead, 0, 2) : 0;
  const packed = (high: number, low: number): number => (clamped(high, 0, 15) << 4) | clamped(low, 0, 15);
  const start = instrument.start.control;
  const chordAt = instrument.tables.chord?.table === CHORDS ? chordStarts(p.chords).indexOf(instrument.tables.chord.position) : -1;
  const data: number[] = [
    lead | (restart && restart.control !== null ? 4 : 0) | (start === null ? 0 : 8) | (vibrato.type << 4)
      | (instrument.tables.pulse?.reset === "instrument" ? 0x40 : 0) | (instrument.tables.filter?.reset === "instrument" ? 0x80 : 0),
    packed(hard[0]!, hard[1]!), packed(hard[2]!, hard[3]!), packed(attack, decay), packed(sustain, release), vibrato.byte5, vibrato.byte6,
    (speed - 1) | (instrument.advance?.filter === "call" ? 0x80 : instrument.advance?.pulse === "call" ? 0x40 : 0),
    chordAt + 1, (instrument.transpose ?? 0) & 0xff, 0, 0, 0, 0, 0, start ?? 9,
  ];
  INSTRUMENT_TABLES.forEach((kind, k) => {
    const at = data.length;
    if (k) data[9 + k] = at & 0xff;
    const ref = instrument.tables[kind];
    const entries = ref ? tables.get(ref.table)?.entries ?? [] : [];
    // A table that starts further on is written from its start position.
    const from = ref?.position ?? 0;
    const part = from ? entries.slice(from).map((e): TableEntry => (e.kind === "jump" ? (e.jump >= from ? { kind: "jump", jump: e.jump - from } : { kind: "end" }) : e)) : entries;
    for (const entry of part) data.push(...entryBytes(entry, k, at, speed));
    // A module stores the instrument size where the filter table ends.
    if (k < 2) data.push(0xff);
    const gateOff = instrument.gateOff?.[kind];
    if (gateOff !== undefined) data[12 + k] = (at + 3 * gateOff) & 0xff;
  });
  return Uint8Array.from(data);
}

/** `[length, (offset, value)...]`: how to turn `canonical` into `source`. */
function patchOf(canonical: Uint8Array | readonly number[], source: Uint8Array): Uint8Array {
  const out = [source.length >> 8, source.length & 255];
  source.forEach((v, i) => { if (v !== canonical[i]) out.push(i >> 8, i & 255, v); });
  return Uint8Array.from(out);
}
function patched(canonical: Uint8Array | readonly number[], patch: Uint8Array): Uint8Array {
  const out = new Uint8Array((patch[0]! << 8) | patch[1]!);
  out.set(Uint8Array.from(canonical).subarray(0, out.length));
  for (let i = 2; i + 2 < patch.length; i += 3) out[(patch[i]! << 8) | patch[i + 1]!] = patch[i + 2]!;
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Order lists

function orderCommand(v: number): Command {
  if (v >= 0xa0 && v < 0xb0) return { kind: "volume", value: v & 15 };
  if (v >= 0xb0 && v < 0xf0) return tempo("voice", [v - 0xb0]);
  return raw(v, 0, "no effect");
}

function decodeOrder(bytes: Uint8Array): Channel {
  const order: OrderEntry[] = [], places: Array<NonNullable<Channel["loop"]>> = [];
  let transpose: number | undefined, commands: Command[] = [], start = 0, at = 0;
  for (; at < bytes.length && bytes[at] !== 0xfe && bytes[at] !== 0xff; at++) {
    const v = bytes[at]!;
    places[at] = { entry: order.length, from: at !== start && v < 0x80 ? "pattern" : "entry" };
    if (v >= 0x80 && v < 0xa0) transpose = v - 0x90;
    else if (v >= 0x80) commands.push(orderCommand(v));
    else {
      order.push({ pattern: v, ...(transpose === undefined ? {} : { transpose }), repeat: 1, ...(commands.length ? { commands } : {}) });
      transpose = undefined; commands = []; start = at + 1;
    }
  }
  const tail = transpose === undefined && !commands.length ? {} : { tail: { ...(transpose === undefined ? {} : { transpose }), ...(commands.length ? { commands } : {}) } };
  if (bytes[at] !== 0xff) return { order, loop: null, end: "voice", ...tail };
  const to = bytes[at + 1] ?? 0;
  const loop: NonNullable<Channel["loop"]> = to >= 0x80 ? { entry: 0, from: "entry", subtune: to & 0x7f } : places[to] ?? { entry: order.length, from: "entry" };
  return { order, loop, ...tail };
}

function encodeOrder(channel: Channel, where: string, lose: (what: string, effect: string) => void): Uint8Array {
  const out: number[] = [];
  let loop: number | undefined, transposed = 0;
  const command = (c: Command): number | undefined => {
    if (c.kind === "volume" && nibble(c.value)) return 0xa0 | c.value;
    if (c.kind === "tempo" && c.scope === "voice" && c.cycle?.length === 1 && c.cycle[0]! < 0x40) return 0xb0 + c.cycle[0]!;
    return c.kind === "raw" && c.code >= 0xf0 && c.code < 0xfe ? c.code : undefined;
  };
  const prefix = (transpose: number | undefined, commands: Command[] | undefined): void => {
    if (transpose !== undefined) { transposed = clamped(transpose, -16, 15); out.push(0x90 + transposed); }
    for (const c of commands ?? []) {
      const byte = command(c);
      if (byte === undefined) lose(`${where} command`, `the ${c.kind} command of ${where} is not written: a SID-Wizard order list holds volume and track tempo only.`);
      else out.push(byte);
    }
  };
  for (const [index, entry] of channel.order.entries()) {
    const place = channel.loop?.entry === index && channel.loop.subtune === undefined ? channel.loop.from : undefined;
    for (let i = 0; i < Math.max(1, entry.repeat); i++) {
      if (i === 0 && place === "entry") loop = out.length;
      prefix(i ? undefined : entry.transpose, i ? undefined : entry.commands);
      if (i === 0 && (place === "pattern" || place === "repeat")) loop = out.length;
      out.push(entry.pattern);
    }
  }
  if (channel.loop?.entry === channel.order.length && channel.loop.subtune === undefined) loop = out.length;
  prefix(channel.tail?.transpose, channel.tail?.commands);
  if (!channel.loop) out.push(0xfe);
  else out.push(0xff, channel.loop.subtune !== undefined ? 0x80 | channel.loop.subtune : loop ?? 0);
  if (out.length > 127) throw new InterchangeInputError(`${where}: the order list has ${out.length} bytes; SID-Wizard holds 127`);
  return Uint8Array.from(out);
}

const emptyChannel = (): Channel => ({ order: [], loop: null, end: "voice" });

// ---------------------------------------------------------------------------------------------------------
// Texts and tempos

const field = (value: string, raw: Uint8Array): TrackerText => ({ text: value, raw: Uint8Array.from(raw) });

/** The one text field of a module holds "AUTHOR:TITLE". */
function splitCredit(credit: string): { author: string; title: string } {
  const colon = credit.indexOf(":");
  return colon < 0 ? { author: credit.trim(), title: "" } : { author: credit.slice(0, colon).trim(), title: credit.slice(colon + 1).trim() };
}

const startCycle = ([a, b]: [number, number]): number[] => (a & 0x80 ? [a & 0x7f] : [a, b & 0x7f]);
const startBytes = (cycle: readonly number[]): [number, number] => {
  const [a = 6, b] = cycle.map((v) => v & 0x7f);
  return b === undefined ? [0x80 | a, 0x80 | a] : [a, 0x80 | b];
};

const rowsOf = (length: number): Row[] => Array.from({ length }, (): Row => ({ note: { kind: "rest" }, commands: [] }));

// ---------------------------------------------------------------------------------------------------------
// Reader

export function readSidWizardProject(bytes: Uint8Array): TrackerProject {
  const module = parseSwm(bytes);
  const sids = module.kind === "sws" ? 2 : 1, channels = 3 * sids;
  const extras: Extra[] = [];
  const spelling = (element: string, data: Uint8Array | number[], at?: { subtune: number; channel?: number }): void => {
    extras.push({ kind: SPELLING, element, ...at, bytes: Uint8Array.from(data) });
  };

  const programs: Programs = { chords: chordEntries(module.chordTable), tempos: tempoEntries(module.tempoTable) };
  const tables: Table[] = [{ id: CHORDS, kind: "chord", entries: programs.chords }, { id: TEMPOS, kind: "tempo", entries: programs.tempos }];

  const patterns: Pattern[] = module.patterns.map((pattern, index) => {
    const id = index + 1;
    const rows = pattern.rows.map((r) => decodeRow(r, programs));
    const other: number[] = [];
    rows.forEach((row, r) => {
      const written = rowBytes(encodeRow(row, programs).row), stored = rowBytes(pattern.rows[r]!);
      if (!isDeepStrictEqual(written, stored)) other.push(r, ...stored);
    });
    if (other.length) spelling(`pattern ${id}`, other);
    return { id, rows, ...(pattern.packed ? { origin: { id: `pattern ${id}`, bytes: pattern.packed } } : {}) };
  });

  const instruments: Instrument[] = module.instruments.map((stored, index) => {
    const id = index + 1;
    const name = stored.nameBytes ? field(stored.name, stored.nameBytes) : { text: stored.name };
    const decoded = decodeInstrument(stored.data, name, id, programs);
    tables.push(...decoded.tables);
    const written = encodeInstrument(decoded.instrument, new Map(decoded.tables.map((t) => [t.id, t])), programs);
    if (!Buffer.from(written).equals(stored.data)) spelling(`instrument ${id}`, patchOf(written, stored.data));
    return decoded.instrument;
  });

  const subtunes = module.subtuneTempos.map((stored, s) => {
    const cycle = startCycle(stored);
    if (!isDeepStrictEqual(startBytes(cycle), stored)) spelling("start tempo", stored, { subtune: s });
    return {
      tempo: { cycle },
      channels: Array.from({ length: channels }, (_, v): Channel => {
        const sequence = module.sequences[s * channels + v];
        if (!sequence) return emptyChannel();
        const channel = decodeOrder(sequence);
        const written = encodeOrder(channel, "order list", () => {});
        if (!Buffer.from(written).equals(sequence)) spelling("order list", sequence, { subtune: s, channel: v });
        return channel;
      }),
    };
  });

  // What an order list or a row names without the file storing it.
  const namedPatterns = new Set(subtunes.flatMap((s) => s.channels.flatMap((c) => c.order.map((e) => e.pattern))));
  for (const id of [...namedPatterns].sort((a, b) => a - b)) {
    if (!patterns.some((p) => p.id === id)) patterns.push({ id, rows: rowsOf(module.defaultPatternLength), implicit: true });
  }
  const namedInstruments = new Set(patterns.flatMap((p) => p.rows.flatMap((r) => (r.instrument === undefined ? [] : [r.instrument]))));
  for (const id of [...namedInstruments].sort((a, b) => a - b)) {
    if (instruments.some((i) => i.id === id)) continue;
    const decoded = decodeInstrument(new Uint8Array(0), { text: "" }, id, programs);
    tables.push(...decoded.tables);
    instruments.push({ ...decoded.instrument, implicit: true });
  }

  const header = Uint8Array.from(module.header);
  header.fill(0, 12, 17);
  header.fill(0, 24);
  extras.push({ kind: HEADER, element: "module", bytes: Uint8Array.from([module.loadAddress & 255, module.loadAddress >> 8, ...header]) });
  if (module.sequences.length !== subtunes.length * channels) extras.push({ kind: SEQUENCES, element: "module", bytes: Uint8Array.of(module.sequences.length) });

  const credit = module.header.subarray(24, SWM_HEADER_BYTES);
  const { author, title } = splitCredit(swmText(credit));
  return {
    source: { format: "sidwizard", version: module.kind === "sws" ? "SWMS" : "SWM1" },
    texts: { title: field(title, credit), author: field(author, credit), copyright: { text: "" } },
    sids,
    callsPerFrame: module.speed,
    advance: { ...CAPABILITIES.clocks.advance },
    rules: { ...CAPABILITIES.clocks.rules },
    subtunes, patterns, instruments, tables, extras,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Writer

export interface SwmProjectOutput { bytes: Uint8Array; classifications: Classified[] }

/** What a command that is left out would have done. */
const EFFECT: Record<Command["kind"], string> = {
  slide: "the pitch does not slide", portamento: "the pitch does not glide to the note", vibrato: "the vibrato is missing",
  envelope: "the envelope does not change", waveform: "the waveform does not change", table: "the table is not moved",
  filter: "the filter does not change", volume: "the volume does not change", tempo: "the tempo does not change",
  delay: "the note starts on time", detune: "the detune is missing", chord: "the chord is not played",
  pulse: "the pulse width does not change", offset: "the frequency is not written", raw: "its effect is missing", stop: "the running effect goes on",
};

/** Moves ids to where a module has them: patterns and instruments from 1, the chord and tempo table, three tables each. */
function place(source: TrackerProject, lose: (what: string, effect: string) => void): TrackerProject {
  const { project: split } = splitPatterns(source, CAPABILITIES.patterns.rows);
  const shift = (list: ReadonlyArray<{ id: number }>): number => (list.some((e) => e.id === 0) ? 1 : 0);
  const patternShift = shift(split.patterns), instrumentShift = shift(split.instruments);
  const byId = new Map(split.tables.map((t) => [t.id, t]));
  const tables: Table[] = [];
  const own = new Map<number, number>();
  for (const [id, kind] of [[CHORDS, "chord"], [TEMPOS, "tempo"]] as const) {
    const first = split.tables.find((t) => t.kind === kind);
    if (first) own.set(first.id, id);
    tables.push({ id, kind, entries: first?.entries ?? [] });
  }
  const instruments = split.instruments.map((instrument): Instrument => {
    const id = instrument.id + instrumentShift;
    const refs: Instrument["tables"] = {};
    for (const [kind, ref] of Object.entries(instrument.tables) as Array<[keyof Instrument["tables"], TableRef]>) {
      const k = (INSTRUMENT_TABLES as readonly string[]).indexOf(kind);
      if (k < 0) {
        if (own.has(ref.table)) refs[kind] = { ...ref, table: own.get(ref.table)! };
        continue;
      }
      tables.push({ id: tableId(id, k), kind: INSTRUMENT_TABLES[k]!, entries: byId.get(ref.table)?.entries ?? [] });
      refs[kind] = { ...ref, table: tableId(id, k) };
    }
    return { ...instrument, id, tables: refs };
  });
  const command = (c: Command): Command => {
    if ((c.kind === "tempo" || c.kind === "chord") && c.ref && own.has(c.ref.table)) return { ...c, ref: { ...c.ref, table: own.get(c.ref.table)! } };
    return c;
  };
  const patterns = split.patterns.map((p): Pattern => ({
    ...p, id: p.id + patternShift,
    rows: p.rows.map((row) => ({ ...row, ...(row.instrument === undefined ? {} : { instrument: row.instrument + instrumentShift }), commands: row.commands.map(command) })),
  }));
  const subtunes = split.subtunes.map((subtune, s) => ({
    ...subtune,
    channels: subtune.channels.map((channel, v): Channel => {
      const missing = channel.loop?.subtune !== undefined && !split.subtunes[channel.loop.subtune];
      if (missing) lose(`order list ${s + 1}.${v + 1} loop`, `voice ${v + 1} stops where it continued in another subtune, which is not written.`);
      return {
        ...channel,
        ...(missing ? { loop: null, end: "voice" as const } : {}),
        order: channel.order.map((e) => ({ ...e, pattern: e.pattern + patternShift })),
      };
    }),
  }));
  return { ...split, patterns, instruments, tables, subtunes };
}

/** An element without what a file does not have to keep. */
const bare = <T extends object>(element: T): unknown => {
  const { origin: _origin, implicit: _implicit, ...rest } = element as T & { origin?: unknown; implicit?: unknown };
  return rest;
};
const musicalInstrument = ({ name, ...rest }: Instrument): unknown => bare({ ...rest, name: name.text });

/** What became of each source element, from the written file read with the reader of this format. */
function classify(source: TrackerProject, placed: TrackerProject, bytes: Uint8Array): Classified[] {
  const written = readSidWizardProject(bytes);
  const out: Classified[] = [];
  const tableOf = (project: TrackerProject, id: number) => project.tables.find((t) => t.id === id);
  const moved = <T>(a: T, b: T): boolean => !isDeepStrictEqual(a, b);

  for (const table of placed.tables) {
    const owner = table.id > TEMPOS ? Math.floor((table.id + 1) / 3) : 0;
    const name = owner ? `${table.kind} table of instrument ${owner}` : `${table.kind} table`;
    const actual = tableOf(written, table.id);
    if (!actual && !table.entries.length) continue;
    out.push(compared(name, table.entries, actual?.entries ?? [], { code: LossCode.COMMAND_DROPPED }));
  }
  if (source.source.format !== "sidwizard" || source.source.translatedFrom) {
    for (const table of source.tables) {
      if (table.kind === "speed" || table.kind === "command" || table.kind === "restart") {
        out.push({ element: `${table.kind} table ${table.id}`, classification: "UNSUPPORTED", code: LossCode.COMMAND_DROPPED, effect: `the ${table.kind} table is not written: SID-Wizard has none.` });
      }
    }
  }

  for (const pattern of placed.patterns) {
    if (pattern.implicit && pattern.rows.every((r) => r.note.kind === "rest" && !r.commands.length && r.instrument === undefined)) continue;
    const actual = written.patterns.find((p) => p.id === pattern.id);
    out.push(compared(`pattern ${pattern.id}`, { name: pattern.name, rows: pattern.rows }, { name: actual?.name, rows: actual?.rows ?? [] },
      { moved: moved(pattern.rows.length, source.patterns.find((p) => p.id === pattern.id)?.rows.length), code: LossCode.COMMAND_DROPPED }));
  }

  for (const instrument of placed.instruments) {
    const actual = written.instruments.find((i) => i.id === instrument.id);
    if (!actual && instrument.implicit) continue;
    out.push(actual
      ? compared(`instrument ${instrument.id}`, musicalInstrument(instrument), musicalInstrument(actual), { code: LossCode.INSTRUMENT_SIMPLIFIED })
      : { element: `instrument ${instrument.id}`, classification: "UNSUPPORTED", code: LossCode.INSTRUMENT_SIMPLIFIED, effect: `instrument ${instrument.id} is not written.` });
  }

  placed.subtunes.forEach((subtune, s) => {
    subtune.channels.forEach((channel, v) => out.push(compared(`order list ${s + 1}.${v + 1}`, bare(channel), bare(written.subtunes[s]!.channels[v]!))));
    out.push(compared(`subtune ${s + 1} start tempo`, subtune.tempo.cycle, written.subtunes[s]!.tempo.cycle, { code: LossCode.TEMPO_SIMPLIFIED }));
  });

  out.push(compared("player timing", { callsPerFrame: source.callsPerFrame, advance: source.advance, rules: source.rules },
    { callsPerFrame: written.callsPerFrame, advance: written.advance, rules: written.rules }));
  for (const [element, value] of [["clock", source.clock], ["SID models", source.sidModels]] as const) {
    if (value !== undefined) out.push({ element, classification: "UNSUPPORTED", code: LossCode.METADATA_DROPPED, effect: `the ${element} of the song is not stored in a SID-Wizard module.` });
  }
  for (const extra of source.extras) {
    if (extra.kind === SPELLING || written.extras.some((e) => e.kind === extra.kind && Buffer.from(e.bytes).equals(extra.bytes))) continue;
    out.push({ element: `${extra.kind} of ${extra.element}`, classification: "UNSUPPORTED", code: LossCode.METADATA_DROPPED, effect: `the ${extra.kind} of ${extra.element} is not written.` });
  }
  for (const id of ["title", "author", "copyright"] as const) {
    out.push(written.texts[id].text === source.texts[id].text ? exact(id)
      : { element: id, classification: written.texts[id].text ? "APPROXIMATE" : "UNSUPPORTED", code: LossCode.METADATA_DROPPED, effect: `the ${id} does not fit the one field of 40 characters that holds author and title.` });
  }
  return out;
}

/** The field that reads back as these texts: the stored one, or a new one. */
function creditField(texts: TrackerProject["texts"]): Uint8Array {
  const { title, author } = texts;
  for (const stored of [title.raw, author.raw]) {
    if (stored?.length === SWM_HEADER_BYTES - 24 && isDeepStrictEqual(splitCredit(swmText(stored)), { author: author.text, title: title.text })) return stored;
  }
  const credit = title.text ? `${author.text}:${title.text}` : author.text;
  return Uint8Array.from(Buffer.from(credit.replace(/[^\x20-\x7e\xa0-\xff]/g, "?").slice(0, 40).padEnd(40, " "), "latin1"));
}

export function writeSidWizardProject(source: TrackerProject): SwmProjectOutput {
  const lost: Classified[] = [];
  const lose = (element: string, effect: string): void => { lost.push({ element, classification: "UNSUPPORTED", code: LossCode.COMMAND_DROPPED, effect }); };
  const own = source.source.format === "sidwizard" && !source.source.translatedFrom;
  if (source.sids !== 1 && source.sids !== 2) throw new InterchangeInputError("a SID-Wizard module is written for one SID or two");
  if (!source.subtunes.length) throw new InterchangeInputError("the project has no subtune");
  const project = place(source, lose);
  const problems = projectProblems({ ...project, source: { ...project.source, format: "sidwizard" } });
  if (problems.length) throw new InterchangeInputError(`the tracker project is not consistent: ${problems.slice(0, 3).join("; ")}`);
  const channels = 3 * project.sids;
  const extra = (kind: string): Uint8Array | undefined => (own ? project.extras.find((e) => e.kind === kind)?.bytes : undefined);
  const spelled = (element: string, at?: { subtune: number; channel?: number }): Uint8Array | undefined =>
    (own ? project.extras.find((e) => e.kind === SPELLING && e.element === element && e.subtune === at?.subtune && e.channel === at?.channel)?.bytes : undefined);

  const table = (id: number): Table => project.tables.find((t) => t.id === id)!;
  const programs: Programs = { chords: table(CHORDS).entries, tempos: table(TEMPOS).entries };
  const byId = new Map(project.tables.map((t) => [t.id, t]));
  const stored = extra(HEADER);
  const header = stored ? Uint8Array.from(stored.subarray(2)) : defaultSwmHeader();
  const defaultLength = stored ? header[11]! : 32;

  const lastId = (list: ReadonlyArray<{ id: number }>): number => list.reduce((n, e) => Math.max(n, e.id), 0);
  const unchangedPattern = (p: Pattern): boolean => p.implicit === true && isDeepStrictEqual(p.rows, rowsOf(defaultLength));
  const patterns: SwmModule["patterns"] = [];
  for (let id = 1; id <= lastId(project.patterns.filter((p) => !unchangedPattern(p))); id++) {
    const pattern = project.patterns.find((p) => p.id === id);
    const kept = spelled(`pattern ${id}`);
    const rows = (pattern?.rows ?? rowsOf(defaultLength)).map((row, r) => {
      for (let i = 0; kept && i + 4 < kept.length; i += 5) {
        if (kept[i] === r) {
          const other = rowOfBytes([...kept.subarray(i + 1, i + 5)]);
          if (isDeepStrictEqual(decodeRow(other, programs), defined(row))) return other;
        }
      }
      const written = encodeRow(row, programs);
      for (const c of written.dropped) lose(`pattern ${id} row ${r} ${c.kind}`, `the ${c.kind} command of pattern ${id} row ${r} is not written: ${EFFECT[c.kind]}.`);
      return written.row;
    });
    const size = patternUnpackedBytes(rows) + 1;
    if (size > 255) throw new InterchangeInputError(`pattern ${id} needs ${size} bytes; a SID-Wizard pattern holds 255`);
    patterns.push({ length: rows.length, rows, ...(own && pattern?.origin ? { packed: pattern.origin.bytes } : {}) });
  }

  const instruments: SwmModule["instruments"] = [];
  for (let id = 1; id <= lastId(project.instruments.filter((i) => !i.implicit)); id++) {
    const instrument = project.instruments.find((i) => i.id === id);
    if (!instrument) {
      const empty = decodeInstrument(new Uint8Array(0), { text: "" }, id, programs);
      instruments.push({ name: "", data: encodeInstrument(empty.instrument, new Map(empty.tables.map((t) => [t.id, t])), programs) });
      continue;
    }
    // A module of another tool can store more instruments than the player selects.
    const limit = own ? SWM_MAX_INSTRUMENTS : MAX_SELECTED;
    if (id > limit) throw new InterchangeInputError(`SID-Wizard has instruments 1 to ${limit}, not ${id}`);
    let data = encodeInstrument(instrument, byId, programs);
    const patch = spelled(`instrument ${id}`);
    if (patch) {
      const other = patched(data, patch);
      const decoded = decodeInstrument(other, instrument.name, id, programs);
      const same = isDeepStrictEqual(musicalInstrument(decoded.instrument), musicalInstrument(defined(instrument)))
        && decoded.tables.every((t) => isDeepStrictEqual(t.entries, defined(byId.get(t.id)?.entries ?? [])));
      if (same) data = other;
    }
    if (data.length > MAX_INSTRUMENT) throw new InterchangeInputError(`instrument ${id} needs ${data.length} bytes; a SID-Wizard instrument holds ${MAX_INSTRUMENT}`);
    instruments.push({ name: instrument.name.text, ...(instrument.name.raw ? { nameBytes: instrument.name.raw } : {}), data });
  }

  const sequences: Uint8Array[] = [];
  project.subtunes.forEach((subtune, s) => {
    if (subtune.channels.length !== channels) throw new InterchangeInputError(`subtune ${s + 1} has ${subtune.channels.length} channels; the module has ${channels}`);
    subtune.channels.forEach((channel, v) => {
      const kept = spelled("order list", { subtune: s, channel: v });
      const { origin: _origin, ...model } = channel;
      sequences.push(kept && isDeepStrictEqual(decodeOrder(kept), defined(model)) ? kept : encodeOrder(model, `order list ${s + 1}.${v + 1}`, lose));
    });
  });
  // Channels that the source file does not store stay unstored while they are empty.
  const count = extra(SEQUENCES)?.[0];
  while (count !== undefined && sequences.length > count && sequences[sequences.length - 1]!.length === 1 && sequences[sequences.length - 1]![0] === 0xfe) sequences.pop();

  const tempos = project.subtunes.map((subtune, s): [number, number] => {
    const kept = spelled("start tempo", { subtune: s });
    const bytes: [number, number] | undefined = kept ? [kept[0]!, kept[1]!] : undefined;
    return bytes && isDeepStrictEqual(startCycle(bytes), subtune.tempo.cycle) ? bytes : startBytes(subtune.tempo.cycle);
  });

  header.set(creditField(project.texts), 24);
  const bytes = writeSwm({
    kind: project.sids === 2 ? "sws" : "swm",
    loadAddress: stored ? stored[0]! | (stored[1]! << 8) : 0x3333,
    speed: clamped(project.callsPerFrame, 1, 8),
    defaultPatternLength: defaultLength,
    driver: header[19]!, tuning: header[20]!,
    author: swmText(header.subarray(24)),
    sequences, patterns, instruments,
    chordTable: Uint8Array.from(chordBytes(programs.chords)),
    tempoTable: Uint8Array.from(tempoBytes(programs.tempos)),
    subtuneTempos: tempos,
    header,
  }, { limits: own ? "reader" : "editor" });
  return { bytes, classifications: [...classify(source, project, bytes), ...lost] };
}
