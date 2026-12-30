// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// SID Factory II songs of the drivers 11.00 to 11.05 and the tracker project model (doc/design/tracker-project.md). The
// meanings of table rows, commands and their moments were read from the machine code of the drivers in SIDFactoryII/drivers
// (master commit c72b7106); no code is copied. A call is one call of the update routine, which runs once a frame.
//
// What differs between the versions: 11.01 to 11.04 have the fret slide; 11.02 adds the pulse, tempo and volume commands;
// 11.03 adds the filter enable flag of an instrument and lets a pulse or filter step of n act n + 1 times; 11.04 adds the
// note delay; 11.04.1 adds the order list byte $FE, which stops the song; 11.05 has 8 restart rows and the flag that keeps
// the pulse program running.
//
// A table byte that the player does not read is not part of the model; `origin` keeps it, and without `origin` it is
// written as zero.

import { isDeepStrictEqual } from "../deepEqual.js";
import { InterchangeInputError } from "../errors.js";
import { LossCode } from "../loss.js";
import {
  SF2, cell, packSequence, parseSf2, requireDriver11Layout, sequenceAddress, setCell, tableOf, writeSf2, type Sf2Event, type Sf2Song, type Sf2Table,
} from "../sf2.js";
import { TARGET_CAPABILITIES } from "./capabilities.js";
import { compared, exact, type Classified } from "./classification.js";
import { splitPatterns } from "./patterns.js";
import {
  projectProblems, type Channel, type Command, type Extra, type Instrument, type Note, type OrderEntry, type Pattern, type Row, type Table,
  type TableEntry, type TrackerProject, type TypedEntry,
} from "./model.js";

const CAPABILITIES = TARGET_CAPABILITIES.sf2!;
const AUX_POINTER = 0x0ffb;
const AUX = { end: 0, hardware: 2, tableText: 4, songs: 5 };
const KINDS = ["wave", "pulse", "filter", "chord", "tempo", "command", "restart"] as const;
type Kind = (typeof KINDS)[number];
const TABLE_ID: Record<Kind, number> = { wave: SF2.TABLE.Wave, pulse: SF2.TABLE.Pulse, filter: SF2.TABLE.Filter, chord: SF2.TABLE.Arp, tempo: SF2.TABLE.Tempo, command: SF2.TABLE.Commands, restart: SF2.TABLE.HR };
const WAVE = 0, PULSE = 1, FILTER = 2, CHORD = 3, TEMPO = 4, COMMAND = 5, RESTART = 6;
const BLANK_SEQUENCE = [0x80, 0x00, SF2.SEQ_END];
/** The player prepares a note in the two calls before it. */
const GATE_LEAD = 2;
const MAX_SONGS = 16;

const equal = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a, b);
const clamped = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, Math.round(value)));
const signed = (v: number, bits: number): number => (v >= 2 ** (bits - 1) ? v - 2 ** bits : v);

/** What a driver version can do. */
interface Features { minor: number; fretSlide: boolean; tableCommands: boolean; filterFlag: boolean; countsOneMore: boolean; delay: boolean; stop: boolean; pulseKeeps: boolean; restartMask: number }

function features(song: Sf2Song): Features | undefined {
  const { major, minor, revision } = song.driver;
  if (major !== 11 || minor > 5) return undefined;
  return {
    minor, fretSlide: minor >= 1 && minor <= 4, tableCommands: minor >= 2, filterFlag: minor >= 3, countsOneMore: minor >= 3, delay: minor >= 4,
    stop: minor === 5 || (minor === 4 && revision >= 1), pulseKeeps: minor === 5, restartMask: minor === 5 ? 7 : 15,
  };
}

/**
 * The bytes to write for an element: every byte of `origin` that means the same in place of the encoded one is kept, so
 * that bits the player does not use survive a change of another field.
 */
function preserved<T>(encoded: number[], origin: ArrayLike<number> | undefined, decode: (bytes: number[]) => T): number[] {
  if (!origin || origin.length !== encoded.length) return encoded;
  const stored = Array.from(origin);
  const meaning = decode(encoded);
  if (equal(decode(stored), meaning)) return stored;
  const out = [...encoded];
  out.forEach((byte, i) => {
    out[i] = stored[i]!;
    if (!equal(decode(out), meaning)) out[i] = byte;
  });
  return out;
}

// --- tables ------------------------------------------------------------------------------------------------------------

function waveEntry([control, semitones]: readonly number[]): TableEntry {
  if (control === 0x7f) return { kind: "jump", jump: semitones! };
  const entry = (pitch: { rel: number } | { abs: number }): TypedEntry => ({ kind: "wave", wait: 0, control: control!, pitch });
  // $80 adds nothing to the note but, unlike 0, drops the running slide and vibrato from the frequency.
  if (semitones === 0x80) return { kind: "raw", left: control!, right: semitones, meaning: entry({ rel: 0 }) };
  return entry(semitones! > 0x80 ? { abs: semitones! & 0x7f } : { rel: semitones! });
}

/** The number of calls of a pulse or a filter step of counter `n`. */
const stepCalls = (kind: "pulse" | "filter", n: number, f: Features): number => {
  if (f.countsOneMore) return n + 1;
  return kind === "pulse" ? Math.max(1, n) : n <= 0x80 ? n + 1 : 1;
};
const stepCounter = (kind: "pulse" | "filter", calls: number, f: Features): number =>
  clamped(!f.countsOneMore && kind === "pulse" ? (calls <= 1 ? 1 : calls) : calls - 1, 0, !f.countsOneMore && kind === "filter" ? 0x80 : 0xff);

function sweepEntry(kind: "pulse" | "filter", [b0, b1, b2]: readonly number[], row: number, f: Features): TableEntry {
  if (b0 === 0x7f) return b2 === row ? { kind: "end" } : { kind: "jump", jump: b2! };
  const value = ((b0! & 15) << 8) | b1!;
  if (kind === "pulse") return b0! & 0x80 ? { kind, set: value, calls: stepCalls(kind, b2!, f) } : { kind, add: signed(value, 12), calls: stepCalls(kind, b2!, f) };
  // A step that sets the filter lasts one call.
  if (b0! & 0x80) return { kind, mode: b0! & 0x70, resonance: b2! >> 4, route: b2! & 15, set: value, calls: 1 };
  return { kind, add: signed(value, 12), calls: stepCalls(kind, b2!, f) };
}

const chordEntry = ([v]: readonly number[]): TableEntry => (v! >= 0x70 && v! < 0x80 ? { kind: "jump", jump: v! & 15, fromStart: true } : { kind: "chord", semitones: signed(v!, 8) });
const tempoEntry = ([v]: readonly number[]): TableEntry => (v === 0x7f ? { kind: "jump", jump: 0, fromStart: true } : { kind: "tempo", calls: v! + 1 });
const restartEntry = ([ad, sr]: readonly number[]): TableEntry => ({ kind: "restart", envelope: [ad! >> 4, ad! & 15, sr! >> 4, sr! & 15] });

/** The bytes of a wave, pulse, filter, chord, tempo or restart row; `row` is where it is written. */
function encodeEntry(kind: Exclude<Kind, "command">, entry: TableEntry, row: number, f: Features): number[] {
  if (kind === "wave") {
    if (entry.kind === "raw") return [entry.left, entry.right];
    if (entry.kind === "jump") return [0x7f, entry.jump & 255];
    if (entry.kind === "end") return [0x7f, row];
    if (entry.kind !== "wave") return [0, 0];
    const { pitch, control } = entry;
    const semitones = typeof pitch === "object" && "abs" in pitch ? 0x80 | clamped(pitch.abs, 1, 0x7f) : typeof pitch === "object" && "rel" in pitch ? clamped(pitch.rel, 0, 0x7f) : 0;
    return [(control ?? 0) & 255, semitones];
  }
  const meaning = entry.kind === "raw" ? entry.meaning : entry;
  if (kind === "chord") {
    if (meaning.kind === "jump") return [0x70 | (meaning.jump & 15)];
    return [meaning.kind === "chord" ? clamped(meaning.semitones, -128, 127) & 255 : 0];
  }
  if (kind === "tempo") return [meaning.kind === "tempo" ? clamped(meaning.calls - 1, 0, 0xff) : 0x7f];
  if (kind === "restart") {
    if (meaning.kind !== "restart") return [0, 0];
    const [a, d, s, r] = meaning.envelope;
    return [((a & 15) << 4) | (d & 15), ((s & 15) << 4) | (r & 15)];
  }
  if (meaning.kind === "jump") return [0x7f, 0, meaning.jump & 255];
  if (meaning.kind === "end") return [0x7f, 0, row];
  if (meaning.kind === "pulse" && kind === "pulse") {
    const value = meaning.set ?? (meaning.add ?? 0) & 0xfff;
    return [(meaning.set === undefined ? 0 : 0x80) | ((value >> 8) & 15), value & 255, stepCounter(kind, meaning.calls, f)];
  }
  if (meaning.kind === "filter" && kind === "filter") {
    if (meaning.set !== undefined || meaning.mode !== undefined || meaning.route !== undefined || meaning.resonance !== undefined) {
      const set = clamped(meaning.set ?? 0, 0, 0xfff);
      return [0x80 | ((meaning.mode ?? 0) & 0x70) | (set >> 8), set & 255, (((meaning.resonance ?? 0) & 15) << 4) | ((typeof meaning.route === "number" ? meaning.route : 0) & 15)];
    }
    const add = (meaning.add ?? 0) & 0xfff;
    return [add >> 8, add & 255, stepCounter(kind, meaning.calls, f)];
  }
  return [0, 0, 0].slice(0, kind === "pulse" || kind === "filter" ? 3 : 1);
}

const COLUMNS: Record<Kind, number> = { wave: 2, pulse: 3, filter: 3, chord: 1, tempo: 1, command: 3, restart: 2 };

function decodeEntry(kind: Exclude<Kind, "command">, bytes: readonly number[], row: number, f: Features): TableEntry {
  switch (kind) {
    case "wave": return waveEntry(bytes);
    case "pulse": case "filter": return sweepEntry(kind, bytes, row, f);
    case "chord": return chordEntry(bytes);
    case "tempo": return tempoEntry(bytes);
    case "restart": return restartEntry(bytes);
  }
}

/** The calls of each row of the tempo program that starts at `position`. */
function tempoCycle(tempo: ArrayLike<number>, position: number): number[] {
  const cycle: number[] = [(tempo[position] ?? 0) + 1];
  for (let i = position + 1; i < tempo.length && tempo[i] !== 0x7f; i++) cycle.push(tempo[i]! + 1);
  return cycle;
}

// --- commands ----------------------------------------------------------------------------------------------------------

type CommandRow = { command: Command; delay?: number };

/** A row of the command table. */
function commandRow([type, x, y]: readonly number[], tempo: ArrayLike<number>, f: Features): CommandRow {
  const code = type! & 15, value = (x! << 8) | y!;
  const delay = f.delay && type! >> 4 ? { delay: type! >> 4 } : {};
  const raw = (meaning: string): CommandRow => ({ command: { kind: "raw", code, value, meaning }, ...delay });
  const command = (c: Command): CommandRow => ({ command: c, ...delay });
  switch (code) {
    case 0: return command({ kind: "slide", direction: value < 0x8000 ? "up" : "down", rate: { unit: "register", value: Math.abs(signed(value, 16)) }, lasts: "note" });
    case 1: {
      // $FF wraps to a period of 0 calls, which turns after each call.
      const calls = x === 0xff ? 1 : x! + 1;
      return command({ kind: "vibrato", shape: { depth: { unit: "semitone", shift: y! & 15 }, callsPerDirection: calls, firstCalls: x === 0xff ? 1 : calls / 2, firstDirection: "up" }, lasts: "note" });
    }
    case 2: return command({ kind: "portamento", rate: { unit: "register", value }, lasts: "changed" });
    case 3: return x! >= 0x80 ? raw("stops the running slide, vibrato, portamento or arpeggio") : command({ kind: "chord", ref: { table: CHORD, position: y! }, calls: x! + 1 });
    case 4: return raw(f.fretSlide ? `slides ${y} semitones ${x! & 0x80 ? "down" : "up"}, one every ${(x! & 0x7f) + 1} calls` : "no effect");
    case 8: case 9:
      return command({ kind: "envelope", attack: x! >> 4, decay: x! & 15, sustain: y! >> 4, release: y! & 15, lasts: code === 8 ? "note" : "changed" });
    case 10: return command({ kind: "table", table: "filter", ref: { table: FILTER, position: y! } });
    case 11: return command({ kind: "table", table: "wave", ref: { table: WAVE, position: y! } });
    case 12: return f.tableCommands ? command({ kind: "table", table: "pulse", ref: { table: PULSE, position: y! } }) : raw("no effect");
    case 13: return f.tableCommands ? command({ kind: "tempo", scope: "all", cycle: tempoCycle(tempo, y!), ref: { table: TEMPO, position: y! } }) : raw("no effect");
    case 14: return f.tableCommands ? command({ kind: "volume", value: y! & 15 }) : raw("no effect");
    case 15: return raw("adds to the demo value of the player, without sound");
    default: return raw("no effect");
  }
}

/** The bytes of a command without a delay, or undefined when the driver has no such command. */
function commandBytes(c: Command, f: Features): number[] | undefined {
  const word = (type: number, value: number): number[] => [type, (value >> 8) & 255, value & 255];
  switch (c.kind) {
    case "slide": return c.rate?.unit === "register" ? word(0, (c.direction === "up" ? c.rate.value : 0x10000 - c.rate.value) & 0xffff) : undefined;
    case "portamento": return c.rate !== "immediate" && c.rate.unit === "register" ? word(2, clamped(c.rate.value, 0, 0xffff)) : undefined;
    case "vibrato": {
      const shape = c.shape;
      if (shape?.depth.unit !== "semitone" || shape.growth || shape.firstDirection !== "up") return undefined;
      const wraps = shape.callsPerDirection === 1 && shape.firstCalls === 1;
      return [1, wraps ? 0xff : clamped(shape.callsPerDirection - 1, 0, 0xfe), shape.depth.shift & 15];
    }
    case "chord": return c.ref ? [3, clamped((c.calls ?? 1) - 1, 0, 0x7f), c.ref.position & 255] : [3, 0x80, 0];
    case "envelope":
      return c.attack !== undefined && c.decay !== undefined && c.sustain !== undefined && c.release !== undefined
        ? [c.lasts === "changed" ? 9 : 8, ((c.attack & 15) << 4) | (c.decay & 15), ((c.sustain & 15) << 4) | (c.release & 15)] : undefined;
    case "table": {
      const type = c.table === "filter" ? 10 : c.table === "wave" ? 11 : c.table === "pulse" && f.tableCommands ? 12 : c.table === "tempo" && f.tableCommands ? 13 : undefined;
      return type !== undefined && c.ref && !c.relative ? [type, 0, c.ref.position & 255] : undefined;
    }
    case "tempo": return f.tableCommands && c.ref ? [13, 0, c.ref.position & 255] : undefined;
    case "volume": return f.tableCommands ? [14, 0, c.value & 15] : undefined;
    case "raw": return c.code >= 3 && c.code <= 15 ? word(c.code, c.value) : undefined;
    default: return undefined;
  }
}

/** A command that the player does nothing for: a row that only delays its note uses one. */
const nothing = (c: Command): boolean => c.kind === "raw" && c.value === 0 && c.code >= 5 && c.code <= 7;

/** The commands of a sequence event that names row `position` of the command table. */
function eventCommands({ command, delay }: CommandRow, position: number): Command[] {
  const entry = { table: COMMAND, position };
  if (delay === undefined) return [{ ...command, entry }];
  const delayed: Command = { kind: "delay", calls: delay, entry };
  return nothing(command) ? [delayed] : [{ ...command, entry }, delayed];
}

// --- instruments -------------------------------------------------------------------------------------------------------

/** An instrument without its name from its six bytes and the restart table (16 rows of attack/decay and sustain/release). */
function instrumentFields([ad, sr, flags, filter, pulse, wave]: readonly number[], restarts: ReadonlyArray<readonly number[]>, f: Features): Omit<Instrument, "id" | "name" | "origin"> {
  const hr = flags! & 0x80 ? flags! & f.restartMask : undefined;
  const envelope = hr === undefined ? null : restartEntry(restarts[hr] ?? [0, 0]);
  return {
    envelope: [ad! >> 4, ad! & 15, sr! >> 4, sr! & 15],
    start: { control: flags! & 0x10 ? 0x09 : 0x01, gate: true },
    gateLead: GATE_LEAD,
    restart: { gateOff: true, envelope: envelope?.kind === "restart" ? envelope.envelope : null, control: null },
    vibrato: { shape: null, delay: null },
    tables: {
      wave: { table: WAVE, position: wave! },
      pulse: { table: PULSE, position: pulse!, ...(f.pulseKeeps && flags! & 0x08 ? { reset: "instrument" as const } : {}) },
      ...(flags! & 0x40 ? { filter: { table: FILTER, position: filter! } } : {}),
      ...(hr === undefined ? {} : { restart: { table: RESTART, position: hr } }),
    },
    ...(f.filterFlag && flags! & 0x20 ? { routeFilter: true } : {}),
  };
}

// --- sequences and order lists -----------------------------------------------------------------------------------------

/** The bytes of the sequence at `at` up to and with its end marker, or undefined when it has none. */
function sequenceBytes(song: Sf2Song, at: number): Uint8Array | undefined {
  const limit = Math.min(0x10000, at + song.music.sequenceSize);
  for (let i = at; i < limit; i++) if (song.image[i] === SF2.SEQ_END) return song.image.slice(at, i + 1);
  return undefined;
}

/** One row for each tick of a sequence; `commands` gives the commands of a command number. */
function decodeRows(data: Uint8Array, id: number, commands: (n: number) => Command[]): Row[] {
  const rows: Row[] = [];
  let duration = 0;
  for (let i = 0; i < data.length;) {
    let v = data[i++]!;
    if (v === SF2.SEQ_END) return rows;
    const next = (): number => { if (i >= data.length) throw new InterchangeInputError(`sequence ${id} has no end marker (0x7F)`); return data[i++]!; };
    let command: number | undefined, instrument: number | undefined, tied = false;
    if (v >= 0xc0) { command = v & 0x3f; v = next(); }
    if (v >= 0xa0) { instrument = v & 0x1f; v = next(); }
    if (v >= 0x80) { duration = v & 0x0f; tied = v >= 0x90; v = next(); }
    if (v >= 0x80) throw new InterchangeInputError(`sequence ${id}: byte ${v.toString(16)} is not a note`);
    const note: Note = v === 0 ? { kind: "off" } : v === 0x7e ? { kind: "gate-on" } : { kind: "on", pitch: v, restart: !tied };
    rows.push({ note, ...(instrument === undefined ? {} : { instrument }), commands: command === undefined ? [] : commands(command) });
    for (let k = 0; k < duration; k++) rows.push({ note: { kind: "rest" }, commands: [] });
    if (rows.length > SF2.MAX_SEQUENCE_EVENTS) throw new InterchangeInputError(`sequence ${id} has more than ${SF2.MAX_SEQUENCE_EVENTS} events`);
  }
  throw new InterchangeInputError(`sequence ${id} has no end marker (0x7F)`);
}

/** The rows as they sound: a gate event that does not change the gate is a rest. */
function sounding(rows: readonly Row[]): Row[] {
  let gate: boolean | undefined;
  return rows.map((row) => {
    const { note } = row;
    if (note.kind === "on" && note.restart) gate = true;
    if (note.kind !== "off" && note.kind !== "gate-on") return row;
    const on = note.kind === "gate-on";
    const same = gate === on;
    gate = on;
    return same && row.instrument === undefined && !row.commands.length ? { ...row, note: { kind: "rest" } } : row;
  });
}

type List = Pick<Channel, "order" | "loop" | "end">;

/** The order list at `at`; `stops` says whether the driver stops at the byte $FE. */
function decodeList(image: Uint8Array, at: number, size: number, stops: boolean, id: string): List | undefined {
  const order: OrderEntry[] = [];
  /** Entry and part that the byte at each position starts. */
  const targets = new Map<number, { entry: number; from: "entry" | "pattern" }>();
  let transpose: number | undefined, start = -1;
  for (let i = 0; i < size && at + i < 0x10000; i++) {
    const v = image[at + i]!;
    if (v === 0xff) {
      const target = image[at + i + 1]!;
      const found = targets.get(target) ?? (target === i && transpose === undefined ? { entry: order.length, from: "entry" as const } : undefined);
      if (!found) throw new InterchangeInputError(`${id} loops to position ${target}, which does not hold an entry`);
      return { order, loop: found };
    }
    if (v === 0xfe && transpose === undefined) return stops ? { order, loop: null, end: "song" } : undefined;
    // The player takes one transposition byte before a sequence number.
    if (v >= 0x80 && transpose === undefined) { transpose = v - 0xa0; start = i; continue; }
    if (v >= 0x80) throw new InterchangeInputError(`${id} has two transposition bytes before a sequence`);
    if (transpose === undefined) targets.set(i, { entry: order.length, from: "entry" });
    else { targets.set(start, { entry: order.length, from: "entry" }); targets.set(i, { entry: order.length, from: "pattern" }); }
    order.push({ pattern: v, ...(transpose === undefined ? {} : { transpose }), repeat: 1 });
    transpose = undefined;
  }
  throw new InterchangeInputError(`${id} has no end marker`);
}

function encodeList(channel: Channel, stops: boolean): number[] {
  const out: number[] = [];
  const positions: Array<{ entry: number; pattern: number }> = [];
  const transposed = (value: number): number => 0xa0 + clamped(value, -32, 31);
  let loopAt = 0, expanded = 0;
  channel.order.forEach((entry, i) => {
    for (let k = 0; k < Math.max(1, entry.repeat); k++, expanded++) {
      const first = out.length;
      if (entry.transpose !== undefined) out.push(transposed(entry.transpose));
      if (channel.loop?.entry === i && k === 0) positions[0] = { entry: first, pattern: out.length };
      out.push(entry.pattern);
    }
  });
  if (positions[0]) loopAt = channel.loop!.from === "pattern" ? positions[0].pattern : positions[0].entry;
  else if (channel.loop) loopAt = out.length;
  if (channel.loop) out.push(0xff, loopAt & 255);
  else if (stops) out.push(0xfe);
  else out.push(0xff, 0);
  return out;
}

// --- auxiliary data ----------------------------------------------------------------------------------------------------

type AuxBlock = { type: number; version: number; data: number[] };
type Texts = Array<{ table: number; layers: string[][] }>;

/** The blocks of the auxiliary data, with the end block, and the number of bytes they take. */
function auxBlocks(bytes: ArrayLike<number>): { blocks: AuxBlock[]; length: number } {
  const blocks: AuxBlock[] = [];
  let p = 0;
  while (p + 5 <= bytes.length) {
    const type = bytes[p]!, version = bytes[p + 1]! | (bytes[p + 2]! << 8), size = bytes[p + 3]! | (bytes[p + 4]! << 8);
    const data = Array.from({ length: Math.min(size, bytes.length - p - 5) }, (_, i) => bytes[p + 5 + i]!);
    blocks.push({ type, version, data });
    p += 5 + size;
    if (type === AUX.end) break;
  }
  return { blocks, length: Math.min(p, bytes.length) };
}

const auxBytes = (blocks: readonly AuxBlock[]): number[] =>
  blocks.flatMap(({ type, version, data }) => [type, version & 255, version >> 8, data.length & 255, data.length >> 8, ...data]);

function reader(data: readonly number[]) {
  let p = 0;
  const u8 = (): number => data[p++] ?? 0;
  const u16 = (): number => u8() | (u8() << 8);
  return { u8, u16, text: (): string => String.fromCharCode(...Array.from({ length: u8() }, u8)) };
}
const textBytes = (s: string): number[] => { const bytes = Array.from(s.slice(0, 255), (c) => (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 63)); return [bytes.length, ...bytes]; };
const wordBytes = (v: number): number[] => [v & 255, (v >> 8) & 255];

function tableTexts(block: AuxBlock | undefined): Texts {
  if (!block) return [];
  const { u8, u16, text } = reader(block.data);
  return Array.from({ length: u8() }, () => {
    const table = u16() + u16() * 0x10000;
    const layers = block.version === 1 ? 1 : u16();
    return { table, layers: Array.from({ length: layers }, () => Array.from({ length: u16() }, text)) };
  });
}

const tableTextData = (texts: Texts, version: number): number[] => [texts.length, ...texts.flatMap(({ table, layers }) => [
  ...wordBytes(table), ...wordBytes(table >>> 16), ...(version === 1 ? [] : wordBytes(layers.length)),
  ...(version === 1 ? layers.slice(0, 1) : layers).flatMap((strings) => [...wordBytes(strings.length), ...strings.flatMap(textBytes)]),
])];

interface Songs { count: number; selected: number; names: string[] | undefined }

function songsOf(block: AuxBlock | undefined): Songs {
  if (!block) return { count: 1, selected: 0, names: undefined };
  const { u8, text } = reader(block.data);
  const count = u8() || 1, selected = u8();
  return { count, selected, names: block.version === 1 ? undefined : Array.from({ length: count }, text) };
}

/** The auxiliary data of a song image, or nothing when the file has none. */
function auxOf(song: Sf2Song): { at: number; bytes: Uint8Array; blocks: AuxBlock[] } | undefined {
  if (song.loadAddress > AUX_POINTER || song.end < AUX_POINTER + 2) return undefined;
  const at = song.image[AUX_POINTER]! | (song.image[AUX_POINTER + 1]! << 8);
  if (at <= song.loadAddress || at >= song.end) return undefined;
  const { blocks, length } = auxBlocks(song.image.subarray(at, song.end));
  return { at, bytes: song.image.slice(at, at + length), blocks };
}

// --- reader ------------------------------------------------------------------------------------------------------------

const tableBytes = (song: Sf2Song, table: Sf2Table, columns: number): number[][] =>
  Array.from({ length: table.rows }, (_, r) => Array.from({ length: columns }, (_, c) => cell(song, table, r, c)));

/** The place of the order list of track `t` of song `s`. */
const listAddress = (song: Sf2Song, s: number, t: number): number => song.music.orderList1 + (s * song.music.tracks + t) * song.music.orderListSize;

/**
 * The song as a tracker project, or undefined for a file that this reader does not cover: a driver other than 11.00 to
 * 11.05, order list pointers that the editor does not write, or a list that stops the song in a driver without that.
 */
export function readSf2Project(bytes: Uint8Array): TrackerProject | undefined {
  const song = parseSf2(bytes);
  const f = features(song);
  if (!f) return undefined;
  requireDriver11Layout(song);
  const { music, image } = song;
  const aux = auxOf(song);
  const block = (type: number): AuxBlock | undefined => aux?.blocks.find((b) => b.type === type);
  const songs = songsOf(block(AUX.songs));
  if (songs.count > MAX_SONGS || listAddress(song, songs.count, 0) > 0x10000) return undefined;
  if (songs.count === 1 && Array.from({ length: music.tracks }, (_, t) => (image[music.orderListPointersLow + t]! | (image[music.orderListPointersHigh + t]! << 8)) !== listAddress(song, 0, t)).includes(true)) return undefined;

  /** The image without what the model holds. */
  const rest = image.slice();
  const clear = (at: number, length: number): void => { rest.fill(0, at, Math.min(0x10000, at + length)); };
  if (aux) clear(aux.at, aux.bytes.length);

  const cells = Object.fromEntries(KINDS.map((kind) => {
    const table = tableOf(song, TABLE_ID[kind])!;
    clear(table.address, table.rows * table.columns);
    return [kind, tableBytes(song, table, COLUMNS[kind])];
  })) as Record<Kind, number[][]>;
  const tempo = cells.tempo.map((row) => row[0]!);
  const commandRows = cells.command.map((row) => commandRow(row, tempo, f));
  const tables: Table[] = KINDS.map((kind, id) => ({
    id, kind,
    entries: kind === "command"
      ? commandRows.map(({ command, delay }): TableEntry => ({ kind: "command", command, ...(delay === undefined ? {} : { delay }) }))
      : cells[kind].map((row, r) => decodeEntry(kind, row, r, f)),
    origin: { id: `${kind} table`, bytes: Uint8Array.from(cells[kind].flat()) },
  }));

  const extras: Extra[] = [];
  const init = tableOf(song, SF2.TABLE.Init)!;
  clear(init.address, init.rows * init.columns);
  let unsupported = false;
  const subtunes = Array.from({ length: songs.count }, (_, s) => {
    extras.push({ kind: "volume-and-filter-mode", element: `subtune ${s + 1}`, subtune: s, bytes: Uint8Array.of(cell(song, init, s, 1)) });
    const name = songs.names?.[s];
    if (name) extras.push({ kind: "song-name", element: `subtune ${s + 1}`, subtune: s, bytes: Uint8Array.from(name, (c) => c.charCodeAt(0)) });
    return {
      tempo: { cycle: tempoCycle(tempo, cell(song, init, s, 0)) },
      channels: Array.from({ length: music.tracks }, (_, t): Channel => {
        const id = `order list ${s + 1}.${t + 1}`, at = listAddress(song, s, t);
        const list = decodeList(image, at, music.orderListSize, f.stop, id);
        if (!list) { unsupported = true; return { order: [], loop: null }; }
        let used = 0;
        while (used < music.orderListSize && image[at + used]! < 0xfe) used++;
        used = Math.min(music.orderListSize, used + (image[at + used] === 0xff ? 2 : 1));
        clear(at, used);
        return { ...list, origin: { id, bytes: image.slice(at, at + used) } };
      }),
    };
  });
  if (unsupported) return undefined;
  extras.push({ kind: "tempo-start", element: "song", bytes: Uint8Array.from(Array.from({ length: songs.count }, (_, s) => cell(song, init, s, 0))) });
  extras.push({ kind: "unused-init-rows", element: "song", bytes: Uint8Array.from(tableBytes(song, init, 2).slice(songs.count).flat()) });

  const named = new Set(subtunes.flatMap((s) => s.channels.flatMap((c) => c.order.map((e) => e.pattern))));
  const patterns: Pattern[] = [];
  for (let id = 0; id < music.sequenceCount; id++) {
    const at = sequenceAddress(song, id);
    const data = sequenceBytes(song, at);
    // A slot that nothing plays and that the file does not reach, or that the auxiliary data covers, holds no sequence.
    if (!named.has(id) && (at >= song.end || !data || equal(Array.from(data), BLANK_SEQUENCE) || (aux !== undefined && at + data.length > aux.at && at >= aux.at))) continue;
    if (!data || at < 0x100) throw new InterchangeInputError(`sequence ${id} has no end marker (0x7F)`);
    clear(at, data.length);
    patterns.push({ id, rows: decodeRows(data, id, (n) => eventCommands(commandRows[n]!, n)), origin: { id: `pattern ${id}`, bytes: data } });
  }

  const instrumentTable = tableOf(song, SF2.TABLE.Instruments)!;
  const instrumentCells = tableBytes(song, instrumentTable, 6);
  clear(instrumentTable.address, instrumentTable.rows * instrumentTable.columns);
  const names = tableTexts(block(AUX.tableText)).find((t) => t.table === instrumentTable.id)?.layers[0] ?? [];
  const used = new Set(patterns.flatMap((p) => p.rows.flatMap((r) => (r.instrument === undefined ? [] : [r.instrument]))));
  const instruments = instrumentCells.flatMap((row, id): Instrument[] => {
    const name = names[id] ?? "";
    // Instrument 0 plays before a row names one.
    if (id && !used.has(id) && row.every((v) => !v) && !name) return [];
    return [{ id, name: { text: name }, ...instrumentFields(row, cells.restart, f), origin: { id: `instrument ${id}`, bytes: Uint8Array.from(row) } }];
  });

  extras.push({ kind: "driver", element: "song", bytes: writeSf2({ ...song, image: rest }) });
  if (aux) extras.push({ kind: "auxiliary-data", element: "song", bytes: aux.bytes });

  const hardware = block(AUX.hardware);
  const chips = Math.ceil(music.tracks / 3);
  return {
    source: { format: "sf2", version: `${song.driver.major}.${String(song.driver.minor).padStart(2, "0")}.${song.driver.revision}`, driver: song.driver.name },
    texts: { title: { text: "" }, author: { text: "" }, copyright: { text: "" } },
    ...(hardware ? { clock: hardware.data[1] === 1 ? "NTSC" as const : "PAL" as const, sidModels: Array.from({ length: chips }, () => (hardware.data[0] === 0 ? "6581" as const : "8580" as const)) } : {}),
    sids: chips,
    callsPerFrame: 1,
    advance: { ...CAPABILITIES.clocks.advance },
    rules: { ...CAPABILITIES.clocks.rules },
    subtunes, patterns, instruments, tables, extras,
  };
}

// --- writer ------------------------------------------------------------------------------------------------------------

export interface Sf2ProjectOutput { bytes: Uint8Array; classifications: Classified[] }

/** What the music loses when a command is left out. */
const LEFT_OUT: Record<string, string> = {
  slide: "the pitch does not slide", portamento: "the pitch does not glide to the note", vibrato: "the note has no vibrato",
  envelope: "the envelope keeps its values", waveform: "the waveform does not change", table: "the table does not start", filter: "the filter does not change",
  volume: "the volume does not change", tempo: "the speed does not change", delay: "the note is not delayed", detune: "the note is not detuned",
  chord: "the chord does not play", pulse: "the pulse width does not change", raw: "the command does not act",
};

const unsupportedCommand = (element: string, command: Command, why: string): Classified => ({
  element, classification: "UNSUPPORTED", code: LossCode.COMMAND_DROPPED,
  effect: `the ${command.kind} command of ${element} is left out, so ${LEFT_OUT[command.kind] ?? "it does not act"}: ${why}.`,
});

interface Template { song: Sf2Song; f: Features; own: boolean }

/** The driver that the file is written with: `--driver`, else the one of the source song. */
function template(project: TrackerProject, driver: Uint8Array | undefined): Template {
  const stored = project.source.format === "sf2" ? project.extras.find((e) => e.kind === "driver")?.bytes : undefined;
  const bytes = driver ?? stored;
  if (!bytes) throw new InterchangeInputError("writing SID Factory II needs a driver: pass --driver <file> (an .sf2 file or a driver file such as sf2driver11_05.prg; SIDSource does not ship the driver)");
  const song = parseSf2(bytes);
  const f = features(song);
  if (!f) throw new InterchangeInputError(`the driver ${song.driver.major}.${String(song.driver.minor).padStart(2, "0")} is not supported: a whole project is written with the drivers 11.00 to 11.05`);
  requireDriver11Layout(song);
  return { song, f, own: !driver };
}

export function writeSf2Project(source: TrackerProject, options: { driver?: Uint8Array } = {}): Sf2ProjectOutput {
  const problems = projectProblems(source);
  if (problems.length) throw new InterchangeInputError(`the tracker project is not consistent: ${problems.slice(0, 3).join("; ")}`);
  const { song, f, own } = template(source, options.driver);
  const { music, image } = song;
  const tracks = music.tracks, songs = source.subtunes.length;
  if (!songs || songs > MAX_SONGS) throw new InterchangeInputError(`a SID Factory II file holds 1 to ${MAX_SONGS} songs`);
  const channels = source.subtunes[0]!.channels.length;
  if (source.subtunes.some((s) => s.channels.length !== tracks)) throw new InterchangeInputError(`the driver plays ${tracks} tracks; the song has ${channels}`);
  const out: Classified[] = [];
  const { project, parts } = splitPatterns(source, SF2.MAX_SEQUENCE_EVENTS);
  const same = source.source.format === "sf2";

  const sourceAux = same ? source.extras.find((e) => e.kind === "auxiliary-data")?.bytes : undefined;
  const oldAux = auxOf(song);
  if (oldAux) image.fill(0, oldAux.at, oldAux.at + oldAux.bytes.length);

  const originOf = (table: Table | undefined): Uint8Array | undefined => (same ? table?.origin?.bytes : undefined);
  const tableFor = (kind: Kind): Table | undefined => {
    const found = project.tables.filter((t) => t.kind === kind);
    if (found.length > 1) throw new InterchangeInputError(`a SID Factory II song has one ${kind} table`);
    return found[0];
  };
  /** The rows of each table as written. */
  const cells = Object.fromEntries(KINDS.map((kind) => [kind, [] as number[][]])) as Record<Kind, number[][]>;
  for (const kind of KINDS) {
    const at = tableOf(song, TABLE_ID[kind])!;
    const entries = tableFor(kind)?.entries ?? [];
    // The restart table of 11.05 has 8 rows; a blank row past them is not a loss.
    const lost = entries.slice(at.rows).some((e) => !(e.kind === "restart" && e.envelope.every((v) => !v)));
    if (lost) out.push({ element: `${kind} table rows past ${at.rows}`, classification: "UNSUPPORTED", code: LossCode.INSTRUMENT_SIMPLIFIED, effect: `the ${kind} table of the driver holds ${at.rows} rows; the rows past them are not written.` });
    cells[kind] = Array.from({ length: at.rows }, () => new Array<number>(COLUMNS[kind]).fill(0));
  }
  const originRow = (kind: Kind, r: number): Uint8Array | undefined => {
    const origin = originOf(tableFor(kind));
    return origin && origin.length >= (r + 1) * COLUMNS[kind] ? origin.subarray(r * COLUMNS[kind], (r + 1) * COLUMNS[kind]) : undefined;
  };
  for (const kind of KINDS) {
    if (kind === "command") continue;
    (tableFor(kind)?.entries ?? []).slice(0, cells[kind].length).forEach((entry, r) => {
      cells[kind][r] = preserved(encodeEntry(kind, entry, r, f), originRow(kind, r), (bytes) => decodeEntry(kind, bytes, r, f));
    });
  }
  const tempo = cells.tempo.map((row) => row[0]!);

  (tableFor("command")?.entries ?? []).slice(0, cells.command.length).forEach((entry, r) => {
    const stored = entry.kind === "raw" ? entry.meaning : entry;
    if (stored.kind !== "command") return;
    const element = `command table row ${r}`;
    const bytes = commandBytes(stored.command, f);
    if (!bytes) { out.push(unsupportedCommand(element, stored.command, "the driver has no such command")); return; }
    if (stored.delay !== undefined) {
      if (f.delay && stored.delay >= 1 && stored.delay < 16) bytes[0]! |= stored.delay << 4;
      else out.push(unsupportedCommand(element, { kind: "delay", calls: stored.delay }, "the driver delays by 0 to 15 calls from 11.04 on"));
    }
    cells.command[r] = preserved(bytes, originRow("command", r), (b) => commandRow(b, tempo, f));
  });

  // A command of a row is a row of the command table: the one it names, an equal one, or a free one.
  const taken = new Set(project.patterns.flatMap((q) => q.rows.flatMap((r) => r.commands.flatMap((c) => (c.entry ? [c.entry.position] : [])))));
  const value = ({ entry: _entry, ...rest }: Command): unknown => rest;
  const commandFor = (commands: readonly Command[], element: string): number | undefined => {
    const delay = commands.find((c) => c.kind === "delay");
    const main: Command[] = [];
    for (const c of commands) {
      if (c === delay) continue;
      if (!commandBytes(c, f)) out.push(unsupportedCommand(element, c, "the driver has no such command"));
      else if (main.length) out.push(unsupportedCommand(element, c, "a SID Factory II row holds one command"));
      else main.push(c);
    }
    let calls = delay?.kind === "delay" ? delay.calls : 0;
    if (delay && !(f.delay && calls >= 1 && calls < 16)) { out.push(unsupportedCommand(element, delay, "the driver delays by 0 to 15 calls from 11.04 on")); calls = 0; }
    if (!main.length && !calls) return undefined;
    const bytes = main.length ? commandBytes(main[0]!, f)! : [5, 0, 0];
    bytes[0]! |= calls << 4;
    const wanted = commandRow(bytes, tempo, f);
    const equals = (r: number): boolean => {
      const row = commandRow(cells.command[r]!, tempo, f);
      return equal(value(row.command), value(wanted.command)) && row.delay === wanted.delay;
    };
    const named = (main[0] ?? delay)?.entry?.position;
    if (named !== undefined && named < cells.command.length && equals(named)) return named;
    let row = cells.command.findIndex((_, r) => equals(r));
    if (row < 0) {
      row = cells.command.findIndex((b, r) => !taken.has(r) && b.every((v) => !v));
      if (row < 0) { for (const c of commands) out.push(unsupportedCommand(element, c, "the command table has no free row")); return undefined; }
      cells.command[row] = bytes;
      taken.add(row);
    }
    return row;
  };

  // Sequences.
  const sequences = new Map<number, Uint8Array>();
  for (const pattern of project.patterns) {
    if (pattern.id < 0 || pattern.id >= music.sequenceCount) throw new InterchangeInputError(`the driver has the sequences 0 to ${music.sequenceCount - 1}, not ${pattern.id}`);
    let gate = false;
    const events = pattern.rows.map((row, r): Sf2Event => {
      const element = `pattern ${pattern.id} row ${r}`;
      const command = row.commands.length ? commandFor(row.commands, element) : undefined;
      const { note } = row;
      let byte = gate ? 0x7e : 0, tied = false;
      if (note.kind === "on") {
        byte = clamped(note.pitch, 1, 0x6f);
        if (byte !== note.pitch) out.push({ element: `${element} pitch`, classification: "APPROXIMATE", code: LossCode.PITCH_OCTAVE, effect: `the note of ${element} is outside the range of the driver and sounds at another pitch.` });
        tied = !note.restart;
        gate = true;
      } else if (note.kind === "off") { byte = 0; gate = false; } else if (note.kind === "gate-on") { byte = 0x7e; gate = true; }
      else if (note.kind === "raw") byte = note.value & 0x7f;
      return { instrument: row.instrument ?? 0x80, command: command ?? 0x80, note: byte, tied };
    });
    // A row with an instrument or a command is an event, so a rest before it ends the duration there.
    const bytes = packSequence(events);
    const origin = same ? pattern.origin?.bytes : undefined;
    const kept = origin && equal(decodeRows(origin, pattern.id, (n) => eventCommands(commandRow(cells.command[n]!, tempo, f), n)), pattern.rows);
    const stored = kept ? origin : bytes;
    if (stored.length > music.sequenceSize) throw new InterchangeInputError(`pattern ${pattern.id} takes ${stored.length} bytes; a sequence of the driver holds ${music.sequenceSize}`);
    sequences.set(pattern.id, stored);
  }

  // Order lists.
  const lists = source.subtunes.map((_, s) => project.subtunes[s]!.channels.map((channel, t) => {
    const id = `order list ${s + 1}.${t + 1}`;
    for (const entry of [...channel.order, channel.tail]) for (const c of entry?.commands ?? []) out.push(unsupportedCommand(id, c, "a SID Factory II order list holds no commands"));
    const { origin, ...model } = channel;
    if (same && origin) {
      const read = decodeList(origin.bytes, 0, origin.bytes.length, f.stop, id);
      if (read && equal(read, model)) return Array.from(origin.bytes);
    }
    const bytes = encodeList(channel, f.stop);
    if (bytes.length > music.orderListSize) throw new InterchangeInputError(`${id} takes ${bytes.length} bytes; the driver holds ${music.orderListSize}`);
    return bytes;
  }));

  // The layout: the lists of all songs, then the sequences. The editor's layout stays while the lists fit before it.
  let { sequence0 } = music;
  // A driver file points no sequence anywhere, so its slots are laid out as the editor does.
    const listsEnd = music.orderList1 + songs * tracks * music.orderListSize;
  if (!own || listsEnd > sequence0) sequence0 = listsEnd;
  const moved = sequence0 !== music.sequence0;
  const relaid = moved || !own;
  const sequenceAt = (n: number): number => (relaid ? sequence0 + n * music.sequenceSize : sequenceAddress(song, n));
  if (moved) image.fill(0, Math.min(listsEnd, music.sequence0));
  const highest = Math.max(0, ...sequences.keys());
  // A driver file holds no sequences; the slots before the last one are blank.
  if (relaid) for (let n = 0; n < highest; n++) if (!sequences.has(n)) sequences.set(n, Uint8Array.from(BLANK_SEQUENCE));
  let needed = listsEnd;
  for (const [n, bytes] of sequences) {
    const at = sequenceAt(n);
    if (at + bytes.length > 0x10000) throw new InterchangeInputError("the sequences do not fit in memory");
    image.set(bytes, at);
    needed = Math.max(needed, at + bytes.length);
  }
  if (relaid) {
    for (let n = 0; n < music.sequenceCount; n++) {
      const at = (sequence0 + n * music.sequenceSize) & 0xffff;
      image[music.sequencePointersLow + n] = at & 255;
      image[music.sequencePointersHigh + n] = at >> 8;
    }
    image[music.fieldAddresses.sequence0] = sequence0 & 255;
    image[music.fieldAddresses.sequence0 + 1] = sequence0 >> 8;
  }

  // Tables, instruments and the init rows.
  const names: string[] = [];
  const instrumentTable = tableOf(song, SF2.TABLE.Instruments)!;
  const instrumentCells = Array.from({ length: instrumentTable.rows }, () => new Array<number>(6).fill(0));
  const taken6 = new Set(project.instruments.flatMap((i) => (i.tables.restart ? [i.tables.restart.position] : [])));
  for (const instrument of project.instruments) {
    const element = `instrument ${instrument.id}`;
    if (!(instrument.id >= 0 && instrument.id < instrumentTable.rows)) throw new InterchangeInputError(`the driver has the instruments 0 to ${instrumentTable.rows - 1}, not ${instrument.id}`);
    const { envelope, tables, restart, start } = instrument;
    let hr: number | undefined;
    if (Array.isArray(restart?.envelope)) {
      const bytes = encodeEntry("restart", { kind: "restart", envelope: restart.envelope }, 0, f);
      const holds = (r: number): boolean => equal(cells.restart[r], bytes);
      hr = tables.restart && tables.restart.position <= f.restartMask && holds(tables.restart.position) ? tables.restart.position : cells.restart.findIndex((_, r) => holds(r));
      if (hr < 0) {
        hr = cells.restart.findIndex((b, r) => !taken6.has(r) && b.every((v) => !v));
        if (hr < 0) hr = 0;
        else { cells.restart[hr] = bytes; taken6.add(hr); }
      }
    }
    const flags = (hr === undefined ? 0 : 0x80 | hr) | (tables.filter ? 0x40 : 0) | (start.control === 0x09 ? 0x10 : 0)
      | (instrument.routeFilter && f.filterFlag ? 0x20 : 0) | (tables.pulse?.reset === "instrument" && f.pulseKeeps ? 0x08 : 0);
    const bytes = [
      ((envelope[0] & 15) << 4) | (envelope[1] & 15), ((envelope[2] & 15) << 4) | (envelope[3] & 15), flags,
      (tables.filter?.position ?? 0) & 255, (tables.pulse?.position ?? 0) & 255, (tables.wave?.position ?? 0) & 255,
    ];
    const origin = same ? instrument.origin?.bytes : undefined;
    instrumentCells[instrument.id] = preserved(bytes, origin, (b) => instrumentFields(b, cells.restart, f));
    names[instrument.id] = instrument.name.text;
  }

  for (const kind of KINDS) {
    const at = tableOf(song, TABLE_ID[kind])!;
    image.fill(0, at.address, at.address + at.rows * at.columns);
    cells[kind].forEach((row, r) => row.forEach((v, c) => setCell(song, at, r, c, v)));
  }
  image.fill(0, instrumentTable.address, instrumentTable.address + instrumentTable.rows * instrumentTable.columns);
  instrumentCells.forEach((row, r) => row.forEach((v, c) => setCell(song, instrumentTable, r, c, v)));

  const extra = (kind: string, subtune?: number): Uint8Array | undefined => (same ? source.extras.find((e) => e.kind === kind && e.subtune === subtune)?.bytes : undefined);
  const init = tableOf(song, SF2.TABLE.Init)!;
  const starts = extra("tempo-start");
  const freeInit = extra("unused-init-rows");
  if (own) image.fill(0, init.address, init.address + init.rows * init.columns);
  // They keep their rows; a row that a new song needs is taken.
  if (freeInit) Array.from(freeInit).forEach((v, i) => { const r = init.rows - freeInit.length / 2 + Math.floor(i / 2); if (r >= songs) setCell(song, init, r, i % 2, v); });
  project.subtunes.forEach((subtune, s) => {
    const { cycle } = subtune.tempo;
    const starting = (at: number): boolean => equal(tempoCycle(tempo, at), cycle);
    let at = starts && s < starts.length && starting(starts[s]!) ? starts[s]! : tempo.findIndex((v, r) => v !== 0x7f && starting(r));
    if (at < 0) {
      // A free run of the tempo table takes the program.
      const bytes = [...cycle.map((calls) => clamped(calls - 1, 0, 0x7e)), 0x7f];
      at = tempo.findIndex((_, r) => r > 0 && r + bytes.length <= tempo.length && tempo.slice(r - 1, r + bytes.length).every((v) => v === 0));
      if (at < 0) at = 0;
      bytes.forEach((v, i) => { tempo[at + i] = v; setCell(song, tableOf(song, SF2.TABLE.Tempo)!, at + i, 0, v); });
    }
    setCell(song, init, s, 0, at);
    setCell(song, init, s, 1, extra("volume-and-filter-mode", s)?.[0] ?? 0x0f);
  });

  // The order lists and the pointers to the lists of the selected song.
  image.fill(0, music.orderList1, listsEnd);
  lists.forEach((channelsOf, s) => channelsOf.forEach((bytes, t) => image.set(bytes, listAddress(song, s, t))));

  // Auxiliary data: the blocks of the source with the names and songs of the project.
  const blocks = sourceAux ? auxBlocks(sourceAux).blocks : oldAux?.blocks ?? [{ type: AUX.end, version: 0, data: [] }];
  const block = (type: number): AuxBlock | undefined => blocks.find((b) => b.type === type);
  const add = (entry: AuxBlock): void => { blocks.splice(Math.max(0, blocks.findIndex((b) => b.type === AUX.end)), 0, entry); };
  const stored = songsOf(block(AUX.songs));
  const selected = stored.selected < songs ? stored.selected : 0;
  for (let t = 0; t < tracks; t++) {
    const at = listAddress(song, selected, t);
    image[music.orderListPointersLow + t] = at & 255;
    image[music.orderListPointersHigh + t] = at >> 8;
  }
  const songNames = Array.from({ length: songs }, (_, s) => (same ? String.fromCharCode(...(extra("song-name", s) ?? [])) : ""));
  if (stored.count !== songs || stored.selected !== selected || songNames.some((name, s) => name !== (stored.names?.[s] ?? ""))) {
    const data = [songs, selected, ...songNames.flatMap(textBytes)];
    const found = block(AUX.songs);
    if (found) { found.version = 2; found.data = data; } else add({ type: AUX.songs, version: 2, data });
  }
  const textsBlock = block(AUX.tableText);
  const texts = tableTexts(textsBlock);
  let entry = texts.find((t) => t.table === instrumentTable.id);
  const before = entry?.layers[0] ?? [];
  if (names.some((name, i) => (name ?? "") !== (before[i] ?? "")) || before.some((name, i) => name && !project.instruments.some((x) => x.id === i))) {
    if (!entry) { entry = { table: instrumentTable.id, layers: [[]] }; texts.push(entry); }
    const length = Math.max(before.length, names.length);
    entry.layers[0] = Array.from({ length }, (_, i) => names[i] ?? "");
    const version = textsBlock?.version ?? 2;
    const data = tableTextData(texts, version);
    if (textsBlock) textsBlock.data = data; else add({ type: AUX.tableText, version, data });
  }
  if (source.clock !== undefined || source.sidModels !== undefined) {
    const found = block(AUX.hardware);
    const data = [source.sidModels?.[0] === "6581" ? 0 : 1, source.clock === "NTSC" ? 1 : 0];
    if (!found) add({ type: AUX.hardware, version: 1, data });
    else { if (source.sidModels !== undefined) found.data[0] = data[0]!; if (source.clock !== undefined) found.data[1] = data[1]!; }
  }

  let end = Math.max(relaid ? needed : song.end, needed, AUX_POINTER + 2);
  if (sourceAux || oldAux || blocks.length > 1) {
    const bytes = auxBytes(blocks);
    // The auxiliary data follows the last byte of the sequences, or stays where it was while that is free.
    const at = oldAux && !relaid && oldAux.at >= needed ? oldAux.at : needed;
    if (at + bytes.length > 0x10000) throw new InterchangeInputError("the auxiliary data does not fit in memory");
    image.set(bytes, at);
    image[AUX_POINTER] = at & 255;
    image[AUX_POINTER + 1] = at >> 8;
    end = at + bytes.length;
  } else {
    image[AUX_POINTER] = 0;
    image[AUX_POINTER + 1] = 0;
  }
  const bytes = writeSf2({ ...song, end });
  return { bytes, classifications: [...classify(source, project, parts, bytes, new Set(out.map((c) => c.element))), ...out] };
}

// --- classification ----------------------------------------------------------------------------------------------------

/** An element without what a file does not have to keep: the source bytes and the shared table row of a command. */
function musical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(musical);
  if (!value || typeof value !== "object" || ArrayBuffer.isView(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key, v]) => v !== undefined && key !== "origin" && key !== "implicit" && key !== "entry").map(([key, v]) => [key, musical(v)]));
}

/** The driver without the header fields and pointers that the writer moves with the data. */
function driverCode(bytes: Uint8Array): Uint8Array {
  const song = parseSf2(bytes);
  const { music } = song;
  const image = song.image.slice(0, Math.min(tableOf(song, SF2.TABLE.Init)!.address, 0x10000));
  image.fill(0, AUX_POINTER, AUX_POINTER + 2);
  for (const at of [music.sequencePointersLow, music.sequencePointersHigh]) if (at < image.length) image.fill(0, at, at + music.sequenceCount);
  for (const at of [music.orderListPointersLow, music.orderListPointersHigh]) if (at < image.length) image.fill(0, at, at + music.tracks);
  image.fill(0, music.fieldAddresses.sequence0, music.fieldAddresses.sequence0 + 2);
  return image.subarray(song.loadAddress);
}

/** The auxiliary data without the instrument names, the songs and the hardware, which the model holds or derives. */
function otherAux(bytes: Uint8Array | undefined, instruments: number): unknown {
  if (!bytes) return [];
  const { blocks } = auxBlocks(bytes);
  return blocks.flatMap((b): unknown[] => {
    if (b.type === AUX.end || b.type === AUX.hardware) return [];
    if (b.type === AUX.songs) return [];
    if (b.type !== AUX.tableText) return [[b.type, b.data]];
    return tableTexts(b).flatMap((t) => t.layers.flatMap((strings, layer) => ((t.table === instruments && layer === 0) || !strings.some((s) => s) ? [] : [["text", t.table, layer, strings]])));
  });
}

/** What became of each source element, from the written file read with the reader of this format. */
function classify(source: TrackerProject, placed: TrackerProject, parts: Map<number, number[]>, bytes: Uint8Array, leftOut: Set<string>): Classified[] {
  const written = readSf2Project(bytes)!;
  const out: Classified[] = [];

  for (const table of source.tables) {
    const actual = written.tables.find((t) => t.kind === table.kind);
    if (!actual) {
      out.push({ element: `${table.kind} table`, classification: "UNSUPPORTED", code: LossCode.COMMAND_DROPPED, effect: `the ${table.kind} table is not written: SID Factory II has no such table.` });
      continue;
    }
    // Rows that were left out have their own entry; rows added for commands lie on free ones.
    const blank = (e: TableEntry): boolean => (table.kind === "command" ? e.kind === "command" && equal(musical(e.command), musical(commandRow([0, 0, 0], [], { delay: false } as Features).command))
      : table.kind === "restart" ? e.kind === "restart" && e.envelope.every((v) => !v) : table.kind === "tempo" && e.kind === "tempo" && e.calls === 1);
    const expected = table.entries.slice(0, actual.entries.length);
    const rows = actual.entries.slice(0, expected.length).map((e, r) => (blank(expected[r]!) || (table.kind === "command" && leftOut.has(`command table row ${r}`)) ? expected[r]! : e));
    out.push(compared(`${table.kind} table`, musical(expected), musical(rows), { code: LossCode.COMMAND_DROPPED }));
  }

  const placedOf = new Map(placed.patterns.map((p) => [p.id, p]));
  const writtenOf = new Map(written.patterns.map((p) => [p.id, p]));
  for (const pattern of source.patterns) {
    const ids = parts.get(pattern.id) ?? [pattern.id];
    const rows = ids.flatMap((id) => placedOf.get(id)!.rows);
    // A pattern that is blank and that nothing plays is free space in the file.
    const actual = ids.flatMap((id) => writtenOf.get(id)?.rows ?? (equal(musical(sounding(rows)), [{ note: { kind: "off" }, commands: [] }]) ? rows : []));
    // A command that was left out has its own entry.
    const kept = rows.map((row, r) => (leftOut.has(`pattern ${pattern.id} row ${r}`) ? { ...row, commands: actual[r]?.commands ?? [] } : row));
    out.push(compared(`pattern ${pattern.id}`, musical({ name: pattern.name, rows: sounding(kept) }), musical({ rows: sounding(actual) }), { moved: ids.length > 1, code: LossCode.COMMAND_DROPPED }));
  }

  const instruments = new Map(written.instruments.map((i) => [i.id, i]));
  for (const instrument of source.instruments) {
    const { name, ...rest } = instrument;
    const found = instruments.get(instrument.id);
    const actual = found ? { ...found, name: found.name.text } : { id: instrument.id, name: "" };
    out.push(compared(`instrument ${instrument.id}`, musical({ ...rest, name: name.text }), musical(actual), { code: LossCode.INSTRUMENT_SIMPLIFIED }));
  }

  source.subtunes.forEach((subtune, s) => {
    subtune.channels.forEach((channel, v) => {
      const expected = placed.subtunes[s]!.channels[v]!;
      const strip = ({ order, loop, end }: Channel): unknown => ({ order: order.map(({ commands: _commands, ...e }) => e), loop, end });
      out.push(compared(`order list ${s + 1}.${v + 1}`, musical(strip(expected)), musical(strip(written.subtunes[s]!.channels[v]!)), { moved: !equal(expected.order, channel.order) }));
    });
    const cycle = written.subtunes[s]?.tempo.cycle ?? [];
    out.push(equal(subtune.tempo.cycle, cycle) ? exact(`subtune ${s + 1} start tempo`)
      : { element: `subtune ${s + 1} start tempo`, classification: "APPROXIMATE", code: LossCode.TEMPO_SIMPLIFIED, effect: `subtune ${s + 1} starts with rows of ${cycle.join(" and ")} calls instead of ${subtune.tempo.cycle.join(" and ")}.` });
  });

  out.push(compared("player timing", musical({ callsPerFrame: source.callsPerFrame, advance: source.advance, rules: source.rules }), musical({ callsPerFrame: written.callsPerFrame, advance: written.advance, rules: written.rules })));
  if (source.clock !== undefined) out.push(compared("clock", source.clock, written.clock, { code: LossCode.METADATA_DROPPED }));
  if (source.sidModels !== undefined) out.push(compared("SID models", source.sidModels, written.sidModels, { code: LossCode.METADATA_DROPPED }));
  const instrumentTable = tableOf(parseSf2(bytes), SF2.TABLE.Instruments)!.id;
  for (const extra of source.extras) {
    const element = `${extra.kind} of ${extra.element}`;
    const found = written.extras.find((e) => e.kind === extra.kind && e.subtune === extra.subtune);
    if (extra.kind === "driver") {
      out.push(found && Buffer.from(driverCode(found.bytes)).equals(driverCode(extra.bytes)) ? exact("driver")
        : { element: "driver", classification: "APPROXIMATE", code: LossCode.WARNING, effect: "another driver replaces the driver of the song, which may play it differently." });
    } else if (extra.kind === "auxiliary-data") {
      out.push(equal(otherAux(extra.bytes, instrumentTable), otherAux(found?.bytes, instrumentTable)) ? exact(element)
        : { element, classification: "APPROXIMATE", code: LossCode.METADATA_DROPPED, effect: "names or editor settings of the song differ." });
    } else if (extra.kind === "tempo-start" && found && !Buffer.from(found.bytes).equals(extra.bytes)) {
      // The start tempos are compared by themselves.
      out.push({ element, classification: "EQUIVALENT", effect: "" });
    } else {
      // The rows without a song end the init table, so their number follows the number of songs.
      const length = extra.kind === "unused-init-rows" && found ? Math.min(found.bytes.length, extra.bytes.length) : undefined;
      const tail = (b: Uint8Array): Buffer => Buffer.from(length === undefined ? b : b.subarray(b.length - length));
      out.push(found && tail(found.bytes).equals(tail(extra.bytes)) ? exact(element)
        : { element, classification: "UNSUPPORTED", code: LossCode.METADATA_DROPPED, effect: `the ${extra.kind} of ${extra.element} is not written.` });
    }
  }
  for (const id of ["title", "author", "copyright"] as const) {
    out.push(source.texts[id].text === "" ? exact(id) : { element: id, classification: "UNSUPPORTED", code: LossCode.METADATA_DROPPED, effect: `the ${id} is not written: a SID Factory II song has no field for it.` });
  }
  out.push(source.source.format !== "sf2" || written.source.version === source.source.version ? exact("format version")
    : { element: "format version", classification: "EQUIVALENT", code: LossCode.FORMAT_UPGRADED, effect: `the song of driver ${source.source.version} is written for driver ${written.source.version}.` });
  return out;
}
