// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDWave Player Exception.
// GoatTracker songs and the tracker project model. The byte meanings follow the table and command semantics of
// GoatTracker 2.77 (src/gplay.c); no source is copied. Every byte that the model does not express exactly is kept as a
// raw entry or command, so the model can be written back without the source bytes. `origin` only preserves encodings that
// mean the same as another one (a repeated transposition, the unused bytes of an end row).

import { isDeepStrictEqual } from "node:util";
import { InterchangeInputError } from "../errors.js";
import { GT, gtText, parseGoatTracker, patternLength, writeGoatTracker, type GtInstrument, type GtSong } from "../goattracker.js";
import { LossCode } from "../loss.js";
import { exact, type Classified } from "./classification.js";
import {
  projectProblems, type Channel, type Command, type Instrument, type Note, type OrderEntry, type Pattern, type Rate, type Row, type Table,
  type TableEntry, type TableKind, type TrackerProject, type TrackerText, type VibratoShape,
} from "./model.js";

const KINDS: readonly TableKind[] = ["wave", "pulse", "filter", "speed"];
/** Rows of a pattern that an order list names and the file does not store. */
const IMPLICIT_ROWS = 64;
const signed = (v: number): number => (v < 0x80 ? v : v - 256);

type Speed = [left: number, right: number];
/** The speed table as pairs, by position from 0. */
type Speeds = (position: number) => Speed;

// The value that the speed table entry at a position has for each of its three uses.
const portaRate = ([l, r]: Speed): Rate => (l & 0x80 ? { unit: "semitone", shift: r } : { unit: "register", value: (l << 8) | r });
const vibratoShape = ([l, r]: Speed): VibratoShape => ({ depth: l & 0x80 ? { unit: "semitone", shift: r } : { unit: "register", value: r }, calls: l & 0x7f });
const funkCycle = ([l, r]: Speed): number[] => [l, r];

const portaBytes = (rate: Rate): Speed => (rate.unit === "semitone" ? [0x80, rate.shift] : [rate.value >> 8, rate.value & 255]);
const vibratoBytes = ({ depth, calls }: VibratoShape): Speed => (depth.unit === "semitone" ? [0x80 | calls, depth.shift] : [calls, depth.value]);

function decodeCommand(code: number, data: number, speed: Speeds): Command {
  const ref = data - 1;
  switch (code) {
    case GT.CMD_PORTAUP: case GT.CMD_PORTADOWN: {
      const direction = code === GT.CMD_PORTAUP ? "up" : "down";
      return data ? { kind: "slide", direction, rate: portaRate(speed(ref)), ref } : { kind: "slide", direction, rate: null };
    }
    case GT.CMD_TONEPORTA: return data ? { kind: "portamento", rate: portaRate(speed(ref)), ref } : { kind: "portamento", rate: "immediate" };
    case GT.CMD_VIBRATO: return data ? { kind: "vibrato", shape: vibratoShape(speed(ref)), ref } : { kind: "vibrato", shape: null };
    case GT.CMD_SETAD: return { kind: "envelope", attack: data >> 4, decay: data & 15 };
    case GT.CMD_SETSR: return { kind: "envelope", sustain: data >> 4, release: data & 15 };
    case GT.CMD_SETWAVE: return { kind: "waveform", value: data };
    case GT.CMD_SETWAVEPTR: case GT.CMD_SETPULSEPTR: case GT.CMD_SETFILTERPTR:
      return { kind: "table", table: (["wave", "pulse", "filter"] as const)[code - GT.CMD_SETWAVEPTR]!, position: data ? ref : null };
    case GT.CMD_SETFILTERCTRL: return { kind: "filter", resonance: data >> 4, route: data & 15 };
    case GT.CMD_SETFILTERCUTOFF: return { kind: "filter", cutoff: data };
    case GT.CMD_SETMASTERVOL: return data < 16 ? { kind: "volume", value: data } : { kind: "raw", code, value: data };
    case GT.CMD_FUNKTEMPO: return data ? { kind: "tempo", scope: "all", cycle: funkCycle(speed(ref)), ref } : { kind: "tempo", scope: "all", cycle: null };
    case GT.CMD_SETTEMPO: {
      const scope = data & 0x80 ? "voice" : "all", value = data & 0x7f;
      return value < 2 ? { kind: "tempo", scope, cycle: null, start: value } : { kind: "tempo", scope, cycle: [value] };
    }
    default: return { kind: "raw", code, value: data };
  }
}

/** The speed table while a song is written: an entry is found again by its value, or added. */
class SpeedTable {
  constructor(readonly entries: Speed[]) {}
  at: Speeds = (position) => this.entries[position] ?? [0, 0];
  /** The parameter byte for a value: `ref` while the entry there still has it, else an entry with these bytes. */
  parameter<T>(ref: number | undefined, value: T, decode: (entry: Speed) => T, bytes: Speed): number {
    if (ref !== undefined && isDeepStrictEqual(decode(this.at(ref)), value)) return ref + 1;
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
    case "vibrato": return [GT.CMD_VIBRATO, c.shape ? speeds.parameter(c.ref, c.shape, vibratoShape, vibratoBytes(c.shape)) : 0];
    case "envelope":
      if (c.attack !== undefined && c.decay !== undefined && c.sustain === undefined && c.release === undefined) return [GT.CMD_SETAD, nibbles(c.attack, c.decay, "attack and decay")];
      if (c.sustain !== undefined && c.release !== undefined && c.attack === undefined && c.decay === undefined) return [GT.CMD_SETSR, nibbles(c.sustain, c.release, "sustain and release")];
      return unsupported(c);
    case "waveform": return [GT.CMD_SETWAVE, byte(c.value, "waveform")];
    case "table": return [GT.CMD_SETWAVEPTR + ["wave", "pulse", "filter"].indexOf(c.table), c.position === null ? 0 : byte(c.position + 1, "table position")];
    case "filter":
      if (c.cutoff !== undefined && c.resonance === undefined && c.route === undefined && c.mode === undefined) return [GT.CMD_SETFILTERCUTOFF, byte(c.cutoff, "cutoff")];
      if (c.resonance !== undefined && c.route !== undefined && c.cutoff === undefined && c.mode === undefined) return [GT.CMD_SETFILTERCTRL, nibbles(c.resonance, c.route, "resonance and routing")];
      return unsupported(c);
    case "volume": return c.value >= 0 && c.value < 16 ? [GT.CMD_SETMASTERVOL, c.value] : unsupported(c);
    case "tempo": {
      const voice = c.scope === "voice" ? 0x80 : 0;
      if (c.cycle === null) return c.start === undefined ? (voice ? unsupported(c) : [GT.CMD_FUNKTEMPO, 0]) : [GT.CMD_SETTEMPO, voice | c.start];
      if (c.cycle.length === 1 && c.cycle[0]! >= 2 && c.cycle[0]! < 128) return [GT.CMD_SETTEMPO, voice | c.cycle[0]!];
      if (c.cycle.length === 2 && !voice) return [GT.CMD_FUNKTEMPO, speeds.parameter(c.ref, c.cycle, funkCycle, [c.cycle[0]!, c.cycle[1]!])];
      return unsupported(c);
    }
    case "raw": return [c.code, byte(c.value, "command parameter")];
    case "delay": return unsupported(c);
  }
}

function decodeEntry(kind: TableKind, l: number, r: number, speed: Speeds): TableEntry {
  if (kind === "speed") return { kind: "speed", left: l, right: r };
  if (l === 0xff) return r ? { kind: "jump", jump: r - 1 } : { kind: "end" };
  if (kind === "wave") {
    if (l >= 0xf0) return { kind: "command", command: decodeCommand(l & 15, r, speed) };
    const pitch = r === 0x80 ? "hold" : r < 0x60 ? { rel: r } : r < 0x80 ? { rel: r - 0x80 } : { abs: r - 0x80 };
    return { kind: "wave", delay: l < 0x10 ? l : 0, control: l < 0x10 ? null : l >= 0xe0 ? l & 15 : l, pitch };
  }
  if (kind === "pulse") return l >= 0x80 ? { kind: "pulse", set: ((l & 15) << 8) | r } : { kind: "pulse", add: signed(r), calls: l };
  if (l >= 0x80) return { kind: "filter-control", mode: l & 0x70, resonance: r >> 4, route: r & 15 };
  return l ? { kind: "filter", add: signed(r), calls: l } : { kind: "filter", cutoff: r };
}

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
      const { delay, control, pitch } = entry;
      if (delay && (control !== null || delay > 15)) throw new InterchangeInputError("a GoatTracker wave table waits at most 15 calls, on a row without a waveform");
      if (control !== null && control >= 0xe0) throw new InterchangeInputError(`a GoatTracker wave table cannot hold the waveform ${control}`);
      const right = pitch === "hold" ? 0x80 : "rel" in pitch ? (pitch.rel < 0 ? 0x80 + pitch.rel : pitch.rel) : "abs" in pitch ? 0x80 + pitch.abs : -1;
      return [control === null ? delay : control < 0x10 ? 0xe0 | control : control, byte(right, "wave table pitch")];
    }
    case "pulse": return "set" in entry ? [0x80 | (entry.set >> 8), entry.set & 255] : [byte(entry.calls, "pulse time"), entry.add & 255];
    case "filter-control": return [0x80 | (entry.mode & 0x70), nibbles(entry.resonance, entry.route, "resonance and routing")];
    case "filter": return "cutoff" in entry ? [0, byte(entry.cutoff, "cutoff")] : [byte(entry.calls, "filter time"), entry.add & 255];
  }
}

/** A table entry, or the two bytes themselves when the typed entry would be written differently. */
function tableEntry(kind: TableKind, l: number, r: number, speeds: SpeedTable): TableEntry {
  const entry = decodeEntry(kind, l, r, speeds.at);
  const [a, b] = encodeEntry(entry, speeds);
  return a === l && b === r ? entry : { kind: "raw", left: l, right: r };
}

const decodeNote = (value: number): Note => (value >= GT.FIRSTNOTE && value <= GT.LASTNOTE ? { kind: "on", pitch: value - GT.FIRSTNOTE }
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
    case "tie": throw new InterchangeInputError("a GoatTracker tie is a note with an immediate portamento");
  }
}

function decodeRow(bytes: Uint8Array, at: number, speed: Speeds): Row {
  const [note, instrument, command, data] = [bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!];
  return { note: decodeNote(note), ...(instrument ? { instrument } : {}), commands: command || data ? [decodeCommand(command, data, speed)] : [] };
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
  return { order, loop: target < at ? places[target]! : null, ...(transpose === undefined ? {} : { tail: { transpose } }) };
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
  return {
    id, name: nameOf(gt.name, gt.nameBytes),
    envelope: [gt.ad >> 4, gt.ad & 15, gt.sr >> 4, gt.sr & 15],
    start: { control: first && first < 0xfe ? first : null, gate: first === 0xff ? true : first === 0xfe ? false : null },
    restart: { calls: gt.gatetimer & 0x3f, gateOff: !(gt.gatetimer & 0x40), envelope: gt.gatetimer & 0x80 ? null : "player", control: null },
    vibrato: { ...(vibrato ? { shape: vibratoShape(speeds.at(vibrato - 1)), ref: vibrato - 1 } : { shape: null }), delay: gt.vibdelay },
    tables,
  };
}

function gtInstrument(instrument: Instrument, speeds: SpeedTable): GtInstrument {
  const where = `instrument ${instrument.id}`;
  const [attack, decay, sustain, release] = instrument.envelope;
  const { control, gate } = instrument.start;
  if (control !== null && (gate !== null || control < 1 || control >= 0xfe)) throw new InterchangeInputError(`${where}: GoatTracker writes a first waveform of 1 to 253, or switches the gate`);
  const restart = instrument.restart ?? { calls: 0, gateOff: false, envelope: null, control: null };
  if (restart.control !== null || typeof restart.envelope === "object" && restart.envelope !== null || !(restart.calls >= 0 && restart.calls < 64)) {
    throw new InterchangeInputError(`${where}: GoatTracker restarts a note up to 63 calls before it, with the envelope of the player`);
  }
  const pointer = (kind: "wave" | "pulse" | "filter"): number => {
    const ref = instrument.tables[kind];
    return ref ? byte(ref.position + 1, "table position") : 0;
  };
  const { shape, ref, delay } = instrument.vibrato;
  return {
    ad: nibbles(attack, decay, "attack and decay"), sr: nibbles(sustain, release, "sustain and release"),
    ptr: [pointer("wave"), pointer("pulse"), pointer("filter"), shape ? speeds.parameter(ref, shape, vibratoShape, vibratoBytes(shape)) : 0],
    vibdelay: byte(delay, "vibrato delay"),
    gatetimer: restart.calls | (restart.gateOff ? 0 : 0x40) | (restart.envelope === null ? 0x80 : 0),
    firstwave: control ?? (gate === true ? 0xff : gate === false ? 0xfe : 0),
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
      id: t, kind, capacity: GT.MAX_TABLELEN,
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
    subtunes, patterns, instruments, tables,
    extras: [
      ...(song.settings ? [{ kind: "gtultra-settings", element: "song", bytes: song.settings }] : []),
      ...(song.unplayed ?? []).flatMap((lists, s) => lists.map((list, v) => ({ kind: "unplayed-order-list", element: `subtune ${s + 1} channel ${v + 4}`, bytes: list }))),
      ...(song.trailer ? [{ kind: "trailing-bytes", element: "song", bytes: song.trailer }] : []),
    ],
  };
}

export interface GtProjectOutput { bytes: Uint8Array; classifications: Classified[] }

export function writeGoatTrackerProject(project: TrackerProject): GtProjectOutput {
  const problems = projectProblems(project);
  if (problems.length) throw new InterchangeInputError(`the tracker project is not consistent: ${problems.slice(0, 3).join("; ")}`);
  const channels = project.sids * 3;
  if (project.sids !== 1 && project.sids !== 2) throw new InterchangeInputError("a GoatTracker song is written for one SID or two");
  if (!project.subtunes.length || project.subtunes.length > GT.MAX_SONGS) throw new InterchangeInputError(`a GoatTracker file holds 1 to ${GT.MAX_SONGS} subtunes`);
  const classifications: Classified[] = [];

  // The speed table first: commands, instruments and wave table commands find or add their entries in it.
  const speedTable = project.tables.find((t) => t.kind === "speed");
  const speeds = new SpeedTable((speedTable?.entries ?? []).map((e) => encodeEntry(e, new SpeedTable([]))));
  const ltable = KINDS.map(() => new Uint8Array(GT.MAX_TABLELEN)), rtable = KINDS.map(() => new Uint8Array(GT.MAX_TABLELEN));
  const tableLengths = [0, 0, 0, 0];
  for (const table of project.tables) {
    const t = KINDS.indexOf(table.kind);
    classifications.push(exact(`${table.kind} table`));
    if (t === GT.STBL) continue;
    if (table.entries.length > GT.MAX_TABLELEN) throw new InterchangeInputError(`the ${table.kind} table holds at most ${GT.MAX_TABLELEN} entries`);
    table.entries.forEach((entry, i) => { [ltable[t]![i], rtable[t]![i]] = encodeEntry(entry, speeds); });
    tableLengths[t] = table.entries.length;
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
    classifications.push(exact(`instrument ${instrument.id}`));
  }

  const patterns: Uint8Array[] = [];
  const unchanged = (p: Pattern): boolean => p.implicit === true && isDeepStrictEqual(p.rows, emptyRows());
  const count = project.patterns.reduce((n, p) => (unchanged(p) ? n : Math.max(n, p.id + 1)), 0);
  if (count > GT.MAX_PATT) throw new InterchangeInputError(`GoatTracker has ${GT.MAX_PATT} patterns`);
  for (let id = 0; id < count; id++) {
    const pattern = project.patterns.find((p) => p.id === id);
    const rows = pattern?.rows ?? emptyRows();
    if (rows.length > GT.MAX_PATTROWS) throw new InterchangeInputError(`pattern ${id} has ${rows.length} rows; GoatTracker holds ${GT.MAX_PATTROWS}`);
    const origin = pattern?.origin?.bytes;
    patterns.push(origin && isDeepStrictEqual(decodeRows(origin, speeds.at), rows) ? origin : Uint8Array.from([...rows.flatMap((row) => encodeRow(row, speeds)), GT.ENDPATT, 0, 0, 0]));
    if (pattern) classifications.push(exact(`pattern ${id}`));
  }

  const songs = project.subtunes.map((subtune, s) => {
    if (subtune.channels.length !== channels) throw new InterchangeInputError(`subtune ${s + 1} has ${subtune.channels.length} channels; the song has ${channels}`);
    return subtune.channels.map((channel, v) => {
      const where = `order list ${s + 1}.${v + 1}`;
      classifications.push(exact(where));
      const { origin, ...model } = channel;
      return origin && isDeepStrictEqual(decodeOrder(origin.bytes), model) ? origin.bytes : encodeOrder(channel, where);
    });
  });

  speeds.entries.forEach(([l, r], i) => { ltable[GT.STBL]![i] = l; rtable[GT.STBL]![i] = r; });
  tableLengths[GT.STBL] = speeds.entries.length;

  const tempo = startTempo(instruments, project.callsPerFrame);
  project.subtunes.forEach((subtune, s) => {
    if (!isDeepStrictEqual(subtune.tempo.cycle, [tempo])) {
      classifications.push({ element: `subtune ${s + 1} start tempo`, classification: "APPROXIMATE", code: LossCode.TEMPO_SIMPLIFIED, effect: `subtune ${s + 1} starts with rows of ${tempo} calls instead of ${subtune.tempo.cycle.join(" and ")}: a GoatTracker file has one start tempo, in instrument 63.` });
    }
  });

  const extra = (kind: string): Uint8Array | undefined => project.extras.find((e) => e.kind === kind)?.bytes;
  const unplayedLists = project.extras.filter((e) => e.kind === "unplayed-order-list").map((e) => e.bytes);
  const unplayed = unplayedLists.length ? songs.map((_, s) => unplayedLists.slice(s * 3, s * 3 + 3)) : undefined;
  if (project.source.format === "goattracker" && project.source.version !== "GTS5") {
    classifications.push({ element: "format version", classification: "EQUIVALENT", code: LossCode.FORMAT_UPGRADED, effect: `the ${project.source.version} song is written as GTS5, converted as GoatTracker converts it on load.` });
  } else classifications.push(exact("format version"));

  const texts = [project.texts.title, project.texts.author, project.texts.copyright];
  (["title", "author", "copyright"] as const).forEach((id, i) => {
    const { text, raw } = texts[i]!;
    const kept = raw && gtText(raw) === text || text.length < 32 && [...text].every((c) => c.charCodeAt(0) < 256);
    classifications.push(kept ? exact(id) : { element: id, classification: "APPROXIMATE", code: LossCode.METADATA_DROPPED, effect: `the ${id} is cut to the 31 characters of the field.` });
  });

  const settings = extra("gtultra-settings"), trailer = extra("trailing-bytes");
  const bytes = writeGoatTracker({
    name: texts[0]!.text, author: texts[1]!.text, copyright: texts[2]!.text,
    textBytes: texts.map((t) => t.raw ?? new Uint8Array(0)) as NonNullable<GtSong["textBytes"]>,
    songs, instruments, instrumentCount, ltable, rtable, tableLengths, patterns,
    ...(settings ? { settings } : {}), ...(unplayed ? { unplayed } : {}), ...(trailer ? { trailer } : {}),
  });
  return { bytes, classifications };
}
