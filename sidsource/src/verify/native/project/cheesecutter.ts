// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Elements of a mono CheeseCutter 2.x song, from `Song.open`, `Song.save` and `initialize` in `src/ct/base.d` and the
 * table and command semantics of `src/c64/player_v4.acme`. The file is "CC2" and a zlib stream that holds the 64 KiB
 * memory of the editor (player, tables and sequences), the song settings, the texts, the instrument names and the order
 * lists of 32 subtunes. Byte ranges refer to the inflated content. This is not the SIDSource parser.
 */

import { createHash } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import { elementNumber, INTRO_ROWS, PROBE_AD, PROBE_ROWS, PROBE_SR } from "./harness.js";
import { ByteMap, ProjectBuilder, ProjectReadError, broken, hex, notesBeforeInstrument, refList, rowTargets, segments, text, type Neutral, type Project } from "./model.js";

const HEADER = 0x10000, TITLE = HEADER + 261, NAMES = TITLE + 160, ORDERS = NAMES + 2048, END = ORDERS + 32 * 3 * 1024;
const POINTERS = 0xfa0;
const offset = { songsets: 3, playSpeed: 4, arp: 14, filter: 16, pulse: 17, instruments: 18, track1: 19, seqLo: 22, seqHi: 23, commands: 24, speed: 26, chords: 30, chordIndex: 32 };

type Inflated = { buffer: Buffer; engine: { bytesWritten: number } };

export function readCheeseCutterProject(bytes: Uint8Array): Project {
  if (String.fromCharCode(...bytes.subarray(0, 3)) !== "CC2") throw new ProjectReadError("no-adapter", "not a CheeseCutter 2 song");
  let inflated: Inflated;
  try {
    inflated = inflateSync(bytes.subarray(3), { info: true, maxOutputLength: 1 << 20 }) as unknown as Inflated;
  } catch {
    return broken("the compressed content is damaged");
  }
  const data = inflated.buffer;
  if (data.length < END) broken();
  const map = new ByteMap(data);
  const memory = data.subarray(0, HEADER);
  const project = new ProjectBuilder();
  const pointer = (n: number) => memory[POINTERS + 2 * n]! | (memory[POINTERS + 2 * n + 1]! << 8);

  const version = map.at(HEADER, 1)[0]!;
  if (version < 6 || version >= 128) throw new ProjectReadError("no-adapter", `CheeseCutter song revision ${version} (stereo or too old) has no reader`);
  project.add("format version", "version", version, { root: true });
  const [clock, multiplier, sidModel, fppres] = map.at(HEADER + 1, 4);
  project.add("clock", "setting", clock, { root: true });
  project.add("multiplier", "setting", multiplier, { root: true });
  project.add("SID model", "setting", sidModel, { root: true });
  project.add("fine-pitch setting", "setting", fppres, { root: true });
  const speeds = data.subarray(HEADER + 5, HEADER + 37);
  map.pad(HEADER + 5, 32);
  if (version > 10) project.add("row highlight", "setting", [...map.at(HEADER + 37, 2)], { root: true });
  map.pad(HEADER + 37, TITLE - HEADER - 37);

  const field = (id: "title" | "author" | "copyright" | "message", n: number): string => {
    const raw = map.at(TITLE + 32 * n, 32);
    const value = text(raw).replace(/ +$/, "");
    project.add(id, "text", value, { raw: hex(raw), root: true });
    return value;
  };
  const title = field("title", 0), author = field("author", 1), copyright = field("copyright", 2);
  field("message", 3);
  map.pad(TITLE + 128, NAMES - TITLE - 128);
  map.pad(NAMES + 1536, ORDERS - NAMES - 1536);
  map.pad(END, data.length - END);

  // Order lists: pairs of transposition and sequence; a first byte of $F0 or more ends the list and names its loop.
  const voiceAt = (subtune: number, voice: number) => ORDERS + (subtune * 3 + voice) * 1024;
  let subtunes = 1;
  for (let s = 0; s < 32; s++) {
    for (let v = 0; v < 3; v++) {
      const at = voiceAt(s, v);
      if (data[at + 1] !== 0 || data[at + 2] !== 0xf0 || data[at + 3] !== 0) subtunes = s + 1;
    }
  }
  const orders: { bytes: Uint8Array; entries: [number, number][]; end?: [number, number] }[] = [];
  for (let i = 0; i < subtunes * 3; i++) {
    const at = voiceAt(Math.floor(i / 3), i % 3);
    const entries: [number, number][] = [];
    let end: [number, number] | undefined;
    for (let j = 0; j < 512 && !end; j++) {
      const pair: [number, number] = [data[at + 2 * j]!, data[at + 2 * j + 1]!];
      if (pair[0] >= 0xf0) end = pair;
      else entries.push(pair);
    }
    const used = 2 * (entries.length + (end ? 1 : 0));
    orders.push({ bytes: map.at(at, used), entries, ...(end ? { end } : {}) });
    map.pad(at + used, 1024 - used);
  }
  map.pad(voiceAt(subtunes, 0), END - voiceAt(subtunes, 0));

  // The editor copies the first subtune over the track areas and the first speed over three player variables, and
  // rebuilds the chord index, when it loads a song.
  for (let v = 0; v < 3; v++) map.pad(pointer(offset.track1 + v), 0x400);
  map.pad(pointer(offset.songsets) + 6, 1);
  map.pad(pointer(offset.speed), 1);
  map.pad(pointer(offset.playSpeed), 1);
  map.pad(pointer(offset.chordIndex), 32);

  const seqLo = map.at(pointer(offset.seqLo), 128), seqHi = map.at(pointer(offset.seqHi), 128);
  const sequences = Array.from({ length: 128 }, (_, n) => {
    const at = seqLo[n]! | (seqHi[n]! << 8);
    let rows = 0;
    while (rows < 64 && memory[at + 4 * rows] !== 0xbf) rows++;
    const used = rows < 64 ? 4 * rows + 1 : 256;
    map.pad(at + used, 256 - used);
    return { rows: map.at(at, Math.min(used, HEADER - at)), count: rows, blank: rows === 1 && hex(memory.subarray(at, at + 4)) === "f0f06000" };
  });

  const instrumentAt = pointer(offset.instruments);
  const table = map.at(instrumentAt, 48 * 8);
  const instruments = Array.from({ length: 48 }, (_, n) => ({
    fields: Array.from({ length: 8 }, (_, c) => table[c * 48 + n]!),
    name: map.at(NAMES + 32 * n, 32),
  }));
  const wave = map.at(pointer(offset.arp), 512);
  const commands = map.at(pointer(offset.commands), 192);
  const pulse = map.at(pointer(offset.pulse), 256), filter = map.at(pointer(offset.filter), 256);
  const chords = map.at(pointer(offset.chords), 128);

  // What is referenced, so that blank rows and slots without a reference are free space instead of elements.
  const used = { instrument: new Set<number>(), command: new Set<number>(), sequence: new Set<number>(), wave: new Set<number>(), pulse: new Set<number>(), filter: new Set<number>() };
  for (const { entries } of orders) for (const [, n] of entries) used.sequence.add(n);
  for (const sequence of sequences) {
    for (let row = 0; row < sequence.count; row++) {
      const [instrument, , note, command] = sequence.rows.subarray(4 * row, 4 * row + 4);
      if (instrument! >= 0xc0 && instrument! < 0xf0) used.instrument.add(instrument! - 0xc0);
      if (note! < 0x60 || !command) continue;
      if (command < 0x40) used.command.add(command);
      else if (command < 0x60) used.pulse.add(command & 0x1f);
      else if (command < 0x80) used.filter.add(command & 0x1f);
    }
  }
  const instrumentUsed = instruments.map((i, n) => used.instrument.has(n) || i.fields.some((v) => v !== 0) || i.name.some((v) => v !== 0 && v !== 0x20));
  // Every voice starts with instrument 0 (`shinst` of player_v4.acme).
  const firstColumn = new Map<string, "note" | "instrument">();
  for (const [n, sequence] of sequences.entries()) {
    for (let row = 0; row < sequence.count; row++) {
      const [instrument, , note] = sequence.rows.subarray(4 * row, 4 * row + 3);
      const holds = instrument! >= 0xc0 && instrument! < 0xf0 ? "instrument" : note! % 0x60 >= 3 ? "note" : undefined;
      if (holds && !firstColumn.has(`${n}`)) firstColumn.set(`${n}`, holds);
    }
  }
  const starts = notesBeforeInstrument(orders.map(({ entries }) => entries.map(([, n]) => `${n}`)), firstColumn);
  for (const [n, { fields }] of instruments.entries()) {
    if (!instrumentUsed[n] && !(n === 0 && starts)) continue;
    used.filter.add(fields[4]!);
    used.pulse.add(fields[5]!);
    used.wave.add(fields[7]!);
  }
  for (let row = 0; row < 256; row++) if (wave[row] === 0x7f) used.wave.add(wave[256 + row]!);
  for (const [sweep, set] of [[pulse, used.pulse], [filter, used.filter]] as const) {
    for (let row = 0; row < 64; row++) if (sweep[4 * row + 3]! > 0 && sweep[4 * row + 3]! < 0x40) set.add(sweep[4 * row + 3]!);
  }

  const waveList = segments(256, (r) => wave[r] === 0x7e || wave[r] === 0x7f, (r) => wave[r] === 0 && wave[256 + r] === 0 && !used.wave.has(r));
  const sweepList = (sweep: Uint8Array, set: Set<number>) =>
    segments(64, (r) => sweep[4 * r + 3] !== 0, (r) => sweep.subarray(4 * r, 4 * r + 4).every((v) => v === 0) && !set.has(r));
  const pulseList = sweepList(pulse, used.pulse), filterList = sweepList(filter, used.filter);
  // Chords are numbered in the order of their end bytes ($80 plus the absolute loop position).
  const chordList = segments(128, (r) => chords[r]! >= 0x80).filter(([first, last]) => chords[last]! >= 0x80 || chords.subarray(first, last + 1).some((v) => v !== 0));

  const targets = { wave: rowTargets("wave program", waveList), pulse: rowTargets("pulse program", pulseList), filter: rowTargets("filter program", filterList), chord: rowTargets("chord table", chordList) };
  const chordRow = new Map<number, number>(chordList.map(([first], n) => [first, n]));
  type List = ReturnType<typeof refList>;
  const to = (list: List, name: "wave" | "pulse" | "filter", row: number): number | "@" => {
    const target = targets[name](row);
    return target ? list.ref(target.to, target.at) : row;
  };
  const chordTarget = (list: List, row: number, value: number): unknown => {
    const target = targets.chord(row);
    return target ? list.ref(`chord ${chordRow.get(Number(target.to.slice("chord table ".length)))! + 1}`, target.at) : value;
  };

  for (const [first, last] of waveList) {
    const refs = refList();
    const rows = [];
    for (let r = first; r <= last; r++) rows.push([wave[r], wave[r] === 0x7f ? to(refs, "wave", wave[256 + r]!) : wave[256 + r]]);
    project.add(`wave program ${first}`, "table", rows, { refs: refs.refs, numbered: first === 0 && starts });
  }
  for (const [name, sweep, list] of [["pulse", pulse, pulseList], ["filter", filter, filterList]] as const) {
    for (const [first, last] of list) {
      const refs = refList();
      const rows = [];
      for (let r = first; r <= last; r++) {
        const next = sweep[4 * r + 3]!;
        rows.push([sweep[4 * r], sweep[4 * r + 1], sweep[4 * r + 2], next > 0 && next < 0x40 ? to(refs, name, next) : next]);
      }
      // The player runs the sweep at row 0 before any instrument names one.
      project.add(`${name} program ${first}`, "table", rows, { refs: refs.refs, numbered: first === 0 });
    }
  }
  for (const [n, [first, last]] of chordList.entries()) {
    const refs = refList();
    const rows: unknown[] = [...chords.subarray(first, last + 1)];
    const terminator = chords[last]!;
    if (terminator >= 0x80) rows[rows.length - 1] = [0x80, chordTarget(refs, terminator & 0x7f, terminator & 0x7f)];
    // A speed below 2 reads the row lengths from the chord table at row 0, without naming a chord.
    project.add(`chord ${n + 1}`, "chord", rows, { refs: refs.refs, numbered: first === 0 });
  }
  for (let r = 0; r < 64; r++) {
    const row = [commands[r], commands[64 + r], commands[128 + r]];
    if (used.command.has(r) || row.some((v) => v !== 0)) project.add(`command ${r}`, "table", row);
  }

  const names: Neutral["instruments"] = [];
  for (const [n, { fields, name }] of instruments.entries()) {
    if (!instrumentUsed[n] && !(n === 0 && starts)) continue;
    const refs = refList();
    const value: unknown[] = [...fields];
    if (fields[4]! < 0x40) value[4] = to(refs, "filter", fields[4]!);
    if (fields[5]! < 0x40) value[5] = to(refs, "pulse", fields[5]!);
    value[7] = to(refs, "wave", fields[7]!);
    const label = text(name).replace(/ +$/, "");
    project.add(`instrument ${n}`, "instrument", [...value, label], { refs: refs.refs, raw: hex(name), root: n === 0 && starts, numbered: n === 0 && starts });
    if (instrumentUsed[n]) names.push({ id: `instrument ${n}`, name: label });
  }

  let patterns = 0;
  for (const [n, sequence] of sequences.entries()) {
    if (sequence.blank && !used.sequence.has(n)) continue;
    const refs = refList();
    const rows: unknown[] = [];
    const pitches: number[] = [];
    for (let row = 0; row < sequence.count; row++) {
      const [instrument, tie, note, command] = sequence.rows.subarray(4 * row, 4 * row + 4) as unknown as [number, number, number, number];
      const pitch = note % 0x60;
      if (pitch >= 3) pitches.push(pitch);
      let parameter: unknown = command;
      if (note >= 0x60 && command) {
        if (command < 0x40) parameter = refs.ref(`command ${command}`);
        else if (command < 0x60) parameter = ["pulse", to(refs, "pulse", command & 0x1f)];
        else if (command < 0x80) parameter = ["filter", to(refs, "filter", command & 0x1f)];
        else if (command < 0xa0) parameter = ["chord", project.has(`chord ${(command & 0x1f) + 1}`) ? refs.ref(`chord ${(command & 0x1f) + 1}`) : command & 0x1f];
      }
      rows.push([instrument >= 0xc0 && instrument < 0xf0 ? refs.ref(`instrument ${instrument - 0xc0}`) : instrument, tie, note, parameter]);
    }
    project.add(`pattern ${n}`, "pattern", rows, { refs: refs.refs, pitches });
    patterns++;
  }

  project.add("subtune count", "subtunes", subtunes, { root: true });
  project.add("SID count", "sids", 1, { root: true });
  for (let s = 0; s < subtunes; s++) project.add(`speed of subtune ${s + 1}`, "tempo", speeds[s], { root: true });
  const neutralChannels = orders.map(({ entries, end }, i) => {
    const subtune = Math.floor(i / 3), voice = i % 3;
    const id = `order list ${subtune + 1}.${voice + 1}`;
    const refs = refList();
    const value: unknown[] = [];
    const order: { pattern: string; transpose: number }[] = [];
    let transpose = 0;
    for (const [trans, n] of entries) {
      if (trans >= 0x80) transpose = trans - 0xa0;
      value.push([trans, project.has(`pattern ${n}`) ? refs.ref(`pattern ${n}`) : n]);
      order.push({ pattern: `pattern ${n}`, transpose });
    }
    if (end) value.push(end);
    project.add(id, "orderlist", value, { refs: refs.refs, root: true });
    return project.channel(subtune + 1, voice + 1, id, order, end ? ((end[0] & 0x0f) << 8) | end[1] : undefined);
  });

  // The rest of the memory is the player and its own data.
  const rest = Buffer.from(memory);
  const padded = map.padding();
  for (let i = 0; i < HEADER; i++) if (map.isClaimed(i)) rest[i] = 0;
  for (const { offset: from, length } of padded) if (from < HEADER) rest.fill(0, from, Math.min(HEADER, from + length));
  let next = 0;
  for (const { offset: from, length } of [...padded.filter((r) => r.offset < HEADER), { offset: HEADER, length: 0 }]) {
    if (from > next) map.at(next, from - next);
    next = from + length;
  }
  project.add("memory outside the song tables", "driver", createHash("sha256").update(rest).digest("hex"), { root: true });

  const out = project.finish("cheesecutter", {
    title, author, copyright, subtunes, sids: 1, instruments: names, patterns, channels: neutralChannels,
  }, map);
  const consumed = 3 + inflated.engine.bytesWritten;
  if (consumed < bytes.length) out.unexplained.push({ offset: consumed, length: bytes.length - consumed });
  out.probe = (id) => {
    const [kind, number] = elementNumber(id);
    const copy = Uint8Array.from(data);
    const at = (address: number, values: readonly number[]) => copy.set(values, address);
    const spare = (taken: number, from: number) => (taken === from ? from - 2 : from);
    let sequence: number | undefined, instrument = spare(kind === "instrument" ? number : -1, 47), command = 0;
    if (kind === "pattern") sequence = number;
    else if (kind === "instrument") instrument = number;
    else {
      // A canonical wave program at the end of the table, clear of the probed one.
      const rows = kind === "wave program" ? waveList.find(([first]) => first === number) : undefined;
      const own = rows && rows[1] >= 250 ? 240 : 250;
      const waveAt = pointer(offset.arp);
      at(waveAt + own, [0, 0x7e]);
      at(waveAt + 256 + own, [0x41, 0]);
      let wave = own, pulse = 0, filter = 0;
      if (kind === "wave program") wave = number;
      else if (kind === "pulse program") pulse = number;
      else if (kind === "filter program") filter = number;
      else if (kind === "command" && number > 0) command = number;
      else if (kind === "chord") command = 0x80 | (number - 1);
      else return undefined;
      const fields = [PROBE_AD, PROBE_SR, 0, 0x09, filter, pulse, 0, wave];
      for (const [c, v] of fields.entries()) copy[instrumentAt + c * 48 + instrument] = v;
    }
    const played = spare(sequence ?? -1, 127), silent = spare(sequence ?? -1, 126);
    const write = (n: number, rows: number[][]) => at(seqLo[n]! | (seqHi[n]! << 8), [...rows.flat(), 0xbf]);
    // The state of the player recurs only after a power of two of passes through the sequence (24,576 calls for 64
    // rows at speed 6), so the sequence has 64 rows.
    write(played, [...PROBE_ROWS, undefined, undefined].map((row) => [typeof row === "number" ? 0xc0 + instrument : 0xf0, 0xf0,
      0x60 + (row === undefined ? 0 : row === "off" ? 1 : row), typeof row === "number" ? command : 0]));
    // The silent voices loop one row, so that the state of the copy recurs soon.
    write(silent, [[0xf0, 0xf0, 0x60, 0]]);
    const intro = spare(sequence ?? -1, 125);
    write(intro, INTRO_ROWS.map((row) => [row === undefined ? 0xf0 : 0xc0, 0xf0, 0x60 + ((row as number | undefined) ?? 0), 0]));
    const first = sequence === undefined ? [0xa0, played] : [0xa0, intro, 0xa0, sequence];
    for (let v = 0; v < 3; v++) at(voiceAt(0, v), [...(v === 0 ? first : [0xa0, silent]), 0xf0, 0]);
    return Buffer.concat([bytes.subarray(0, 3), deflateSync(copy)]);
  };
  return out;
}
