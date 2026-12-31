// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// GoatTracker songs and the tracker project model. The byte meanings follow the table and command semantics of
// GoatTracker 2.77 (src/gplay.c); no source is copied. Every byte that the model does not express exactly is kept as a
// raw entry or command, so the model can be written back without the source bytes. `origin` only preserves encodings that
// mean the same as another one (a repeated transposition, the unused bytes of an end row).

import { isDeepStrictEqual } from "../deepEqual.js";
import { InterchangeInputError } from "../errors.js";
import { GT, gtText, parseGoatTracker, patternLength, writeGoatTracker, type GtInstrument, type GtSong } from "../goattracker.js";
import { LossCode } from "../loss.js";
import { TARGET_CAPABILITIES } from "./capabilities.js";
import { compared, exact, type Classified } from "./classification.js";
import { splitPatterns } from "./patterns.js";
import { allocatedRef, allocateTables, relocateEntry, type Allocation } from "./tables.js";
import {
  projectProblems, type Channel, type Command, type Instrument, type Note, type OrderEntry, type Pattern, type Rate, type Row, type Table,
  type TableEntry, type TableKind, type TableRef, type TrackerProject, type TrackerText, type TypedEntry, type VibratoShape,
} from "./model.js";

const KINDS = ["wave", "pulse", "filter", "speed"] as const;
type GtKind = (typeof KINDS)[number];
const CAPABILITIES = TARGET_CAPABILITIES.goattracker!;
/** Rows of a pattern that an order list names and the file does not store. */
const IMPLICIT_ROWS = 64;
const signed = (v: number): number => (v < 0x80 ? v : v - 256);
const clamped = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, Math.round(value)));
/** Vibrato compare values from here never turn: the counter of the player passes $7F first. */
const NO_TURN = 126;

type Speed = [left: number, right: number];
/** The speed table as pairs, by position from 0. */
type Speeds = (position: number) => Speed;

// The value that the speed table entry at a position has for each of its three uses.
const portaRate = ([l, r]: Speed): Rate => (l & 0x80 ? { unit: "semitone", shift: r } : { unit: "register", value: (l << 8) | r });
/** The compare value n turns the vibrato every n + 2 calls, the first time after half of n plus one call. */
const vibratoShape = ([l, r]: Speed): VibratoShape => {
  const compare = l & 0x7f;
  return {
    depth: l & 0x80 ? { unit: "semitone", shift: r } : { unit: "register", value: r },
    ...(compare >= NO_TURN ? { callsPerDirection: 0, firstCalls: 0 } : { callsPerDirection: compare + 2, firstCalls: (compare >> 1) + 1 }),
    firstDirection: "up",
  };
};
const funkCycle = ([l, r]: Speed): number[] => [l, r];

const exponential = (): never => { throw new InterchangeInputError("GoatTracker has no exponential rate"); };
const portaBytes = (rate: Rate): Speed => (rate.unit === "semitone" ? [0x80, rate.shift] : rate.unit === "register" ? [rate.value >> 8, rate.value & 255] : exponential());
/** The nearest shape that GoatTracker has: the classification states what differs. */
const vibratoBytes = ({ depth, callsPerDirection }: VibratoShape): Speed => {
  const compare = callsPerDirection ? clamped(callsPerDirection - 2, 0, NO_TURN - 1) : 0x7f;
  return depth.unit === "semitone" ? [0x80 | compare, depth.shift] : depth.unit === "register" ? [compare, depth.value] : exponential();
};

function decodeCommand(code: number, data: number, speed: Speeds): Command {
  const position = data - 1;
  const ref: TableRef = { table: GT.STBL, position };
  // Continuous effects of a row stop with it.
  const lasts = "row" as const;
  switch (code) {
    case GT.CMD_PORTAUP: case GT.CMD_PORTADOWN: {
      const direction = code === GT.CMD_PORTAUP ? "up" : "down";
      return data ? { kind: "slide", direction, rate: portaRate(speed(position)), lasts, ref } : { kind: "slide", direction, rate: null, lasts };
    }
    case GT.CMD_TONEPORTA: return data ? { kind: "portamento", rate: portaRate(speed(position)), lasts, ref } : { kind: "portamento", rate: "immediate", lasts };
    case GT.CMD_VIBRATO: return data ? { kind: "vibrato", shape: vibratoShape(speed(position)), lasts, ref } : { kind: "vibrato", shape: null, lasts };
    case GT.CMD_SETAD: return { kind: "envelope", attack: data >> 4, decay: data & 15 };
    case GT.CMD_SETSR: return { kind: "envelope", sustain: data >> 4, release: data & 15 };
    case GT.CMD_SETWAVE: return { kind: "waveform", value: data };
    case GT.CMD_SETWAVEPTR: case GT.CMD_SETPULSEPTR: case GT.CMD_SETFILTERPTR: {
      const table = code - GT.CMD_SETWAVEPTR;
      return { kind: "table", table: (["wave", "pulse", "filter"] as const)[table]!, ref: data ? { table, position } : null };
    }
    case GT.CMD_SETFILTERCTRL: return { kind: "filter", resonance: data >> 4, route: data & 15 };
    case GT.CMD_SETFILTERCUTOFF: return { kind: "filter", cutoff: data * 16 };
    case GT.CMD_SETMASTERVOL: return data < 16 ? { kind: "volume", value: data } : { kind: "raw", code, value: data, meaning: "sets the timing mark of the song, without sound" };
    case GT.CMD_FUNKTEMPO: return data ? { kind: "tempo", scope: "all", cycle: funkCycle(speed(position)), ref } : { kind: "tempo", scope: "all", cycle: null };
    case GT.CMD_SETTEMPO: {
      const scope = data & 0x80 ? "voice" : "all", value = data & 0x7f;
      // The value 2 gives rows of 3 calls: the player does not count it down as it does from 3 on.
      return value < 2 ? { kind: "tempo", scope, cycle: null, start: value } : { kind: "tempo", scope, cycle: [Math.max(3, value)] };
    }
    default: return { kind: "raw", code, value: data, meaning: "no effect" };
  }
}

/** The speed table while a song is written: an entry is found again by its value, or added. */
class SpeedTable {
  constructor(readonly entries: Speed[]) {}
  at: Speeds = (position) => this.entries[position] ?? [0, 0];
  /** The parameter byte for a value: `ref` while the entry there still has it, else an entry with these bytes. */
  parameter<T>(ref: TableRef | undefined, value: T, decode: (entry: Speed) => T, bytes: Speed): number {
    if (ref && ref.table === GT.STBL && isDeepStrictEqual(decode(this.at(ref.position)), value)) return ref.position + 1;
    if (!isDeepStrictEqual(decode(bytes), value) || bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) throw new InterchangeInputError(`GoatTracker cannot hold the speed ${JSON.stringify(value)}`);
    let found = this.entries.findIndex((e) => e[0] === bytes[0] && e[1] === bytes[1]);
    if (found < 0) found = this.entries.push(bytes) - 1;
    if (found >= GT.MAX_TABLELEN) throw new InterchangeInputError(`the speed table holds at most ${GT.MAX_TABLELEN} entries`);
    return found + 1;
  }
}

const byte = (value: number, what: string): number => {
  if (!Number.isInteger(value) || value < 0 || value > 255) throw new InterchangeInputError(`GoatTracker cannot hold the ${what} ${value}`);
  return value;
};
const nibbles = (high: number, low: number, what: string): number => {
  if (!(high >= 0 && high <= 15 && low >= 0 && low <= 15)) throw new InterchangeInputError(`GoatTracker cannot hold the ${what} ${high}, ${low}`);
  return (high << 4) | low;
};
const unsupported = (command: Command): never => { throw new InterchangeInputError(`GoatTracker has no command for ${JSON.stringify(command)}`); };

/** The command number and the parameter byte. */
function encodeCommand(c: Command, speeds: SpeedTable): [number, number] {
  switch (c.kind) {
    case "slide": return [c.direction === "up" ? GT.CMD_PORTAUP : GT.CMD_PORTADOWN, c.rate ? speeds.parameter(c.ref, c.rate, portaRate, portaBytes(c.rate)) : 0];
    case "portamento": return [GT.CMD_TONEPORTA, c.rate === "immediate" ? 0 : speeds.parameter(c.ref, c.rate, portaRate, portaBytes(c.rate))];
    case "vibrato": {
      if (!c.shape) return [GT.CMD_VIBRATO, 0];
      const bytes = vibratoBytes(c.shape);
      return [GT.CMD_VIBRATO, speeds.parameter(c.ref, vibratoShape(bytes), vibratoShape, bytes)];
    }
    case "envelope":
      if (c.attack !== undefined && c.decay !== undefined && c.sustain === undefined && c.release === undefined) return [GT.CMD_SETAD, nibbles(c.attack, c.decay, "attack and decay")];
      if (c.sustain !== undefined && c.release !== undefined && c.attack === undefined && c.decay === undefined) return [GT.CMD_SETSR, nibbles(c.sustain, c.release, "sustain and release")];
      return unsupported(c);
    case "waveform": return [GT.CMD_SETWAVE, byte(c.value, "waveform")];
    case "table": {
      const table = ["wave", "pulse", "filter"].indexOf(c.table);
      if (table < 0 || c.relative) return unsupported(c);
      return [GT.CMD_SETWAVEPTR + table, c.ref ? byte(c.ref.position + 1, "table position") : 0];
    }
    case "filter":
      if (c.cutoff !== undefined && c.resonance === undefined && c.route === undefined && c.mode === undefined) return [GT.CMD_SETFILTERCUTOFF, clamped(c.cutoff / 16, 0, 255)];
      if (c.resonance !== undefined && typeof c.route === "number" && c.cutoff === undefined && c.mode === undefined) return [GT.CMD_SETFILTERCTRL, nibbles(c.resonance, c.route, "resonance and routing")];
      return unsupported(c);
    case "volume": return c.value >= 0 && c.value < 16 ? [GT.CMD_SETMASTERVOL, c.value] : unsupported(c);
    case "tempo": {
      const voice = c.scope === "voice" ? 0x80 : 0;
      if (c.cycle === null) return c.start === undefined ? (voice ? unsupported(c) : [GT.CMD_FUNKTEMPO, 0]) : [GT.CMD_SETTEMPO, voice | c.start];
      if (c.cycle.length === 1 && c.cycle[0]! >= 3 && c.cycle[0]! < 128) return [GT.CMD_SETTEMPO, voice | c.cycle[0]!];
      if (c.cycle.length === 2 && !voice) return [GT.CMD_FUNKTEMPO, speeds.parameter(c.ref, c.cycle, funkCycle, [c.cycle[0]!, c.cycle[1]!])];
      return unsupported(c);
    }
    case "raw": return [c.code, byte(c.value, "command parameter")];
    case "delay": case "detune": case "chord": case "pulse": case "offset": case "stop": return unsupported(c);
  }
}

function decodeEntry(kind: GtKind, l: number, r: number, speed: Speeds): TypedEntry {
  if (kind === "speed") return { kind: "speed", left: l, right: r };
  if (l === 0xff) return r ? { kind: "jump", jump: r - 1 } : { kind: "end" };
  if (kind === "wave") {
    if (l >= 0xf0) return { kind: "command", command: decodeCommand(l & 15, r, speed) };
    const pitch = r === 0x80 ? "hold" : r < 0x60 ? { rel: r } : r < 0x80 ? { rel: r - 0x80 } : { abs: r - 0x80 };
    return { kind: "wave", wait: l < 0x10 ? l : 0, control: l < 0x10 ? null : l >= 0xe0 ? l & 15 : l, pitch };
  }
  if (kind === "pulse") return l >= 0x80 ? { kind: "pulse", set: ((l & 15) << 8) | r, calls: 1 } : { kind: "pulse", add: signed(r), calls: l };
  if (l >= 0x80) return { kind: "filter", mode: l & 0x70, resonance: r >> 4, route: r & 15, calls: 1 };
  return l ? { kind: "filter", add: signed(r) * 16, calls: l } : { kind: "filter", set: r * 16, calls: 1 };
}

const sweepTime = (calls: number): number => {
  if (!(calls >= 0 && calls < 128)) throw new InterchangeInputError(`a GoatTracker table step sweeps for at most 127 calls, not ${calls}`);
  return calls;
};

function encodeEntry(entry: TableEntry, speeds: SpeedTable): Speed {
  switch (entry.kind) {
    case "speed": case "raw": return [byte(entry.left, "table byte"), byte(entry.right, "table byte")];
    case "end": return [0xff, 0];
    case "jump": return [0xff, byte(entry.jump + 1, "jump target")];
    case "command": {
      const [code, data] = encodeCommand(entry.command, speeds);
      return [0xf0 | code, data];
    }
    case "wave": {
      const { wait, control, pitch } = entry;
      if (wait && (control !== null || wait > 15)) throw new InterchangeInputError("a GoatTracker wave table waits at most 15 calls, on a row without a waveform");
      if (control !== null && control >= 0xe0) throw new InterchangeInputError(`a GoatTracker wave table cannot hold the waveform ${control}`);
      if (pitch === "chord") throw new InterchangeInputError("GoatTracker has no chords");
      const right = pitch === "hold" ? 0x80 : "rel" in pitch ? (pitch.rel < 0 ? 0x80 + pitch.rel : pitch.rel) : "abs" in pitch ? 0x80 + pitch.abs : -1;
      return [control === null ? wait : control < 0x10 ? 0xe0 | control : control, byte(right, "wave table pitch")];
    }
    case "pulse":
      if (entry.set !== undefined) return [0x80 | ((entry.set >> 8) & 15), entry.set & 255];
      return [sweepTime(entry.calls), (entry.add ?? 0) & 255];
    case "filter": {
      const { mode, resonance, route, set, add, calls } = entry;
      if (route === "voice") throw new InterchangeInputError("a GoatTracker filter table names the routed voices");
      if (mode !== undefined || resonance !== undefined || route !== undefined) return [0x80 | ((mode ?? 0) & 0x70), nibbles(resonance ?? 0, route ?? 0, "resonance and routing")];
      if (set !== undefined) return [0, clamped(set / 16, 0, 255)];
      return [sweepTime(calls), clamped((add ?? 0) / 16, -128, 127) & 255];
    }
    case "chord": case "tempo": case "restart": throw new InterchangeInputError(`a GoatTracker table holds no ${entry.kind} entry`);
  }
}

/** A table entry, with the two bytes themselves when the typed entry would be written differently. */
function tableEntry(kind: GtKind, l: number, r: number, speeds: SpeedTable): TableEntry {
  const meaning = decodeEntry(kind, l, r, speeds.at);
  const [a, b] = encodeEntry(meaning, speeds);
  return a === l && b === r ? meaning : { kind: "raw", left: l, right: r, meaning };
}

const decodeNote = (value: number, restart: boolean): Note => (value >= GT.FIRSTNOTE && value <= GT.LASTNOTE ? { kind: "on", pitch: value - GT.FIRSTNOTE, restart }
  : value === GT.REST ? { kind: "rest" } : value === GT.KEYOFF ? { kind: "off" } : value === GT.KEYON ? { kind: "gate-on" } : { kind: "raw", value });

function encodeNote(note: Note): number {
  switch (note.kind) {
    case "on": {
      const value = GT.FIRSTNOTE + note.pitch;
      if (!(value >= GT.FIRSTNOTE && value <= GT.LASTNOTE)) throw new InterchangeInputError(`GoatTracker has no note ${note.pitch} semitones above C-0`);
      return value;
    }
    case "rest": return GT.REST;
    case "off": return GT.KEYOFF;
    case "gate-on": return GT.KEYON;
    case "raw": return byte(note.value, "note");
  }
}

function decodeRow(bytes: Uint8Array, at: number, speed: Speeds): Row {
  const [note, instrument, command, data] = [bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!];
  // A note with a portamento, immediate or not, does not start the instrument again.
  return { note: decodeNote(note, command !== GT.CMD_TONEPORTA), ...(instrument ? { instrument } : {}), commands: command || data ? [decodeCommand(command, data, speed)] : [] };
}

function encodeRow(row: Row, speeds: SpeedTable): number[] {
  if (row.commands.length > 1) throw new InterchangeInputError("a GoatTracker row holds one command");
  const [code, data] = row.commands[0] ? encodeCommand(row.commands[0], speeds) : [0, 0];
  return [encodeNote(row.note), byte(row.instrument ?? 0, "instrument"), code, data];
}

function decodeRows(bytes: Uint8Array, speed: Speeds): Row[] {
  return Array.from({ length: patternLength(bytes) }, (_, r) => decodeRow(bytes, r * 4, speed));
}

/** The order list of a channel: transpositions, a repeat count and a pattern for each entry, then LOOPSONG and a position. */
function decodeOrder(bytes: Uint8Array): Channel {
  const order: OrderEntry[] = [];
  const places: NonNullable<Channel["loop"]>[] = [];
  let transpose: number | undefined, repeat: number | undefined, start = 0, at = 0;
  for (; at < bytes.length && bytes[at] !== GT.LOOPSONG; at++) {
    const v = bytes[at]!;
    places[at] = { entry: order.length, from: at === start ? "entry" : v >= GT.REPEAT && v < GT.TRANSDOWN ? "repeat" : v < GT.REPEAT ? "pattern" : "entry" };
    if (v >= GT.TRANSDOWN) transpose = v - GT.TRANSUP;
    else if (v >= GT.REPEAT) repeat = v - GT.REPEAT + 1;
    else {
      order.push({ pattern: v, ...(transpose === undefined ? {} : { transpose }), repeat: repeat ?? 1 });
      transpose = repeat = undefined;
      start = at + 1;
    }
  }
  const target = at + 1 < bytes.length ? bytes[at + 1]! : at;
  return { order, ...(target < at ? { loop: places[target]! } : { loop: null, end: "song" as const }), ...(transpose === undefined ? {} : { tail: { transpose } }) };
}

function encodeOrder(channel: Channel, where: string): Uint8Array {
  const out: number[] = [];
  let loop: number | undefined;
  const transposition = (value: number): number => {
    if (!(value >= -16 && value <= 14)) throw new InterchangeInputError(`${where}: a GoatTracker order list transposes by -16 to 14 semitones`);
    return GT.TRANSUP + value;
  };
  for (const [index, entry] of [...channel.order, undefined].entries()) {
    const place = channel.loop?.entry === index ? channel.loop.from : undefined;
    if (place === "entry") loop = out.length;
    const tail = entry ? undefined : channel.tail;
    if ((entry ?? tail)?.commands?.length) throw new InterchangeInputError(`${where}: a GoatTracker order list holds no commands`);
    const transpose = entry ? entry.transpose : tail?.transpose;
    if (transpose !== undefined) out.push(transposition(transpose));
    if (!entry) break;
    if (place === "repeat") loop = out.length;
    if (!(entry.repeat >= 1 && entry.repeat <= 16)) throw new InterchangeInputError(`${where}: a GoatTracker order entry plays 1 to 16 times`);
    if (entry.repeat > 1) out.push(GT.REPEAT + entry.repeat - 1);
    if (place === "pattern") loop = out.length;
    if (!(entry.pattern >= 0 && entry.pattern < GT.MAX_PATT)) throw new InterchangeInputError(`${where}: GoatTracker has no pattern ${entry.pattern}`);
    out.push(entry.pattern);
  }
  // A position that is not before the end stops the song.
  out.push(GT.LOOPSONG, loop ?? out.length);
  if (out.length > GT.MAX_SONGLEN + 1) throw new InterchangeInputError(`${where}: the order list has ${out.length} bytes; GoatTracker holds ${GT.MAX_SONGLEN + 1}`);
  return Uint8Array.from(out);
}

const nameOf = (value: string, raw: Uint8Array | undefined): TrackerText => ({ text: value, ...(raw ? { raw: Uint8Array.from(raw) } : {}) });

function instrumentOf(gt: GtInstrument, id: number, speeds: SpeedTable): Instrument {
  const [wave, pulse, filter, vibrato] = gt.ptr;
  const tables: Instrument["tables"] = {};
  if (wave) tables.wave = { table: GT.WTBL, position: wave - 1 };
  if (pulse) tables.pulse = { table: GT.PTBL, position: pulse - 1 };
  if (filter) tables.filter = { table: GT.FTBL, position: filter - 1 };
  const first = gt.firstwave;
  const gateOff = !(gt.gatetimer & 0x40), envelope = gt.gatetimer & 0x80 ? null : "player" as const;
  return {
    id, name: nameOf(gt.name, gt.nameBytes),
    envelope: [gt.ad >> 4, gt.ad & 15, gt.sr >> 4, gt.sr & 15],
    start: { control: first && first < 0xfe ? first : null, gate: first === 0xff ? true : first === 0xfe ? false : null },
    gateLead: gt.gatetimer & 0x3f,
    restart: gateOff || envelope ? { gateOff, envelope, control: null } : null,
    vibrato: {
      ...(vibrato ? { shape: vibratoShape(speeds.at(vibrato - 1)), ref: { table: GT.STBL, position: vibrato - 1 } } : { shape: null }),
      // The delay byte counts down to 1 before the vibrato starts; 0 switches it off.
      delay: gt.vibdelay ? gt.vibdelay - 1 : null,
    },
    tables,
  };
}

/** The nearest GoatTracker instrument; the classification states what differs. */
function gtInstrument(instrument: Instrument, speeds: SpeedTable): GtInstrument {
  const [attack, decay, sustain, release] = instrument.envelope;
  const { control, gate } = instrument.start;
  const pointer = (kind: "wave" | "pulse" | "filter"): number => {
    const ref = instrument.tables[kind];
    return ref ? byte(ref.position + 1, "table position") : 0;
  };
  const { shape, ref, delay } = instrument.vibrato;
  const bytes = shape ? vibratoBytes(shape) : undefined;
  return {
    ad: nibbles(attack, decay, "attack and decay"), sr: nibbles(sustain, release, "sustain and release"),
    ptr: [pointer("wave"), pointer("pulse"), pointer("filter"), bytes ? speeds.parameter(ref, vibratoShape(bytes), vibratoShape, bytes) : 0],
    vibdelay: delay === null ? 0 : clamped(delay + 1, 1, 255),
    gatetimer: clamped(instrument.gateLead, 0, 63) | (instrument.restart?.gateOff ? 0 : 0x40) | (instrument.restart?.envelope ? 0 : 0x80),
    firstwave: control !== null && control >= 1 && control < 0xfe ? control : gate === true ? 0xff : gate === false ? 0xfe : 0,
    name: instrument.name.text,
    ...(instrument.name.raw ? { nameBytes: instrument.name.raw } : {}),
  };
}

const emptyGt = (): GtInstrument => ({ ad: 0, sr: 0, ptr: [0, 0, 0, 0], vibdelay: 0, gatetimer: 0, firstwave: 0, name: "" });
const emptyRows = (): Row[] => Array.from({ length: IMPLICIT_ROWS }, (): Row => ({ note: { kind: "rest" }, commands: [] }));

/** Calls for each row at the start: 6 for each call of a frame, unless the unused instrument 63 sets the tempo. */
const startTempo = (instruments: readonly GtInstrument[], callsPerFrame: number): number => {
  const last = instruments[GT.MAX_INSTR - 1]!;
  return last.ad >= 2 && !last.ptr[GT.WTBL] ? last.ad : 6 * callsPerFrame;
};

export interface GtProjectOptions {
  /** Player calls per video frame the song is played with (GoatTracker `-S`); the file does not store it. */
  callsPerFrame?: number;
}

export function readGoatTrackerProject(bytes: Uint8Array, options: GtProjectOptions = {}): TrackerProject {
  const song = parseGoatTracker(bytes);
  const callsPerFrame = options.callsPerFrame ?? 1;

  // Table lengths: what the file stores; a converted older file has no lengths, so up to the last row that is not empty.
  const lengths = KINDS.map((_, t) => {
    if (song.tableLengths) return song.tableLengths[t]!;
    let n: number = GT.MAX_TABLELEN;
    while (n > 0 && !(song.ltable[t]![n - 1]! | song.rtable[t]![n - 1]!)) n--;
    return n;
  });
  const speeds = new SpeedTable(Array.from({ length: lengths[GT.STBL]! }, (_, i): Speed => [song.ltable[GT.STBL]![i]!, song.rtable[GT.STBL]![i]!]));
  const tables: Table[] = KINDS.map((kind, t) => {
    const l = song.ltable[t]!.subarray(0, lengths[t]), r = song.rtable[t]!.subarray(0, lengths[t]);
    return {
      id: t, kind,
      entries: Array.from({ length: lengths[t]! }, (_, i) => tableEntry(kind, l[i]!, r[i]!, speeds)),
      origin: { id: `${kind} table`, bytes: Uint8Array.from([...l, ...r]) },
    };
  });

  const subtunes = song.songs.map((lists, s) => ({
    tempo: { cycle: [startTempo(song.instruments, callsPerFrame)] },
    channels: lists.map((list, v): Channel => ({ ...decodeOrder(list), origin: { id: `order list ${s + 1}.${v + 1}`, bytes: Uint8Array.from(list) } })),
  }));

  const patterns: Pattern[] = song.patterns.map((rows, id) => ({ id, rows: decodeRows(rows, speeds.at), origin: { id: `pattern ${id}`, bytes: Uint8Array.from(rows) } }));
  const named = new Set(subtunes.flatMap((s) => s.channels.flatMap((c) => c.order.map((e) => e.pattern))));
  for (const id of [...named].sort((a, b) => a - b)) if (id >= patterns.length) patterns.push({ id, rows: emptyRows(), implicit: true });

  // Every channel starts with instrument 1, so it belongs to the song even when no row names it.
  const stored = song.instrumentCount ?? song.instruments.reduce((highest, i, n) => (isDeepStrictEqual(i, emptyGt()) ? highest : n), 0);
  const used = new Set([1, ...patterns.flatMap((p) => p.rows.flatMap((r) => (r.instrument === undefined ? [] : [r.instrument])))]);
  for (let id = 1; id <= stored; id++) used.add(id);
  const instruments = [...used].sort((a, b) => a - b).map((id): Instrument => {
    const gt = song.instruments[id] ?? emptyGt();
    return {
      ...instrumentOf(gt, id, speeds),
      ...(id > stored ? { implicit: true } : { origin: { id: `instrument ${id}`, bytes: Uint8Array.from([gt.ad, gt.sr, ...gt.ptr, gt.vibdelay, gt.gatetimer, gt.firstwave, ...(gt.nameBytes ?? [])]) } }),
    };
  });

  const [title, author, copyright] = [song.name, song.author, song.copyright].map((value, i) => nameOf(value, song.textBytes?.[i])) as [TrackerText, TrackerText, TrackerText];
  return {
    source: { format: "goattracker", version: song.magic },
    texts: { title, author, copyright },
    sids: song.channels / 3,
    callsPerFrame,
    advance: { ...CAPABILITIES.clocks.advance },
    rules: { ...CAPABILITIES.clocks.rules },
    subtunes, patterns, instruments, tables,
    extras: [
      ...(song.settings ? [{ kind: "gtultra-settings", element: "song", bytes: song.settings }] : []),
      ...(song.unplayed ?? []).flatMap((lists, s) => lists.map((list, v) => ({ kind: "unplayed-order-list", element: `subtune ${s + 1} channel ${v + 4}`, subtune: s, channel: v + 3, bytes: list }))),
      ...(song.trailer ? [{ kind: "trailing-bytes", element: "song", bytes: song.trailer }] : []),
    ],
  };
}

export interface GtProjectOutput { bytes: Uint8Array; classifications: Classified[] }

/** Command kinds whose `ref` only says where the source shares the value; the value itself is what is written. */
const SHARING = new Set(["slide", "portamento", "vibrato", "tempo"]);

/** An element without what a file does not have to keep: the source bytes, the sharing of speed values and name padding. */
function musical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(musical);
  if (!value || typeof value !== "object" || ArrayBuffer.isView(value)) return value;
  const kind = (value as { kind?: string }).kind;
  return Object.fromEntries(Object.entries(value)
    .filter(([key, v]) => v !== undefined && key !== "origin" && key !== "implicit" && !(key === "ref" && kind && SHARING.has(kind)))
    .map(([key, v]) => [key, musical(v)]));
}

const musicalInstrument = ({ name, vibrato, restart, ...rest }: Instrument): unknown => musical({
  ...rest, name: name.text, vibrato: { shape: vibrato.shape, delay: vibrato.delay },
  restart: restart && (restart.gateOff || restart.envelope || restart.control !== null) ? restart : null,
});

interface Placed {
  /** The project as GoatTracker stores it: one table of each kind, patterns of at most 128 rows. */
  project: TrackerProject;
  allocations: Record<GtKind, Allocation>;
  parts: Map<number, number[]>;
}

/** Moves every table position to where the one table of its kind holds it, and splits long patterns. */
function place(source: TrackerProject): Placed {
  const own = source.source.format === "goattracker" && !source.source.translatedFrom;
  const { project: split, parts } = splitPatterns(source, CAPABILITIES.patterns.rows);
  const allocations = Object.fromEntries(KINDS.map((kind) => {
    const tables = own ? source.tables : source.tables.map((t): Table => ({ ...t, entries: t.entries.map((e) => (e.kind === "raw" ? e.meaning : e)) }));
    return [kind, allocateTables(tables, kind, CAPABILITIES.tables[kind]!.entries)];
  })) as Record<GtKind, Allocation>;
  const ref = (at: TableRef): TableRef => KINDS.reduce((found, kind, t) => (allocations[kind].bases.has(at.table) ? allocatedRef(at, allocations[kind].bases, t) : found), at);
  const command = (c: Command): Command => {
    if (c.kind === "raw" && !own) throw new InterchangeInputError(`GoatTracker has no command for ${JSON.stringify(c)}`);
    if (c.kind === "table") return c.relative || !c.ref ? c : { ...c, ref: ref(c.ref) };
    return SHARING.has(c.kind) && "ref" in c && c.ref ? { ...c, ref: ref(c.ref) } as Command : c;
  };
  const entry = (e: TableEntry): TableEntry => (e.kind === "command" ? { ...e, command: command(e.command) } : e);
  for (const kind of KINDS) allocations[kind] = { ...allocations[kind], entries: allocations[kind].entries.map(entry) };
  const row = ({ note, commands, ...rest }: Row): Row => ({
    ...rest, note,
    // A note that does not start the instrument is a note with an immediate portamento here.
    commands: note.kind === "on" && !note.restart && !commands.length ? [{ kind: "portamento", rate: "immediate", lasts: "row" }] : commands.map(command),
  });
  const channel = (c: Channel): Channel => ({
    ...c,
    order: c.order.map((e) => (e.commands ? { ...e, commands: e.commands.map(command) } : e)),
    ...(c.tail?.commands ? { tail: { ...c.tail, commands: c.tail.commands.map(command) } } : {}),
  });
  return {
    allocations, parts,
    project: {
      ...split,
      patterns: split.patterns.map((p) => ({ ...p, rows: p.rows.map(row) })),
      instruments: split.instruments.map((i) => ({
        ...i,
        tables: Object.fromEntries(Object.entries(i.tables).map(([kind, at]) => [kind, ref(at)])),
        vibrato: { ...i.vibrato, ...(i.vibrato.ref ? { ref: ref(i.vibrato.ref) } : {}) },
      })),
      subtunes: split.subtunes.map((s) => ({ ...s, channels: s.channels.map(channel) })),
    },
  };
}

/** What became of each source element, from the written file read with the reader of this format. */
function classify(source: TrackerProject, placed: Placed, bytes: Uint8Array): Classified[] {
  const written = readGoatTrackerProject(bytes, { callsPerFrame: source.callsPerFrame });
  const out: Classified[] = [];
  const own = source.source.format === "goattracker" && !source.source.translatedFrom;

  for (const table of source.tables) {
    const t = (KINDS as readonly string[]).indexOf(table.kind);
    const name = source.tables.filter((other) => other.kind === table.kind).length > 1 ? `${table.kind} table ${table.id}` : `${table.kind} table`;
    if (t < 0) {
      out.push({ element: name, classification: "UNSUPPORTED", code: LossCode.COMMAND_DROPPED, effect: `the ${name} is not written: GoatTracker has no ${table.kind} table.` });
      continue;
    }
    const base = placed.allocations[table.kind as GtKind].bases.get(table.id)!;
    const expected = table.entries.map((e) => relocateEntry(!own && e.kind === "raw" ? e.meaning : e, base));
    const actual = written.tables[t]!.entries.slice(base, base + table.entries.length);
    // Commands of a wave table name positions, which move with their tables.
    const moved = placed.allocations[table.kind as GtKind].entries.slice(base, base + table.entries.length);
    const rows = expected.map((e, i) => (e.kind === "command" ? moved[i]! : e));
    out.push(compared(name, musical(rows), musical(actual), { moved: base > 0, code: LossCode.COMMAND_DROPPED }));
  }

  const patternOf = new Map(placed.project.patterns.map((p) => [p.id, p]));
  const writtenOf = new Map(written.patterns.map((p) => [p.id, p]));
  for (const pattern of source.patterns) {
    if (pattern.implicit && isDeepStrictEqual(pattern.rows, emptyRows())) continue;
    const ids = placed.parts.get(pattern.id) ?? [pattern.id];
    const rows = ids.flatMap((id) => patternOf.get(id)!.rows);
    const actual = ids.flatMap((id) => writtenOf.get(id)?.rows ?? []);
    const moved = ids.length > 1 || !isDeepStrictEqual(rows, pattern.rows);
    out.push(compared(`pattern ${pattern.id}`, musical({ name: pattern.name, rows }), musical({ name: writtenOf.get(pattern.id)?.name, rows: actual }), { moved, code: LossCode.COMMAND_DROPPED }));
  }

  const instruments = new Map(written.instruments.map((i) => [i.id, i]));
  const speeds = new SpeedTable([]);
  for (const instrument of placed.project.instruments) {
    const actual = instruments.get(instrument.id);
    // An instrument that the source did not store and that nothing names any more needs no place.
    if (!actual && instrument.implicit) continue;
    const moved = !isDeepStrictEqual(instrument.tables, source.instruments.find((i) => i.id === instrument.id)!.tables);
    out.push(compared(`instrument ${instrument.id}`, musicalInstrument(instrument), musicalInstrument(actual ?? instrumentOf(emptyGt(), instrument.id, speeds)), { moved, code: LossCode.INSTRUMENT_SIMPLIFIED }));
  }

  placed.project.subtunes.forEach((subtune, s) => {
    subtune.channels.forEach((channel, v) => {
      const moved = !isDeepStrictEqual(channel.order, source.subtunes[s]!.channels[v]!.order);
      out.push(compared(`order list ${s + 1}.${v + 1}`, musical(channel), musical(written.subtunes[s]!.channels[v]), { moved }));
    });
    const tempo = written.subtunes[s]!.tempo.cycle;
    if (!isDeepStrictEqual(subtune.tempo.cycle, tempo)) {
      out.push({ element: `subtune ${s + 1} start tempo`, classification: "APPROXIMATE", code: LossCode.TEMPO_SIMPLIFIED, effect: `subtune ${s + 1} starts with rows of ${tempo.join(" and ")} calls instead of ${subtune.tempo.cycle.join(" and ")}: a GoatTracker file has one start tempo, in instrument 63.` });
    }
  });

  out.push(compared("player timing", musical({ advance: source.advance, rules: source.rules }), musical({ advance: written.advance, rules: written.rules })));
  for (const [element, value] of [["clock", source.clock], ["SID models", source.sidModels]] as const) {
    if (value !== undefined) out.push({ element, classification: "UNSUPPORTED", code: LossCode.METADATA_DROPPED, effect: `the ${element} of the song is not stored in a GoatTracker file.` });
  }
  for (const extra of source.extras) {
    if (written.extras.some((e) => e.kind === extra.kind && e.subtune === extra.subtune && e.channel === extra.channel && Buffer.from(e.bytes).equals(extra.bytes))) continue;
    out.push({ element: `${extra.kind} of ${extra.element}`, classification: "UNSUPPORTED", code: LossCode.METADATA_DROPPED, effect: `the ${extra.kind} of ${extra.element} is not written.` });
  }

  for (const id of ["title", "author", "copyright"] as const) {
    out.push(written.texts[id].text === source.texts[id].text ? exact(id) : { element: id, classification: "APPROXIMATE", code: LossCode.METADATA_DROPPED, effect: `the ${id} is cut to the 31 characters of the field.` });
  }
  out.push(own && source.source.version !== "GTS5"
    ? { element: "format version", classification: "EQUIVALENT", code: LossCode.FORMAT_UPGRADED, effect: `the ${source.source.version} song is written as GTS5, converted as GoatTracker converts it on load.` }
    : exact("format version"));
  return out;
}

export function writeGoatTrackerProject(source: TrackerProject): GtProjectOutput {
  const problems = projectProblems(source);
  if (problems.length) throw new InterchangeInputError(`the tracker project is not consistent: ${problems.slice(0, 3).join("; ")}`);
  const channels = source.sids * 3;
  if (source.sids !== 1 && source.sids !== 2) throw new InterchangeInputError("a GoatTracker song is written for one SID or two");
  if (!source.subtunes.length || source.subtunes.length > GT.MAX_SONGS) throw new InterchangeInputError(`a GoatTracker file holds 1 to ${GT.MAX_SONGS} subtunes`);
  const own = source.source.format === "goattracker" && !source.source.translatedFrom;
  const placed = place(source);
  const { project, allocations } = placed;

  // The speed table first: commands, instruments and wave table commands find or add their entries in it.
  const speeds = new SpeedTable(allocations.speed.entries.map((e) => encodeEntry(e, new SpeedTable([]))));
  const ltable = KINDS.map(() => new Uint8Array(GT.MAX_TABLELEN)), rtable = KINDS.map(() => new Uint8Array(GT.MAX_TABLELEN));
  const tableLengths = [0, 0, 0, 0];
  for (const t of [GT.WTBL, GT.PTBL, GT.FTBL]) {
    const { entries } = allocations[KINDS[t]!];
    entries.forEach((entry, i) => { [ltable[t]![i], rtable[t]![i]] = encodeEntry(entry, speeds); });
    tableLengths[t] = entries.length;
  }

  const instruments = Array.from({ length: GT.MAX_INSTR }, emptyGt);
  let instrumentCount = 0;
  for (const instrument of project.instruments) {
    if (!(instrument.id >= 1 && instrument.id < GT.MAX_INSTR)) throw new InterchangeInputError(`GoatTracker has instruments 1 to ${GT.MAX_INSTR - 1}, not ${instrument.id}`);
    const gt = gtInstrument(instrument, speeds);
    instruments[instrument.id] = gt;
    // An instrument that the source did not store stays unstored while it is unchanged.
    if (instrument.implicit && isDeepStrictEqual(instrumentOf(gt, instrument.id, speeds), instrumentOf(emptyGt(), instrument.id, speeds))) continue;
    instrumentCount = Math.max(instrumentCount, instrument.id);
  }

  const patterns: Uint8Array[] = [];
  const unchanged = (p: Pattern): boolean => p.implicit === true && isDeepStrictEqual(p.rows, emptyRows());
  const count = project.patterns.reduce((n, p) => (unchanged(p) ? n : Math.max(n, p.id + 1)), 0);
  if (count > GT.MAX_PATT) throw new InterchangeInputError(`GoatTracker has ${GT.MAX_PATT} patterns`);
  for (let id = 0; id < count; id++) {
    const rows = project.patterns.find((p) => p.id === id)?.rows ?? emptyRows();
    const origin = own ? project.patterns.find((p) => p.id === id)?.origin?.bytes : undefined;
    patterns.push(origin && isDeepStrictEqual(decodeRows(origin, speeds.at), rows) ? origin : Uint8Array.from([...rows.flatMap((row) => encodeRow(row, speeds)), GT.ENDPATT, 0, 0, 0]));
  }

  const songs = project.subtunes.map((subtune, s) => {
    if (subtune.channels.length !== channels) throw new InterchangeInputError(`subtune ${s + 1} has ${subtune.channels.length} channels; the song has ${channels}`);
    return subtune.channels.map((channel, v) => {
      const { origin, ...model } = channel;
      return own && origin && isDeepStrictEqual(decodeOrder(origin.bytes), model) ? origin.bytes : encodeOrder(channel, `order list ${s + 1}.${v + 1}`);
    });
  });

  speeds.entries.forEach(([l, r], i) => { ltable[GT.STBL]![i] = l; rtable[GT.STBL]![i] = r; });
  tableLengths[GT.STBL] = speeds.entries.length;

  const extra = (kind: string): Uint8Array | undefined => (own ? project.extras.find((e) => e.kind === kind)?.bytes : undefined);
  const unplayedLists = own ? project.extras.filter((e) => e.kind === "unplayed-order-list") : [];
  const unplayed = unplayedLists.length
    ? songs.map((_, s) => [3, 4, 5].map((channel) => unplayedLists.find((e) => e.subtune === s && e.channel === channel)?.bytes ?? Uint8Array.of(GT.LOOPSONG, 0)))
    : undefined;
  const texts = [project.texts.title, project.texts.author, project.texts.copyright];
  const settings = extra("gtultra-settings"), trailer = extra("trailing-bytes");
  const bytes = writeGoatTracker({
    name: texts[0]!.text, author: texts[1]!.text, copyright: texts[2]!.text,
    textBytes: texts.map((t) => t.raw ?? new Uint8Array(0)) as NonNullable<GtSong["textBytes"]>,
    songs, instruments, instrumentCount, ltable, rtable, tableLengths, patterns,
    ...(settings ? { settings } : {}), ...(unplayed ? { unplayed } : {}), ...(trailer ? { trailer } : {}),
  });
  return { bytes, classifications: classify(source, placed, bytes) };
}
