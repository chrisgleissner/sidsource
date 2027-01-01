// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Elements of a GoatTracker or GTUltra song, from `loadsong` in `src/gsong.c` of GoatTracker 2.77, the table and order
 * list semantics of `src/gplay.c`, and the settings block that GTUltra appends. This is not the SIDSource parser.
 */

import { elementNumber, INTRO_ROWS, PROBE_AD, PROBE_ROWS, PROBE_SR } from "./harness.js";
import { ByteMap, ProjectBuilder, ProjectReadError, broken, hex, notesBeforeInstrument, refList, rowTargets, segments, text, type Neutral, type Project } from "./model.js";

const TABLES = ["wave table", "pulse table", "filter table", "speed table"] as const;
const REPEAT = 0xd0, TRANSDOWN = 0xe0, TRANSUP = 0xf0, FIRSTNOTE = 0x60, LASTNOTE = 0xbc;

export function readGoatTrackerProject(bytes: Uint8Array): Project {
  const map = new ByteMap(bytes);
  if (bytes.length < 4) broken();
  const magic = String.fromCharCode(...map.take(4));
  if (!["GTS!", "GTS2", "GTS3", "GTS4", "GTS5"].includes(magic)) throw new ProjectReadError("no-adapter", "not a GoatTracker song file");
  const old = magic === "GTS!", second = magic === "GTS2", current = !old && !second;
  const project = new ProjectBuilder();
  project.add("format version", "version", magic, { root: true });

  const field = (id: "title" | "author" | "copyright"): string => {
    const raw = map.take(32);
    project.add(id, "text", text(raw), { raw: hex(raw), root: true });
    return text(raw);
  };
  const title = field("title"), author = field("author"), copyright = field("copyright");

  const songs = map.u8();
  // A stereo song has six order lists per subtune, each ending with $FF and a position (`determinechannels` of GTUltra).
  const stereo = (): boolean => {
    let at = map.pos;
    for (let i = 0; i < songs * 6; i++) {
      const length = bytes[at]!;
      if (!(at + length + 1 < bytes.length) || length < 1 || bytes[at + length] !== 0xff || bytes[at + length + 1]! > length) return false;
      at += length + 2;
    }
    return songs > 0;
  };
  const channels = current && stereo() ? 6 : 3;
  const listsAt = map.pos;
  const lists: Uint8Array[] = [];
  for (let i = 0; i < songs * channels; i++) {
    const length = map.u8();
    lists.push(map.take(length + 1));
  }

  const instrumentsAt = map.pos;
  // Instruments and tables. References into tables are resolved after the tables are split into programs.
  type Instrument = { fields: number[]; name: Uint8Array; wave?: number[] };
  const instruments: Instrument[] = [];
  const instrumentCount = old ? 31 : map.u8();
  for (let i = 0; i < instrumentCount; i++) {
    if (old) {
      // ad, sr, pulse, pulse add, limit low, limit high, filter pointer, wave table bytes, name, wave table.
      const head = [...map.take(8)];
      const name = map.take(16);
      instruments.push({ fields: head.slice(0, 7), name, wave: [...map.take(head[7]!)] });
    } else {
      // GTS3 to GTS5: ad, sr, wave, pulse, filter and speed pointers, vibrato delay, gate timer, first wave.
      // GTS2: ad, sr, wave, pulse, filter pointers, vibrato delay, vibrato speed, gate timer, first wave.
      const fields = [...map.take(9)];
      instruments.push({ fields, name: map.take(16) });
    }
  }

  const left: Uint8Array[] = [], right: Uint8Array[] = [];
  if (!old) {
    for (let t = 0; t < (second ? 3 : 4); t++) {
      const rows = map.u8();
      left.push(map.take(rows));
      right.push(map.take(rows));
    }
  }
  // Table rows are numbered from 1; 0 means none. A program ends with $FF, whose right side is the jump target.
  const lists3 = [0, 1, 2].map((t) => segments(left[t]?.length ?? 0, (row) => left[t]![row] === 0xff));
  const targets = lists3.map((list, t) => rowTargets(TABLES[t]!, list));
  const speedRows = left[3]?.length ?? 0;

  /** A 1-based pointer into table `t`, or the number itself when it names no row. */
  const pointer = (list: ReturnType<typeof refList>, t: number, value: number): number | "@" => {
    if (t === 3) return value >= 1 && value <= speedRows ? list.ref(`speed table ${value - 1}`) : value;
    const target = value >= 1 ? targets[t]!(value - 1) : undefined;
    return target ? list.ref(target.to, target.at) : value;
  };
  /** The parameter of pattern command `cmd`, which wave table commands $F0 to $FE share. */
  const parameter = (list: ReturnType<typeof refList>, cmd: number, value: number): number | "@" => {
    if (!current) return value;
    if ((cmd >= 1 && cmd <= 4) || cmd === 0xe) return pointer(list, 3, value);
    if (cmd >= 8 && cmd <= 0xa) return pointer(list, cmd - 8, value);
    return value;
  };

  for (const [t, list] of lists3.entries()) {
    for (const [first, last] of list) {
      const refs = refList();
      const rows: unknown[] = [];
      for (let row = first; row <= last; row++) {
        const l = left[t]![row]!, r = right[t]![row]!;
        if (l === 0xff) rows.push([l, pointer(refs, t, r)]);
        else if (t === 0 && l >= 0xf0) rows.push([l, parameter(refs, l & 0x0f, r)]);
        else rows.push([l, r]);
      }
      project.add(`${TABLES[t]!} ${first}`, "table", rows, { refs: refs.refs });
    }
  }
  for (let row = 0; row < speedRows; row++) project.add(`speed table ${row}`, "table", [left[3]![row], right[3]![row]]);

  const neutralInstruments: Neutral["instruments"] = [];
  for (const [i, instrument] of instruments.entries()) {
    const { fields, name, wave } = instrument;
    // An envelope of instrument 63 other than 0 sets the start tempo (`initsong`).
    const numbered = i === 62 && fields[0] !== 0;
    if (old && fields.every((v) => v === 0) && wave!.length === 0 && name.every((v) => v === 0)) {
      continue;
    }
    const refs = refList();
    const value: unknown[] = old
      ? [...fields, wave]
      : [fields[0], fields[1], pointer(refs, 0, fields[2]!), pointer(refs, 1, fields[3]!), pointer(refs, 2, fields[4]!),
        ...(second ? [fields[5], fields[6]] : [pointer(refs, 3, fields[5]!), fields[6]]), fields[7], fields[8]];
    project.add(`instrument ${i + 1}`, "instrument", [...value, text(name)], { refs: refs.refs, raw: hex(name), root: numbered, numbered });
    neutralInstruments.push({ id: `instrument ${i + 1}`, name: text(name) });
  }

  const patternsAt = map.pos;
  const patternCount = map.u8();
  const firstColumn = new Map<string, "note" | "instrument">();
  const column = (pattern: string, instrument: number, note: boolean): void => {
    if (!firstColumn.has(pattern) && (instrument || note)) firstColumn.set(pattern, instrument ? "instrument" : "note");
  };
  for (let p = 0; p < patternCount; p++) {
    const length = map.u8();
    const width = old ? 3 : 4;
    // GTS! stores the length in bytes, the later versions in rows.
    const size = old ? length : length * width;
    const data = map.take(size);
    const refs = refList();
    const rows: unknown[] = [];
    const pitches: number[] = [];
    const count = Math.floor(size / width);
    for (let row = 0; row < count; row++) {
      const at = row * width;
      const note = data[at]!;
      if (row === count - 1 && note === 0xff) {
        // The end row holds only its note byte.
        map.pad(map.pos - size + at + 1, width - 1);
        rows.push([note]);
        continue;
      }
      if (old) {
        const instrument = data[at + 1]! >> 3;
        if (note < 0x5e) pitches.push(note);
        column(`pattern ${p}`, instrument, note < 0x5e);
        rows.push([note, instrument && project.has(`instrument ${instrument}`) ? refs.ref(`instrument ${instrument}`) : instrument, data[at + 1]! & 7, data[at + 2]!]);
        continue;
      }
      const instrument = data[at + 1]!, cmd = data[at + 2]!;
      if (note >= FIRSTNOTE && note <= LASTNOTE) pitches.push(note - FIRSTNOTE);
      column(`pattern ${p}`, instrument, note >= FIRSTNOTE && note <= LASTNOTE);
      rows.push([note, instrument && project.has(`instrument ${instrument}`) ? refs.ref(`instrument ${instrument}`) : instrument, cmd, parameter(refs, cmd, data[at + 3]!)]);
    }
    if (old && size % width) rows.push([...data.subarray(count * width)]);
    project.add(`pattern ${p}`, "pattern", rows, { refs: refs.refs, pitches });
  }

  const patternsEnd = map.pos;
  if (old) {
    const filters = map.take(256);
    project.add("filter table", "table", [...filters], { root: true });
  }

  let sids = channels / 3;
  if (current && bytes[map.pos] === 0x1f && map.pos + 18 <= bytes.length) {
    const settings = map.take(18);
    const view = new DataView(settings.buffer, settings.byteOffset, 18);
    sids = Math.ceil(view.getUint32(14, true) / 3);
    project.add("editor settings", "setting", [...settings.subarray(1)], { root: true });
  }

  project.add("subtune count", "subtunes", songs, { root: true });
  project.add("SID count", "sids", sids, { root: true });
  const neutralChannels = lists.map((list, i) => {
    const subtune = Math.floor(i / channels), voice = i % channels;
    const id = `order list ${subtune + 1}.${voice + 1}`;
    const refs = refList();
    const value: unknown[] = [];
    const order: { pattern: string; transpose: number }[] = [];
    let transpose = 0, repeat = 1, loop: number | undefined;
    const entryAt: number[] = [];
    for (let at = 0; at < list.length; at++) {
      const v = list[at]!;
      entryAt[at] = order.length;
      if (v === 0xff) {
        value.push(v, ...list.subarray(at + 1));
        loop = entryAt[list[at + 1] ?? 0];
        break;
      }
      if (v >= TRANSDOWN) transpose = v - TRANSUP;
      else if (v >= REPEAT) repeat = v - REPEAT + 1;
      else {
        const pattern = `pattern ${v}`;
        value.push(project.has(pattern) ? refs.ref(pattern) : v);
        for (let n = 0; n < repeat; n++) order.push({ pattern, transpose });
        repeat = 1;
        continue;
      }
      value.push(v);
    }
    project.add(id, "orderlist", value, { refs: refs.refs, root: true });
    return project.channel(subtune + 1, voice + 1, id, order, loop);
  });

  // Every channel starts with instrument 1.
  if (notesBeforeInstrument(neutralChannels.map((c) => c.order.map((e) => e.pattern)), firstColumn)) project.number("instrument 1");

  // A probe copy (V15) holds one subtune, the song's instruments, tables and patterns, and the patterns that play it.
  const probe = (id: string): Uint8Array | undefined => {
    // The copy adds three patterns, and from $D0 an order list value is a command.
    if (!current || patternCount + 3 > REPEAT) return undefined;
    const [kind, number] = elementNumber(id);
    const count = instruments.length;
    const extra: number[] = [];
    const tables = [0, 1, 2, 3].map((t) => ({ left: [...left[t]!], right: [...right[t]!] }));
    /** Appends a program and returns its 1-based pointer. */
    const program = (t: number, rows: [number, number][]): number => {
      const first = tables[t]!.left.length + 1;
      for (const [l, r] of rows) { tables[t]!.left.push(l); tables[t]!.right.push(r); }
      return first;
    };
    let played = 0, command = [0, 0] as number[], pattern: number | undefined;
    if (kind === "pattern") pattern = number;
    else if (kind === "instrument") played = number;
    else {
      // Instrument 63 sets the start tempo, so a song with 62 instruments has no free place.
      if (count >= 62) return undefined;
      const t = TABLES.indexOf(kind as (typeof TABLES)[number]);
      if (t < 0) return undefined;
      const wave = t === 0 ? number + 1 : program(0, [[t === 1 ? 0x41 : 0x21, 0], [0xff, 0]]);
      const pulse = t === 1 ? number + 1 : program(1, [[0x88, 0], [0xff, 0]]);
      const filter = t === 2 ? number + 1 : 0;
      extra.push(PROBE_AD, PROBE_SR, wave, pulse, filter, 0, 0, 2, 9, ...new Array<number>(16).fill(0));
      played = count + 1;
      // A speed table row is read by the portamento and vibrato commands.
      if (t === 3) command = [number + 1, number + 1];
    }
    if (tables.some((t) => t.left.length > 255)) return undefined;
    const rows = PROBE_ROWS.map((row, i) => {
      const note = row === undefined ? 0xbd : row === "off" ? 0xbe : FIRSTNOTE + row;
      const [speed] = command;
      // Portamento up and then vibrato while the long middle note is held.
      const effect = !speed || i <= 16 || i >= 38 ? [0, 0] : i < 27 ? [1, speed] : [4, speed];
      return [note, typeof row === "number" ? played : 0, ...effect];
    });
    const intro = INTRO_ROWS.map((row) => [row === undefined ? 0xbd : FIRSTNOTE + (row as number), row === undefined ? 0 : 1, 0, 0]);
    const block = (notes: number[][]) => [notes.length + 1, ...notes.flat(), 0xff, 0, 0, 0];
    const silent = patternCount + 1;
    const first = pattern === undefined ? [patternCount] : [patternCount + 2, pattern];
    const voices = Array.from({ length: channels }, (_, v) => (v === 0 ? first : [silent]));
    return Uint8Array.from([
      ...bytes.subarray(0, listsAt - 1), 1,
      ...voices.flatMap((list) => [list.length + 1, ...list, 0xff, 0]),
      count + (extra.length ? 1 : 0), ...bytes.subarray(instrumentsAt + 1, instrumentsAt + 1 + count * 25), ...extra,
      ...tables.flatMap((t) => [t.left.length, ...t.left, ...t.right]),
      patternCount + 3, ...bytes.subarray(patternsAt + 1, patternsEnd), ...block(rows), ...block([[0xbd, 0, 0, 0]]), ...block(intro),
      ...bytes.subarray(patternsEnd),
    ]);
  };

  return project.finish("goattracker", {
    title, author, copyright, subtunes: songs, sids, instruments: neutralInstruments, patterns: patternCount, channels: neutralChannels,
  }, map, probe);
}
