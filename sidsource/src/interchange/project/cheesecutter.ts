// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// CheeseCutter 2.x songs and the tracker project model. The meanings of table rows, commands and their moments follow
// src/c64/player_v4.acme of CheeseCutter 2.10; no source is copied. Times are calls of the sequencer, which runs once a frame.
//
// A row is four bytes: instrument ($C0 + n, or $F0), tie ($5F, or $F0), note + $60 and command. A table byte that the
// player does not use is not part of the model; `origin` keeps it, and without `origin` it is written as zero.

import { isDeepStrictEqual } from "../deepEqual.js";
import { CT, CheeseCutterError, ctSongCount, ctText, emptyOrderList, isStereoCt, parseCheeseCutter, songOrderLists, subtuneCount, writeCheeseCutter, type CtSong } from "../cheesecutter.js";
import { driverTemplate } from "../cheesecutterExport.js";
import { InterchangeInputError } from "../errors.js";
import { LossCode } from "../loss.js";
import { inflateSync } from "node:zlib";
import { TARGET_CAPABILITIES } from "./capabilities.js";
import { compared, exact, type Classified } from "./classification.js";
import { splitPatterns } from "./patterns.js";
import {
  projectProblems, type Channel, type Command, type Extra, type Instrument, type Note, type OrderEntry, type Pattern, type Row, type Table,
  type TableEntry, type TableKind, type TrackerProject, type TrackerText,
} from "./model.js";

const CAPABILITIES = TARGET_CAPABILITIES.cheesecutter!;
const WAVE = 0, PULSE = 1, FILTER = 2, CHORD = 3, COMMAND = 4;
const KINDS = ["wave", "pulse", "filter", "chord", "command"] as const;
type CtKind = (typeof KINDS)[number];
const ROWS = 64;
/** Rows of each table. */
const SIZE: Record<CtKind, number> = { wave: 256, pulse: 64, filter: 64, chord: 128, command: 64 };
const BLANK_SEQUENCE = [0xf0, 0xf0, 0x60, 0x00, 0xbf];
/** The player prepares the next note two calls before it starts. */
const GATE_LEAD = 2;
const WAVE_END = 0x7e, WAVE_JUMP = 0x7f, SWEEP_STOP = 0x7f, NO_SET = 0xff;

const signed8 = (v: number): number => (v < 0x80 ? v : v - 256);
const signed16 = (v: number): number => (v < 0x8000 ? v : v - 0x10000);
const clamped = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, Math.round(value)));
const equal = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a, b);

/**
 * The bytes to write for an element: every byte of `origin` that means the same in place of the encoded one is kept, so
 * that bits the player does not use survive a change of another field.
 */
function preserved<T>(encoded: number[], origin: ArrayLike<number> | undefined, decode: (bytes: number[]) => T): number[] {
  if (!origin || origin.length !== encoded.length) return encoded;
  const meaning = decode(encoded);
  if (equal(decode([...origin as ArrayLike<number> & Iterable<number>]), meaning)) return [...origin as ArrayLike<number> & Iterable<number>];
  const out = [...encoded];
  out.forEach((byte, i) => {
    out[i] = origin[i]!;
    if (!equal(decode(out), meaning)) out[i] = byte;
  });
  return out;
}

// --- tables ------------------------------------------------------------------------------------------------------------

/** The wave table: the note bytes and the waveform bytes. */
type Wave = { note: ArrayLike<number>; wave: ArrayLike<number> };

/** The row that the player processes after `row`; undefined when it stays on `row`. */
const successor = (note: ArrayLike<number>, wave: ArrayLike<number>, row: number): number | undefined => {
  if (row + 1 >= SIZE.wave || note[row + 1] === WAVE_END) return undefined;
  return note[row + 1] === WAVE_JUMP ? wave[row + 1]! : row + 1;
};

function waveEntry({ note, wave }: Wave, row: number): TableEntry {
  const a = note[row]!, b = wave[row]!;
  if (a === WAVE_JUMP) return { kind: "jump", jump: b };
  if (a === WAVE_END) return { kind: "end" };
  // A waveform byte of 1 to 15 on the following row is the length of this step, in place of the speed of the instrument.
  const next = successor(note, wave, row);
  const delay = next === undefined ? 0 : wave[next]!;
  return {
    kind: "wave", wait: 0, ...(delay >= 1 && delay < 0x10 ? { hold: delay } : {}),
    control: b < 0x10 ? null : b >= 0xe0 ? b & 15 : b,
    pitch: a & 0x80 ? { abs: a & 0x7f } : { rel: a },
  };
}

/** The note byte and the waveform byte of each entry; the delay of a step is stored on the row that follows it. */
function encodeWave(entries: readonly TableEntry[]): Wave & { note: number[]; wave: number[] } {
  const note = new Array<number>(SIZE.wave).fill(0), wave = new Array<number>(SIZE.wave).fill(0);
  entries.forEach((e, row) => {
    if (e.kind === "jump") { note[row] = WAVE_JUMP; wave[row] = e.jump & 255; }
    else if (e.kind === "end") note[row] = WAVE_END;
    else if (e.kind === "wave") {
      const { pitch, control } = e;
      if (typeof pitch === "object" && "abs" in pitch) note[row] = 0x80 | (pitch.abs & 0x7f);
      else if (typeof pitch === "object" && "rel" in pitch) note[row] = clamped(pitch.rel, 0, 0x7d);
      if (control !== null) wave[row] = control < 0x10 ? 0xe0 | control : control & 255;
    }
  });
  entries.forEach((e, row) => {
    if (e.kind !== "wave" || e.hold === undefined) return;
    const next = successor(note, wave, row);
    const target = next === undefined ? undefined : entries[next];
    if (next !== undefined && target?.kind === "wave" && target.control === null && e.hold >= 1 && e.hold < 0x10) wave[next] = e.hold;
  });
  return { note, wave };
}

/** A row of a pulse or filter table that waits for ever: the player is on it when a table is stopped. */
const idle = (row: ArrayLike<number>): boolean => row[0]! < 0x80 && row[1] === 0 && row[2] === NO_SET && row[3] === SWEEP_STOP;

/** `zero` is row 0, to which the stop byte jumps: the table stops when that row is idle. */
function sweepEntry(kind: "pulse" | "filter", row: ArrayLike<number>, zero: ArrayLike<number>): TableEntry {
  const [b0, b1, b2, b3] = [row[0]!, row[1]!, row[2]!, row[3]!];
  const next = b3 === 0 ? {} : { next: b3 === SWEEP_STOP ? (idle(zero) ? null : 0) : b3 & 0x3f };
  if (kind === "pulse") {
    return {
      kind, ...(b2 === NO_SET ? {} : { set: ((b2 & 15) << 8) | (b2 & 0xf0) }),
      add: b0 & 0x80 && b1 ? -b1 : b1, calls: (b0 & 0x7f) + 1, ...next,
    };
  }
  const set = b2 === NO_SET ? {} : { set: b2 * 16 };
  // A filter step writes its values in the first call and sweeps from the second one.
  if (b0 & 0x80) return { kind, mode: b0 & 0x70, resonance: b1 >> 4, route: b1 & 15, ...set, calls: 1, delay: 1, ...next };
  return { kind, ...set, add: signed8(b1) * 4, calls: b0 + 1, delay: 1, ...next };
}

function encodeSweep(e: TableEntry): number[] {
  if (e.kind !== "pulse" && e.kind !== "filter") return [SWEEP_STOP, 0, NO_SET, SWEEP_STOP];
  const next = e.next === undefined ? 0 : e.next === null || e.next === 0 ? SWEEP_STOP : e.next & 0x3f;
  if (e.kind === "pulse") {
    const add = clamped(e.add ?? 0, -255, 255);
    const set = e.set === undefined ? NO_SET : ((e.set >> 8) & 15) | (e.set & 0xf0);
    return [clamped(e.calls - 1, 0, 127) | (add < 0 ? 0x80 : 0), Math.abs(add), set, next];
  }
  const set = e.set === undefined ? NO_SET : clamped(e.set / 16, 0, 254);
  if (e.mode !== undefined || e.resonance !== undefined || e.route !== undefined) {
    return [0x80 | ((e.mode ?? 0) & 0x70), (((e.resonance ?? 0) & 15) << 4) | ((typeof e.route === "number" ? e.route : 0) & 15), set, next];
  }
  return [clamped(e.calls - 1, 0, 127), clamped((e.add ?? 0) / 4, -128, 127) & 255, set, next];
}

const chordEntry = (v: number): TableEntry => (v >= 0x80 ? { kind: "jump", jump: v & 0x7f } : { kind: "chord", semitones: v < 0x40 ? v : v - 128 });
const chordByte = (e: TableEntry): number => (e.kind === "jump" ? 0x80 | (e.jump & 0x7f) : e.kind === "chord" ? clamped(e.semitones, -64, 63) & 0x7f : 0);

/** Where each chord starts, as the editor computes its chord index: at 0 and after each end byte. */
function chordStarts(chords: ArrayLike<number>): number[] {
  const starts = [0];
  for (let i = 0; i < SIZE.chord && starts.length < 32; i++) if (chords[i]! >= 0x80) starts.push(i + 1);
  return starts;
}

/** The calls of each row when the speed is 0 or 1: the chord table from its start to the first end byte, at least 3 calls. */
function funkCycle(chords: ArrayLike<number>): number[] {
  const cycle: number[] = [];
  for (let i = 0; i < SIZE.chord && chords[i]! < 0x80; i++) cycle.push(Math.max(2, chords[i]!) + 1);
  return cycle.length ? cycle : [3];
}
const speedCycle = (speed: number, chords: ArrayLike<number>): number[] => (speed >= 2 ? [speed + 1] : funkCycle(chords));

// --- commands ----------------------------------------------------------------------------------------------------------

/** A row of the command table. */
function tableCommand([type, a, b]: ArrayLike<number> & Iterable<number>): Command {
  const value = (a! << 8) | b!;
  switch (type) {
    case 0: case 1: return { kind: "slide", direction: type ? "down" : "up", rate: { unit: "register", value }, lasts: "note" };
    case 2: {
      const calls = (b! >> 4) + 1, growth = a! & 15;
      return { kind: "vibrato", shape: { depth: { unit: "semitone", shift: b! & 15 }, callsPerDirection: calls, firstCalls: calls / 2, firstDirection: "up", ...(growth ? { growth } : {}) }, lasts: "note" };
    }
    case 3: return { kind: "detune", value: signed16(value) };
    case 4: return { kind: "envelope", attack: a! >> 4, decay: a! & 15, sustain: b! >> 4, release: b! & 15 };
    case 5: {
      const calls = Math.max(1, a!);
      return { kind: "vibrato", shape: { depth: { unit: "register", value: b! * 4 }, callsPerDirection: calls, firstCalls: Math.ceil(calls / 2), firstDirection: "up" }, lasts: "note" };
    }
    case 7: return { kind: "portamento", rate: { unit: "register", value: value & 0xfff }, lasts: "changed" };
    case 8: return { kind: "stop" };
    default: return { kind: "raw", code: type!, value, meaning: "no effect" };
  }
}

/** The nearest row of the command table, or undefined when the table has no such command. */
function tableBytes(c: Command): number[] | undefined {
  const word = (type: number, value: number): number[] => [type, (value >> 8) & 255, value & 255];
  switch (c.kind) {
    case "slide": return c.rate?.unit === "register" ? word(c.direction === "up" ? 0 : 1, clamped(c.rate.value, 0, 0xffff)) : undefined;
    case "portamento": return c.rate !== "immediate" && c.rate.unit === "register" ? word(7, clamped(c.rate.value, 0, 0xfff)) : undefined;
    case "vibrato": {
      const shape = c.shape;
      if (shape?.depth.unit === "semitone") return [2, clamped(shape.growth ?? 0, 0, 15), (clamped(shape.callsPerDirection - 1, 0, 15) << 4) | (shape.depth.shift & 15)];
      return shape?.depth.unit === "register" ? [5, clamped(shape.callsPerDirection, 1, 255), clamped(shape.depth.value / 4, 0, 255)] : undefined;
    }
    case "detune": return word(3, c.value & 0xffff);
    case "stop": return word(8, 0);
    case "envelope":
      return c.attack !== undefined && c.decay !== undefined && c.sustain !== undefined && c.release !== undefined
        ? [4, ((c.attack & 15) << 4) | (c.decay & 15), ((c.sustain & 15) << 4) | (c.release & 15)] : undefined;
    case "raw": return c.code < 256 ? word(c.code, c.value) : undefined;
    default: return undefined;
  }
}

/** A command byte of a row from $40 on. */
/** `starts`: the chord starts that the player reads from its index table (player_v4.acme, `chordindex`). */
function byteCommand(byte: number, chords: ArrayLike<number>, starts: ArrayLike<number> = chordStarts(chords)): Command {
  const nibble = byte & 15;
  if (byte < 0x80) return { kind: "table", table: byte < 0x60 ? "pulse" : "filter", ref: { table: byte < 0x60 ? PULSE : FILTER, position: byte & 0x1f } };
  if (byte < 0xa0) {
    const position = starts[byte & 0x1f];
    return position === undefined || position >= SIZE.chord ? { kind: "raw", code: byte, value: 0, meaning: "plays a chord that the chord table does not hold" } : { kind: "chord", ref: { table: CHORD, position } };
  }
  if (byte < 0xb0) return { kind: "envelope", attack: nibble };
  if (byte < 0xc0) return { kind: "envelope", decay: nibble };
  if (byte < 0xd0) return { kind: "envelope", sustain: nibble };
  if (byte < 0xe0) return { kind: "envelope", release: nibble };
  if (byte < 0xf0) return { kind: "volume", value: nibble };
  if (!nibble) return { kind: "raw", code: byte, value: 0, meaning: "raises the timing mark of the song, without sound" };
  return { kind: "tempo", scope: "all", cycle: nibble >= 2 ? [nibble + 1] : funkCycle(chords) };
}

/** The command byte that needs no command table row, or undefined. */
function commandByte(c: Command, chords: ArrayLike<number>, starts: ArrayLike<number> = chordStarts(chords)): number | undefined {
  switch (c.kind) {
    case "table": return (c.table === "pulse" || c.table === "filter") && !c.relative && c.ref && c.ref.position < 32 ? (c.table === "pulse" ? 0x40 : 0x60) + c.ref.position : undefined;
    case "chord": {
      const index = c.ref ? Array.from(starts).indexOf(c.ref.position) : -1;
      return index < 0 ? undefined : 0x80 + index;
    }
    case "envelope": {
      const set = (["attack", "decay", "sustain", "release"] as const).flatMap((key, i) => (c[key] === undefined ? [] : [[i, c[key]!] as const]));
      return set.length === 1 ? 0xa0 + set[0]![0] * 16 + (set[0]![1] & 15) : undefined;
    }
    case "volume": return c.value >= 0 && c.value < 16 ? 0xe0 + c.value : undefined;
    case "tempo": {
      if (c.scope !== "all" || !c.cycle) return undefined;
      const [calls] = c.cycle;
      if (c.cycle.length === 1 && calls! >= 3 && calls! <= 16) return 0xf0 + calls! - 1;
      return equal(c.cycle, funkCycle(chords)) ? 0xf1 : undefined;
    }
    case "raw": return c.code >= 0x80 && c.code < 256 && equal(byteCommand(c.code, chords, starts), c) ? c.code : undefined;
    default: return undefined;
  }
}

// --- patterns, instruments, order lists --------------------------------------------------------------------------------

function decodeRow(bytes: ArrayLike<number>, at: number, commands: readonly number[][], chords: ArrayLike<number>, starts?: ArrayLike<number>): Row {
  const instrument = bytes[at]!, tie = bytes[at + 1]!, stored = bytes[at + 2]!, command = bytes[at + 3]!;
  const value = stored - 0x60;
  const note: Note = value === 0 ? { kind: "rest" } : value === 1 ? { kind: "off" } : value === 2 ? { kind: "gate-on" }
    : { kind: "on", pitch: value, restart: tie !== CT.TIE_MARK };
  const decoded: Command[] = !command ? [] : command < 0x40 ? [{ ...tableCommand(commands[command]!), entry: { table: COMMAND, position: command } }] : [byteCommand(command, chords, starts)];
  return { note, ...(instrument >= 0xc0 && instrument < 0xf0 ? { instrument: instrument - 0xc0 } : {}), commands: decoded };
}

function decodeRows(bytes: Uint8Array, id: number, commands: readonly number[][], chords: ArrayLike<number>, starts?: ArrayLike<number>): Row[] {
  const rows: Row[] = [];
  for (let at = 0; at < ROWS * 4 && bytes[at] !== CT.END_MARK; at += 4) {
    const instrument = bytes[at]!, tie = bytes[at + 1]!, note = bytes[at + 2]!;
    // The editor stores every row in four bytes; a packed sequence of another tool is not read.
    if (!((instrument >= 0xc0 && instrument <= 0xf0) && (tie === 0xf0 || tie === CT.TIE_MARK) && note >= 0x60 && note < 0xc0)) {
      throw new CheeseCutterError(`sequence ${id}, row ${at / 4}: not a row as the editor stores it`);
    }
    rows.push(decodeRow(bytes, at, commands, chords, starts));
  }
  return rows;
}

function instrumentFields(fields: ArrayLike<number>, hardAttackDecay: number): Omit<Instrument, "id" | "name" | "origin"> {
  const [ad, sr, type, wave, filter, pulse, restartSr, program] = Array.from(fields) as [number, number, number, number, number, number, number, number];
  const hard = (type & 0x80) !== 0, releaseOnly = hard && (type & 0x20) !== 0, soft = (type & 0xc0) === 0x40;
  const tables: Instrument["tables"] = { wave: { table: WAVE, position: program } };
  // A pointer of $80 and above sets the width itself and leaves the player on row 0 of the pulse table.
  if (pulse) tables.pulse = { table: PULSE, position: pulse & 0x80 ? 0 : pulse & 0x3f };
  if (filter) tables.filter = { table: FILTER, position: filter & 0x3f };
  return {
    envelope: [ad >> 4, ad & 15, sr >> 4, sr & 15],
    start: { control: soft ? null : wave | 1, gate: true },
    gateLead: GATE_LEAD,
    restart: {
      gateOff: true, control: null, ...(releaseOnly ? { releaseOnly } : {}),
      envelope: hard ? [releaseOnly ? 0 : hardAttackDecay >> 4, releaseOnly ? 0 : hardAttackDecay & 15, restartSr >> 4, restartSr & 15] : null,
    },
    vibrato: { shape: null, delay: null },
    tables,
    ...(pulse & 0x80 ? { pulseWidth: (pulse & 15) << 8 } : {}),
    ...(type & 15 ? { waveSpeed: (type & 15) + 1 } : {}),
  };
}

function instrumentBytes(i: Instrument): number[] {
  const [attack, decay, sustain, release] = i.envelope;
  const restart = i.restart, envelope = restart && Array.isArray(restart.envelope) ? restart.envelope : undefined;
  const type = envelope ? 0x80 | (restart!.releaseOnly ? 0x20 : 0) : i.start.control === null ? 0x40 : 0;
  const pointer = (kind: "filter" | "pulse"): number => {
    const ref = i.tables[kind];
    return ref ? (ref.position & 0x3f) || 0x40 : 0;
  };
  return [
    ((attack & 15) << 4) | (decay & 15), ((sustain & 15) << 4) | (release & 15), type | clamped((i.waveSpeed ?? 1) - 1, 0, 15), i.start.control ?? 0,
    pointer("filter"), i.pulseWidth === undefined ? pointer("pulse") : 0x80 | ((i.pulseWidth >> 8) & 15),
    envelope ? ((envelope[2] & 15) << 4) | (envelope[3] & 15) : 0, (i.tables.wave?.position ?? 0) & 255,
  ];
}

/** An order list: pairs of transposition and sequence, then an end pair that names the byte offset at which it goes on. */
function decodeOrder(bytes: Uint8Array, where: string): { channel: Channel; endMarker?: Uint8Array } {
  const order: OrderEntry[] = [];
  for (let at = 0; at < CT.TRACK_BYTES; at += 2) {
    const transpose = bytes[at]!, value = bytes[at + 1]!;
    if (transpose >= 0xf0) {
      const offset = ((transpose & 7) << 8) | value, entry = Math.min(order.length, offset >> 1);
      const canonical = offset === entry * 2 && transpose === (0xf0 | (offset >> 8));
      return { channel: { order, loop: { entry, from: "entry" } }, ...(canonical ? {} : { endMarker: Uint8Array.of(transpose, value) }) };
    }
    if (transpose < 0x80 || value >= CT.SEQUENCES) throw new CheeseCutterError(`${where}, entry ${order.length}: $${transpose.toString(16)} $${value.toString(16)} is not an order list entry`);
    order.push({ pattern: value, ...(transpose === 0x80 ? {} : { transpose: transpose - 0xa0 }), repeat: 1 });
  }
  return { channel: { order, loop: null } };
}

function encodeOrder(channel: Channel, endMarker: Uint8Array | undefined, where: string): Uint8Array {
  const out = new Uint8Array(CT.TRACK_BYTES);
  for (let at = 0; at < CT.TRACK_BYTES; at += 2) out[at] = 0xf0;
  let at = 0, loop = 0;
  for (const [index, entry] of channel.order.entries()) {
    if (channel.loop?.entry === index) loop = at;
    for (let n = 0; n < entry.repeat; n++, at++) {
      if (at >= 512) throw new InterchangeInputError(`${where}: a CheeseCutter order list holds 512 entries`);
      const transpose = n ? undefined : entry.transpose;
      out[at * 2] = transpose === undefined ? 0x80 : 0xa0 + clamped(transpose, -31, 31);
      out[at * 2 + 1] = entry.pattern;
    }
  }
  if (channel.loop?.entry === channel.order.length) loop = at;
  if (at < 512) {
    out[at * 2] = 0xf0 | ((loop * 2) >> 8);
    out[at * 2 + 1] = (loop * 2) & 255;
    // The stored end pair names a position that no entry has.
    if (endMarker && channel.loop && Math.min(at, (((endMarker[0]! & 7) << 8) | endMarker[1]!) >> 1) === channel.loop.entry) out.set(endMarker, at * 2);
  }
  return out;
}

// --- reader ------------------------------------------------------------------------------------------------------------

const textOf = (raw: Uint8Array): TrackerText => ({ text: ctText(raw), raw: Uint8Array.from(raw) });

/** The places of the song data in the memory image. */
function areas(song: CtSong): { tables: Array<[number, number]>; sequences: number[]; tracks: number[] } {
  const O = CT.OFS, p = song.pointers, im = song.image;
  return {
    tables: [[p[O.arpeggioFirst]!, 512], [p[O.instrumentTable]!, CT.INSTRUMENTS * 8], [p[O.commandTable]!, 192], [p[O.pulseProgram]!, 256], [p[O.filterProgram]!, 256], [p[O.chordNotes]!, 128], [p[O.chordStarts]!, 32]],
    sequences: Array.from({ length: CT.SEQUENCES }, (_, n) => im[p[O.sequenceLow]! + n]! | (im[p[O.sequenceHigh]! + n]! << 8)),
    tracks: [0, 1, 2].map((v) => p[O.orderListVoice1 + v]!).concat(isStereoCt(song) ? [0, 1, 2].map((v) => p[O.orderListVoice4 + v]!) : []),
  };
}

/** The image without the song data: the player and what the editor keeps beside it. */
function playerImage(song: CtSong): Uint8Array {
  const image = song.image.slice(), { tables, sequences, tracks } = areas(song);
  for (const [at, length] of tables) image.fill(0, at, at + length);
  for (const at of sequences) image.fill(0, at, at + CT.SEQ_BYTES);
  for (const at of tracks) image.fill(0, at, at + CT.TRACK_BYTES);
  return image;
}

export function readCheeseCutterProject(bytes: Uint8Array): TrackerProject {
  const song = parseCheeseCutter(bytes);
  const data = inflateSync(bytes.subarray(3), { maxOutputLength: CT.MAX_INFLATED });
  const O = CT.OFS, image = song.image, at = (index: number, length: number): Uint8Array => image.subarray(song.pointers[index]!, song.pointers[index]! + length);
  const stereo = isStereoCt(song), chips = stereo ? 2 : 1;
  const notes = at(O.arpeggioFirst, SIZE.wave), waves = image.subarray(song.pointers[O.arpeggioSecond]!, song.pointers[O.arpeggioSecond]! + SIZE.wave);
  const pulse = at(O.pulseProgram, 256), filter = at(O.filterProgram, 256), chords = at(O.chordNotes, SIZE.chord), starts = at(O.chordStarts, 32);
  const commandColumns = at(O.commandTable, 192);
  const commands = Array.from({ length: SIZE.command }, (_, r) => [commandColumns[r]!, commandColumns[SIZE.command + r]!, commandColumns[SIZE.command * 2 + r]!]);

  const extras: Extra[] = [{ kind: "player", element: "song", bytes: playerImage(song) }];
  const table = (id: number, entries: TableEntry[], origin: ArrayLike<number>): Table => ({ id, kind: KINDS[id]!, entries, origin: { id: `${KINDS[id]} table`, bytes: Uint8Array.from(origin) } });
  const tables: Table[] = [
    table(WAVE, Array.from({ length: SIZE.wave }, (_, r) => waveEntry({ note: notes, wave: waves }, r)), [...notes, ...waves]),
    table(PULSE, Array.from({ length: SIZE.pulse }, (_, r) => sweepEntry("pulse", pulse.subarray(4 * r, 4 * r + 4), pulse)), pulse),
    table(FILTER, Array.from({ length: SIZE.filter }, (_, r) => sweepEntry("filter", filter.subarray(4 * r, 4 * r + 4), filter)), filter),
    table(CHORD, Array.from(chords, chordEntry), chords),
    table(COMMAND, commands.map((row): TableEntry => ({ kind: "command", command: tableCommand(row) })), commandColumns),
  ];

  const count = Math.max(1, ctSongCount(song));
  const subtunes = Array.from({ length: count }, (_, s) => {
    const { lists, speed } = songOrderLists(song, s);
    if (speed === 1) extras.push({ kind: "speed-byte", element: `subtune ${s + 1}`, subtune: s, bytes: Uint8Array.of(speed) });
    const second = stereo ? song.speeds[s * 2 + 1]! : speed;
    if (second !== speed) extras.push({ kind: "second-speed", element: `subtune ${s + 1}`, subtune: s, bytes: Uint8Array.of(second) });
    return {
      tempo: { cycle: speedCycle(speed, chords) },
      channels: lists.map((list, v): Channel => {
        const id = `order list ${s + 1}.${v + 1}`;
        const { channel, endMarker } = decodeOrder(list, id);
        if (endMarker) extras.push({ kind: "end-marker", element: id, subtune: s, channel: v, bytes: endMarker });
        return { ...channel, origin: { id, bytes: Uint8Array.from(list) } };
      }),
    };
  });

  const named = new Set(subtunes.flatMap((s) => s.channels.flatMap((c) => c.order.map((e) => e.pattern))));
  const patterns: Pattern[] = areas(song).sequences.flatMap((start, id) => {
    const stored = image.subarray(start, start + CT.SEQ_BYTES);
    if (!named.has(id) && BLANK_SEQUENCE.every((b, i) => stored[i] === b)) return [];
    return [{ id, rows: decodeRows(stored, id, commands, chords, starts), origin: { id: `pattern ${id}`, bytes: Uint8Array.from(stored) } }];
  });

  const used = new Set(patterns.flatMap((p) => p.rows.flatMap((r) => (r.instrument === undefined ? [] : [r.instrument]))));
  const fields = at(O.instrumentTable, CT.INSTRUMENTS * 8);
  const instruments = Array.from({ length: CT.INSTRUMENTS }, (_, id): Instrument | undefined => {
    const stored = Array.from({ length: 8 }, (_, c) => fields[c * CT.INSTRUMENTS + id]!);
    const name = textOf(data.subarray(CT.INSTRUMENT_NAMES + id * 32, CT.INSTRUMENT_NAMES + id * 32 + 32));
    // Instrument 0 plays before a row names one.
    if (id && !used.has(id) && stored.every((v) => !v) && !name.text) return undefined;
    return { id, name, ...instrumentFields(stored, commands[0]![1]!), origin: { id: `instrument ${id}`, bytes: Uint8Array.from([...stored, ...name.raw!]) } };
  }).filter((i): i is Instrument => i !== undefined);

  const text = (field: number): Uint8Array => data.subarray(CT.TITLE + 32 * field, CT.TITLE + 32 * field + 32);
  // The editor derives the chord index from the end marks of the chord table; a file may hold another one, which plays.
  const derived = chordStarts(chords);
  if (starts.some((v, i) => v !== ((derived[i] ?? 0) & 255))) extras.push({ kind: "chord-index", element: "chord table", bytes: Uint8Array.from(starts) });
  extras.push({ kind: "message", element: "song", bytes: Uint8Array.from(text(3)) });
  extras.push({ kind: "fine-pitch", element: "song", bytes: Uint8Array.from([song.fppres, ...(song.second ? [song.second.fppres] : [])]) });
  extras.push({ kind: "row-highlight", element: "song", bytes: Uint8Array.of(song.highlight, song.highlightOffset) });
  const unused = song.speeds.slice(count * chips);
  extras.push({ kind: "unused-speeds", element: "song", bytes: unused });
  if (song.trailer.some((b) => b)) extras.push({ kind: "trailing-bytes", element: "song", bytes: song.trailer });

  const models = [song.sidModel, ...(song.second ? [song.second.sidModel] : [])].map((m) => (m ? "8580" as const : "6581" as const));
  return {
    source: { format: "cheesecutter", version: String(song.version), driver: ctText(image.subarray(0xfee, 0xff5)) },
    texts: { title: textOf(text(0)), author: textOf(text(1)), copyright: textOf(text(2)) },
    clock: song.clock ? "NTSC" : "PAL",
    sidModels: models,
    sids: chips,
    callsPerFrame: song.multiplier,
    advance: { ...CAPABILITIES.clocks.advance },
    rules: { ...CAPABILITIES.clocks.rules },
    subtunes, patterns, instruments, tables, extras,
  };
}

// --- writer ------------------------------------------------------------------------------------------------------------

export interface CtProjectOutput { bytes: Uint8Array; classifications: Classified[] }

/** What the music loses when a command is left out. */
const LEFT_OUT: Partial<Record<Command["kind"], string>> = {
  slide: "the pitch does not slide", portamento: "the pitch does not glide to the note", vibrato: "the note has no vibrato",
  envelope: "the envelope keeps its values", waveform: "the waveform does not change", table: "the table does not start", filter: "the filter does not change",
  volume: "the volume does not change", tempo: "the speed does not change", delay: "the note is not delayed", detune: "the note is not detuned",
  chord: "the chord does not play", pulse: "the pulse width does not change", offset: "the frequency is not set", raw: "the command does not act", stop: "the running effect goes on",
};

const unsupportedCommand = (element: string, command: Command, why: string): Classified => ({
  element, classification: "UNSUPPORTED", code: LossCode.COMMAND_DROPPED,
  effect: `the ${command.kind} command of ${element} is left out, so ${LEFT_OUT[command.kind] ?? "it does not act"}: ${why}.`,
});

/** The memory image and the fields of the file that the writer starts from: the driver, else the player of the source. */
function template(project: TrackerProject, driver: Uint8Array | undefined): CtSong {
  const stereo = project.sids === 2;
  if (driver) {
    const { song } = driverTemplate(driver);
    if (isStereoCt(song) !== stereo) throw new InterchangeInputError(`the driver is a player for ${isStereoCt(song) ? 2 : 1} SIDs; the song uses ${project.sids}`);
    return song;
  }
  const image = project.source.format === "cheesecutter" ? project.extras.find((e) => e.kind === "player")?.bytes : undefined;
  if (!image || image.length !== CT.IMAGE) throw new InterchangeInputError("writing CheeseCutter needs a driver: pass --driver <file> (a .ct file or the CheeseCutter player binary; SIDSource does not ship the player)");
  const pointers = Array.from({ length: CT.PTR_COUNT }, (_, i) => image[CT.PTR_TABLE + i * 2]! | (image[CT.PTR_TABLE + i * 2 + 1]! << 8));
  const revision = Number(project.source.version);
  return {
    version: revision >= 6 && isStereoCt({ version: revision }) === stereo ? revision : stereo ? 129 : 12,
    clock: 0, multiplier: 1, sidModel: 1, fppres: 0, ...(stereo ? { second: { sidModel: 1, fppres: 0 } } : {}), speeds: new Uint8Array(32).fill(5), highlight: 4, highlightOffset: 0,
    title: "", author: "", release: "", message: "", instrumentNames: [], image: image.slice(), pointers, orderLists: [], trailer: new Uint8Array(0),
  };
}

/** The text to store: the stored bytes while they still read as the text. */
const stored = (field: TrackerText): string => (field.raw && ctText(field.raw) === field.text ? String.fromCharCode(...field.raw) : field.text);

export function writeCheeseCutterProject(source: TrackerProject, options: { driver?: Uint8Array } = {}): CtProjectOutput {
  const problems = projectProblems(source);
  if (problems.length) throw new InterchangeInputError(`the tracker project is not consistent: ${problems.slice(0, 3).join("; ")}`);
  if (source.sids !== 1 && source.sids !== 2) throw new InterchangeInputError("a CheeseCutter song is written for one SID or two");
  const chips = source.sids, limit = CT.SUBTUNES / chips;
  if (!source.subtunes.length || source.subtunes.length > limit) throw new InterchangeInputError(`a CheeseCutter file holds 1 to ${limit} subtunes`);
  const song = template(source, options.driver);
  const out: Classified[] = [];
  const { project, parts } = splitPatterns(source, ROWS);
  const own = source.source.format === "cheesecutter";
  const tableOf = (kind: TableKind): Table | undefined => {
    const found = project.tables.filter((t) => t.kind === kind);
    if (found.length > 1) throw new InterchangeInputError(`a CheeseCutter song has one ${kind} table`);
    if (found[0] && found[0].entries.length > SIZE[kind as CtKind]) throw new InterchangeInputError(`the ${kind} table of CheeseCutter has ${SIZE[kind as CtKind]} rows`);
    return found[0];
  };
  const originOf = (kind: CtKind): Uint8Array | undefined => (own ? tableOf(kind)?.origin?.bytes : undefined);
  const entriesOf = (kind: CtKind): TableEntry[] => (tableOf(kind)?.entries ?? []).map((e) => (e.kind === "raw" ? e.meaning : e));
  const im = song.image, p = song.pointers, O = CT.OFS, where = areas(song);
  for (const [at, length] of where.tables) im.fill(0, at, at + length);

  // Chords first: command bytes and tempos refer to them.
  const chordOrigin = originOf("chord");
  const chords = Uint8Array.from({ length: SIZE.chord }, (_, r) => {
    const entry = entriesOf("chord")[r];
    return entry ? preserved([chordByte(entry)], chordOrigin?.subarray(r, r + 1), ([v]) => chordEntry(v!))[0]! : 0;
  });
  im.set(chords, p[O.chordNotes]!);
  const starts = (own ? project.extras.find((e) => e.kind === "chord-index")?.bytes : undefined) ?? chordStarts(chords);
  Array.from(starts).forEach((at, i) => { im[p[O.chordStarts]! + i] = at & 255; });

  const waveEntries = entriesOf("wave"), waveOrigin = originOf("wave");
  const encoded = encodeWave(waveEntries);
  // A byte of the source stays where every row reads the same with it.
  const waveBytes = [...encoded.note, ...encoded.wave];
  const readWave = (bytes: number[]): TableEntry[] => waveEntries.map((_, r) => waveEntry({ note: bytes.slice(0, SIZE.wave), wave: bytes.slice(SIZE.wave) }, r));
  const keptWave = waveOrigin ? preserved(waveBytes, waveOrigin, readWave) : waveBytes;
  im.set(keptWave.slice(0, SIZE.wave), p[O.arpeggioFirst]!);
  im.set(keptWave.slice(SIZE.wave), p[O.arpeggioSecond]!);

  for (const [kind, index] of [["pulse", O.pulseProgram], ["filter", O.filterProgram]] as const) {
    const entries = entriesOf(kind), origin = originOf(kind);
    const rows = Array.from({ length: SIZE[kind] }, (_, r) => (entries[r] ? encodeSweep(entries[r]!) : [0, 0, 0, 0]));
    rows.forEach((row, r) => im.set(preserved(row, origin?.subarray(4 * r, 4 * r + 4), (bytes) => sweepEntry(kind, bytes, r ? rows[0]! : bytes)), p[index]! + 4 * r));
  }

  const commandOrigin = originOf("command");
  const commandEntries = entriesOf("command");
  const commands = Array.from({ length: SIZE.command }, (_, r): number[] => {
    const entry = commandEntries[r];
    if (!entry) return [0, 0, 0];
    const origin = commandOrigin ? [commandOrigin[r]!, commandOrigin[SIZE.command + r]!, commandOrigin[SIZE.command * 2 + r]!] : undefined;
    const bytes = entry.kind === "command" ? tableBytes(entry.command) : undefined;
    if (!bytes) {
      if (entry.kind === "command") out.push(unsupportedCommand(`command table row ${r}`, entry.command, "the CheeseCutter command table has no such command"));
      return [0, 0, 0];
    }
    return preserved(bytes, origin, (b) => tableCommand(b));
  });

  // A command of a row is a byte of its own, or a row of the command table: the one it names, an equal one, or a free one.
  const taken = new Set<number>(project.patterns.flatMap((q) => q.rows.flatMap((r) => r.commands.flatMap((c) => (c.entry ? [c.entry.position] : [])))));
  const value = (c: Command): Omit<Command, "entry"> => { const { entry: _entry, ...rest } = c; return rest; };
  const commandFor = (c: Command, element: string): number => {
    const same = (r: number): boolean => r > 0 && equal(tableCommand(commands[r]!), value(c));
    if (c.entry && same(c.entry.position)) return c.entry.position;
    const byte = commandByte(c, chords, starts);
    if (byte !== undefined) return byte;
    const bytes = tableBytes(c);
    if (!bytes) { out.push(unsupportedCommand(element, c, "CheeseCutter has no such command")); return 0; }
    const wanted = tableCommand(bytes);
    let row = commands.findIndex((b, r) => r > 0 && equal(tableCommand(b), wanted));
    if (row < 0) {
      row = commands.findIndex((b, r) => r > 0 && !taken.has(r) && b.every((v) => !v));
      if (row < 0) { out.push(unsupportedCommand(element, c, "the command table has no free row")); return 0; }
      commands[row] = bytes;
      taken.add(row);
    }
    return row;
  };

  const sequences = where.sequences;
  for (const at of sequences) { im.fill(0, at, at + CT.SEQ_BYTES); im.set(BLANK_SEQUENCE, at); }
  for (const pattern of project.patterns) {
    if (pattern.id < 0 || pattern.id >= CT.SEQUENCES) throw new InterchangeInputError(`CheeseCutter has the sequences 0 to ${CT.SEQUENCES - 1}, not ${pattern.id}`);
    const origin = own ? pattern.origin?.bytes : undefined;
    const bytes = new Uint8Array(CT.SEQ_BYTES);
    pattern.rows.forEach((row, r) => {
      const element = `pattern ${pattern.id} row ${r}`;
      for (const c of row.commands.slice(1)) out.push(unsupportedCommand(element, c, "a CheeseCutter row holds one command"));
      const { note } = row;
      const pitch = note.kind === "on" ? note.pitch : note.kind === "off" ? 1 : note.kind === "gate-on" ? 2 : note.kind === "raw" ? note.value : 0;
      const written = [
        row.instrument === undefined ? 0xf0 : 0xc0 + row.instrument, note.kind === "on" && !note.restart ? CT.TIE_MARK : 0xf0,
        0x60 + (pitch >= 0 && pitch < 0x60 ? pitch : 0), row.commands[0] ? commandFor(row.commands[0], element) : 0,
      ];
      const kept = origin ? [...origin.subarray(4 * r, 4 * r + 4)] : undefined;
      const unchanged = kept?.[0] !== CT.END_MARK && kept?.[2] !== undefined && kept[2] >= 0x60 && equal(decodeRow(kept, 0, commands, chords, starts), row);
      bytes.set(unchanged ? kept : written, 4 * r);
    });
    if (pattern.rows.length < ROWS) bytes[pattern.rows.length * 4] = CT.END_MARK;
    im.set(origin && equal(decodeRows(origin, pattern.id, commands, chords, starts), pattern.rows) ? origin : bytes, sequences[pattern.id]!);
  }

  const names: string[] = [];
  const hardAttackDecay = commands[0]![1]!;
  for (const instrument of project.instruments) {
    if (!(instrument.id >= 0 && instrument.id < CT.INSTRUMENTS)) throw new InterchangeInputError(`CheeseCutter has the instruments 0 to ${CT.INSTRUMENTS - 1}, not ${instrument.id}`);
    const origin = own ? instrument.origin?.bytes.subarray(0, 8) : undefined;
    preserved(instrumentBytes(instrument), origin, (b) => instrumentFields(b, hardAttackDecay)).forEach((v, c) => { im[p[O.instrumentTable]! + c * CT.INSTRUMENTS + instrument.id] = v; });
    names[instrument.id] = stored(instrument.name);
  }
  commands.forEach((row, r) => row.forEach((v, c) => { im[p[O.commandTable]! + c * SIZE.command + r] = v; }));

  const extra = (kind: string, subtune?: number, channel?: number): Uint8Array | undefined =>
    (own ? project.extras.find((e) => e.kind === kind && e.subtune === subtune && e.channel === channel)?.bytes : undefined);
  const speeds = new Uint8Array(CT.SUBTUNES).fill(5);
  speeds.set((extra("unused-speeds") ?? new Uint8Array(0)).subarray(0, CT.SUBTUNES - project.subtunes.length * chips), project.subtunes.length * chips);
  const orderLists = Array.from({ length: CT.SUBTUNES }, () => [emptyOrderList(), emptyOrderList(), emptyOrderList()]);
  project.subtunes.forEach((subtune, s) => {
    if (subtune.channels.length !== chips * 3) throw new InterchangeInputError(`subtune ${s + 1} has ${subtune.channels.length} channels; the song has ${chips * 3}`);
    const { cycle } = subtune.tempo;
    const speedByte = extra("speed-byte", s)?.[0];
    const speed = speedByte !== undefined && equal(speedCycle(speedByte, chords), cycle) ? speedByte
      : cycle.length === 1 && cycle[0]! >= 3 ? clamped(cycle[0]! - 1, 2, 127) : equal(funkCycle(chords), cycle) ? 0 : clamped(cycle[0]! - 1, 2, 127);
    speeds[s * chips] = speed;
    if (chips === 2) speeds[s * chips + 1] = extra("second-speed", s)?.[0] ?? speed;
    subtune.channels.forEach((channel, v) => {
      const id = `order list ${s + 1}.${v + 1}`;
      for (const entry of [...channel.order, channel.tail]) for (const c of entry?.commands ?? []) out.push(unsupportedCommand(id, c, "a CheeseCutter order list holds no commands"));
      const { origin, ...model } = channel;
      const list = own && origin && equal(decodeOrder(origin.bytes, id).channel, model) ? origin.bytes : encodeOrder(channel, extra("end-marker", s, v), id);
      orderLists[s * chips + Math.floor(v / 3)]![v % 3] = list;
    });
  });
  // The editor keeps the first subtune in the track areas of the player.
  where.tracks.forEach((at, v) => im.set(orderLists[Math.floor(v / 3)]![v % 3]!, at));

  const highlight = extra("row-highlight"), finePitch = extra("fine-pitch"), message = extra("message");
  const sidModel = (n: number): number => (source.sidModels?.[n] === "6581" ? 0 : 1);
  const bytes = writeCheeseCutter({
    ...song,
    clock: source.clock === "NTSC" ? 1 : 0, multiplier: clamped(source.callsPerFrame, 1, 15),
    sidModel: sidModel(0), fppres: finePitch?.[0] ?? song.fppres,
    ...(chips === 2 ? { second: { sidModel: sidModel(1), fppres: finePitch?.[1] ?? song.second?.fppres ?? 0 } } : {}),
    speeds, highlight: highlight?.[0] ?? song.highlight, highlightOffset: highlight?.[1] ?? song.highlightOffset,
    title: stored(source.texts.title), author: stored(source.texts.author), release: stored(source.texts.copyright),
    message: message ? String.fromCharCode(...message) : "",
    instrumentNames: names, orderLists,
  });
  return { bytes, classifications: [...classify(source, project, parts, bytes, new Set(out.map((c) => c.element))), ...out] };
}

// --- classification ----------------------------------------------------------------------------------------------------

/** An element without what a file does not have to keep: the source bytes, the shared table row of a command and name bytes. */
function musical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(musical);
  if (!value || typeof value !== "object" || ArrayBuffer.isView(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key, v]) => v !== undefined && key !== "origin" && key !== "implicit" && key !== "entry").map(([key, v]) => [key, musical(v)]));
}

/** The player without the bytes that the editor sets from the song when it loads it. */
function playerCode(image: Uint8Array): Uint8Array {
  const pointer = (n: number): number => image[CT.PTR_TABLE + n * 2]! | (image[CT.PTR_TABLE + n * 2 + 1]! << 8);
  const out = image.slice();
  for (const at of [pointer(CT.OFS.songTable) + 6, pointer(CT.OFS.speedSettings), pointer(CT.OFS.speedTable)]) out[at] = 0;
  return out;
}

/** What became of each source element, from the written file read with the reader of this format. */
function classify(source: TrackerProject, placed: TrackerProject, parts: Map<number, number[]>, bytes: Uint8Array, leftOut: Set<string>): Classified[] {
  const written = readCheeseCutterProject(bytes);
  const out: Classified[] = [];
  const own = source.source.format === "cheesecutter";

  for (const table of source.tables) {
    const actual = written.tables.find((t) => t.kind === table.kind);
    if (!actual) {
      out.push({ element: `${table.kind} table`, classification: "UNSUPPORTED", code: LossCode.COMMAND_DROPPED, effect: `the ${table.kind} table is not written: CheeseCutter has no such table.` });
      continue;
    }
    // Rows that were left out have their own entry; rows added for commands lie past the source rows or on free ones.
    const expected = table.entries.map((e) => (e.kind === "raw" ? e.meaning : e));
    const rows = actual.entries.slice(0, expected.length).map((e, r) => {
      const free = table.kind === "command" && equal(musical(expected[r]), musical({ kind: "command", command: tableCommand([0, 0, 0]) }));
      return free || (table.kind === "command" && leftOut.has(`command table row ${r}`)) ? expected[r]! : e;
    });
    out.push(compared(`${table.kind} table`, musical(expected), musical(rows), { code: LossCode.COMMAND_DROPPED }));
  }

  const placedOf = new Map(placed.patterns.map((p) => [p.id, p]));
  const writtenOf = new Map(written.patterns.map((p) => [p.id, p]));
  for (const pattern of source.patterns) {
    const ids = parts.get(pattern.id) ?? [pattern.id];
    const rows = ids.flatMap((id) => placedOf.get(id)!.rows);
    // A pattern that is blank and that nothing plays is free space in the file.
    const actual = ids.flatMap((id) => writtenOf.get(id)?.rows ?? (rows.length === 1 ? [{ note: { kind: "rest" as const }, commands: [] }] : []));
    // A command that was left out has its own entry.
    const kept = rows.map((row, r) => (leftOut.has(`pattern ${ids[Math.floor(r / ROWS)]} row ${r % ROWS}`) ? { ...row, commands: actual[r]?.commands ?? [] } : row));
    out.push(compared(`pattern ${pattern.id}`, musical({ name: pattern.name, rows: kept }), musical({ rows: actual }), { moved: ids.length > 1, code: LossCode.COMMAND_DROPPED }));
  }

  const instruments = new Map(written.instruments.map((i) => [i.id, i]));
  for (const instrument of source.instruments) {
    const { name, ...rest } = instrument;
    const found = instruments.get(instrument.id);
    const actual = found ? { ...found, name: found.name.text } : { id: instrument.id, name: "", ...instrumentFields([0, 0, 0, 0, 0, 0, 0, 0], 0) };
    out.push(compared(`instrument ${instrument.id}`, musical({ ...rest, name: name.text }), musical(actual), { code: LossCode.INSTRUMENT_SIMPLIFIED }));
  }

  source.subtunes.forEach((subtune, s) => {
    subtune.channels.forEach((channel, v) => {
      const expected = placed.subtunes[s]!.channels[v]!;
      const strip = ({ order, loop, end, tail }: Channel): unknown => ({ order: order.map(({ commands: _commands, ...e }) => e), loop, end, ...(tail?.transpose === undefined ? {} : { tail: tail.transpose }) });
      out.push(compared(`order list ${s + 1}.${v + 1}`, musical(strip(expected)), musical(strip(written.subtunes[s]!.channels[v]!)), { moved: !equal(expected.order, channel.order) }));
    });
    const cycle = written.subtunes[s]?.tempo.cycle ?? [];
    out.push(equal(subtune.tempo.cycle, cycle) ? exact(`subtune ${s + 1} start tempo`)
      : { element: `subtune ${s + 1} start tempo`, classification: "APPROXIMATE", code: LossCode.TEMPO_SIMPLIFIED, effect: `subtune ${s + 1} starts with rows of ${cycle.join(" and ")} calls instead of ${subtune.tempo.cycle.join(" and ")}.` });
  });

  out.push(compared("player timing", musical({ callsPerFrame: source.callsPerFrame, advance: source.advance, rules: source.rules }), musical({ callsPerFrame: written.callsPerFrame, advance: written.advance, rules: written.rules })));
  if (source.clock !== undefined) out.push(compared("clock", source.clock, written.clock, { code: LossCode.METADATA_DROPPED }));
  if (source.sidModels !== undefined) out.push(compared("SID models", source.sidModels, written.sidModels, { code: LossCode.METADATA_DROPPED }));
  for (const extra of source.extras) {
    const element = extra.kind === "player" ? "player" : `${extra.kind} of ${extra.element}`;
    const found = written.extras.find((e) => e.kind === extra.kind && e.subtune === extra.subtune && e.channel === extra.channel);
    const same = found && (extra.kind === "player"
      ? Buffer.from(playerCode(found.bytes)).equals(playerCode(extra.bytes))
      // A file of fewer subtunes has more unused speeds; the source ones are its last.
      : Buffer.from(found.bytes.subarray(extra.kind === "unused-speeds" ? found.bytes.length - extra.bytes.length : 0)).equals(extra.bytes));
    if (same) out.push(exact(element));
    else if (extra.kind === "player") out.push({ element, classification: "APPROXIMATE", code: LossCode.WARNING, effect: "the player of the driver replaces the player of the song, which may play it differently." });
    else out.push({ element, classification: "UNSUPPORTED", code: LossCode.METADATA_DROPPED, effect: `the ${extra.kind} of ${extra.element} is not written.` });
  }
  for (const id of ["title", "author", "copyright"] as const) {
    out.push(written.texts[id].text === source.texts[id].text ? exact(id) : { element: id, classification: "APPROXIMATE", code: LossCode.METADATA_DROPPED, effect: `the ${id} is cut to the 32 characters of the field, or a character of it is not stored.` });
  }
  out.push(!own || written.source.version === source.source.version ? exact("format version")
    : { element: "format version", classification: "EQUIVALENT", code: LossCode.FORMAT_UPGRADED, effect: `the song of revision ${source.source.version} is written as revision ${written.source.version}.` });
  return out;
}
