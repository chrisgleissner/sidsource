// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Elements of a SID Factory II song, from `driver_info.cpp`, the auxiliary data classes, the order list and sequence data
 * sources and the song handling of the editor's sources. The file is a C64 program: a driver with header blocks that
 * describe where the order lists, sequences and tables are, and auxiliary data that the pointer at $0FFB names. This is
 * not the SIDSource parser.
 */

import { createHash } from "node:crypto";
import { elementNumber, INTRO_ROWS, PROBE_AD, PROBE_ROWS, PROBE_SR } from "./harness.js";
import { ByteMap, ProjectBuilder, ProjectReadError, broken, hex, notesBeforeInstrument, refList, rowTargets, segments, text, type Neutral, type Project } from "./model.js";

const AUX_POINTER = 0x0ffb;

type Table = { type: number; id: number; name: string; columnMajor: boolean; address: number; columns: number; rows: number };
type InstrumentPointer = { table: number; position: number; mask: number; conditionPosition: number; conditionMask: number; conditionValue: number };
type Aux = { type: number; version: number; data: Uint8Array };

/** The row at which a program of the named table ends, and the column that holds its jump target. */
const PROGRAMS: Record<string, { ends(first: number): boolean; jump?: number }> = {
  Wave: { ends: (v) => v === 0x7f, jump: 1 },
  Pulse: { ends: (v) => v === 0x7f, jump: 2 },
  Filter: { ends: (v) => v === 0x7f, jump: 2 },
  Arp: { ends: (v) => v >= 0x70 && v <= 0x7f },
  Tempo: { ends: (v) => v === 0x7f },
};

export function readSf2Project(bytes: Uint8Array): Project {
  const map = new ByteMap(bytes);
  if (bytes.length < 4) broken();
  const load = bytes[0]! | (bytes[1]! << 8);
  map.at(0, 2);
  const offsetOf = (address: number) => address - load + 2;
  // The editor loads the program into cleared memory, so a file may end inside a data area: the rest reads as zero.
  const byte = (address: number) => (address >= load ? (bytes[offsetOf(address)] ?? 0) : broken("an address lies below the file"));
  const word = (address: number) => byte(address) | (byte(address + 1) << 8);
  if (word(load) !== 0x1337) throw new ProjectReadError("no-adapter", "not a SID Factory II song");

  let driver: { name: string; version: number[] } | undefined;
  let music: { tracks: number; sequences: number; orderSize: number; order1: number; sequenceSize: number; sequence0: number } | undefined;
  const tables: Table[] = [];
  let pointers: InstrumentPointer[] | undefined;
  for (let at = load + 2; byte(at) !== 0xff; at += 2 + byte(at + 1)) {
    if (offsetOf(at) >= bytes.length) broken("the header blocks have no end");
    const id = byte(at), end = at + 2 + byte(at + 1);
    let p = at + 2;
    const u8 = () => byte(p++);
    const u16 = () => u8() | (u8() << 8);
    const string = () => {
      let out = "";
      // Screen codes of the mixed-case character set: 1 to 26 are the lower-case letters, the rest used here is ASCII.
      for (let c = u8(); c !== 0; c = u8()) out += String.fromCharCode(c <= 26 ? c + 0x60 : c);
      return out;
    };
    if (id === 1) {
      u8(); u16();
      const name = string();
      u16(); u16();
      driver = { name, version: [u8(), u8(), p < end ? u8() : 0] };
    } else if (id === 3) {
      while (p < end) {
        const type = u8();
        if (type === 0xff) break;
        const tableId = u8();
        u8();
        const name = string();
        const columnMajor = u8() === 1;
        p += 4;
        const address = u16(), columns = u16(), rows = u16();
        u8();
        tables.push({ type, id: tableId, name, columnMajor, address, columns, rows });
      }
    } else if (id === 5) {
      const tracks = u8();
      u16(); u16();
      const sequences = u8();
      u16(); u16();
      music = { tracks, sequences, orderSize: u16(), order1: u16(), sequenceSize: u16(), sequence0: u16() };
    } else if (id === 9) {
      pointers = [];
      for (let n = u8(); n > 0; n--) {
        const [table, position, mask, conditionPosition, conditionMask, conditionValue] = [u8(), u8(), u8(), u8(), u8(), u8()];
        p += 4;
        pointers.push({ table: table!, position: position!, mask: mask!, conditionPosition: conditionPosition!, conditionMask: conditionMask!, conditionValue: conditionValue! });
      }
    }
  }
  if (!driver || !music || !tables.some((t) => t.type === 0x80) || !tables.some((t) => t.type === 0x81)) broken("a required header block is missing");
  const { tracks, orderSize, order1, sequenceSize, sequence0 } = music!;
  const project = new ProjectBuilder();
  const claim = (address: number, length: number): Uint8Array => {
    const from = Math.min(bytes.length, offsetOf(address)), present = Math.max(0, Math.min(length, bytes.length - from));
    const out = new Uint8Array(length);
    out.set(map.at(from, present));
    return out;
  };

  // Auxiliary data.
  const aux: Aux[] = [];
  map.at(offsetOf(AUX_POINTER), 2);
  if (word(AUX_POINTER)) {
    let at = word(AUX_POINTER);
    for (;;) {
      const header = claim(at, 5);
      const type = header[0]!, version = header[1]! | (header[2]! << 8), size = header[3]! | (header[4]! << 8);
      at += 5;
      if (type === 0) { claim(at, size); break; }
      aux.push({ type, version, data: claim(at, size) });
      at += size;
    }
  }
  let songs = 1;
  const tableText = new Map<number, string[][]>();
  for (const { type, version, data } of aux) {
    let p = 0;
    const u8 = () => (p < data.length ? data[p++]! : broken("auxiliary data is cut off"));
    const u16 = () => u8() | (u8() << 8);
    const u32 = () => (u16() | (u16() << 16)) >>> 0;
    const string = () => Array.from({ length: u8() }, () => String.fromCharCode(u8())).join("");
    if (type === 5) {
      songs = u8() || 1;
      project.add("song selection", "setting", u8(), { root: true });
      project.add("song names", "text", version === 1 ? [] : Array.from({ length: songs }, string), { root: true });
    } else if (type === 4) {
      for (let n = u8(); n > 0; n--) {
        const table = u32();
        const layers = version === 1 ? 1 : u16();
        tableText.set(table, Array.from({ length: layers }, () => Array.from({ length: u16() }, string)));
      }
    } else {
      project.add(["editing preferences", "hardware preferences", "play markers"][type - 1] ?? `auxiliary block ${type}`, "setting", [version, ...data], { root: true });
    }
  }

  // Sequences and order lists.
  const sids = Math.max(1, Math.ceil(tracks / 3));
  const lists = Array.from({ length: songs * tracks }, (_, i) => {
    const address = order1 + i * orderSize;
    let used = 0;
    while (used < orderSize && byte(address + used) !== 0xff && byte(address + used) !== 0xfe) used++;
    used = Math.min(orderSize, used + (byte(address + used) === 0xff ? 2 : 1));
    map.pad(offsetOf(address) + used, orderSize - used);
    return claim(address, used);
  });
  const usedSequences = new Set(lists.flatMap((list) => {
    const out: number[] = [];
    for (const v of list) {
      if (v >= 0xfe) break;
      if (v < 0x80) out.push(v);
    }
    return out;
  }));
  const sequences = Array.from({ length: music!.sequences }, (_, n) => {
    const address = sequence0 + n * sequenceSize;
    let used = 0;
    while (used < sequenceSize && byte(address + used) !== 0x7f) used++;
    used = Math.min(sequenceSize, used + 1);
    map.pad(offsetOf(address) + used, sequenceSize - used);
    const data = claim(address, used);
    return { data, blank: hex(data) === "80007f" || offsetOf(address) >= bytes.length };
  });
  const referenced = { instrument: new Set<number>(), command: new Set<number>() };
  for (const [n, { data, blank }] of sequences.entries()) {
    if (blank && !usedSequences.has(n)) continue;
    for (const v of data) {
      if (v >= 0xc0) referenced.command.add(v & 0x3f);
      else if (v >= 0xa0) referenced.instrument.add(v & 0x1f);
    }
  }

  // Tables.
  const cells = tables.map((t) => {
    const data = claim(t.address, t.columns * t.rows);
    return Array.from({ length: t.rows }, (_, r) => Array.from({ length: t.columns }, (_, c) => data[t.columnMajor ? c * t.rows + r : r * t.columns + c]!));
  });
  const isDriver11 = driver!.name.startsWith("Driver 11");
  const byName = (name: string) => tables.findIndex((t) => t.name === name);
  const instrumentTable = tables.findIndex((t) => t.type === 0x80), commandTable = tables.findIndex((t) => t.type === 0x81);
  const instrumentPointers: InstrumentPointer[] = pointers ?? (isDriver11
    ? (["Filter", "Pulse", "Wave"] as const).flatMap((name, i) => (byName(name) < 0 ? [] : [{ table: tables[byName(name)]!.id, position: 3 + i, mask: 0xff, conditionPosition: 0, conditionMask: 0, conditionValue: 0 }]))
    : []);
  const nameOf = (i: number) => (i === instrumentTable ? "instrument" : i === commandTable ? "command" : tables[i]!.name.toLowerCase());
  const blankRow = (row: number[]) => row.every((v) => v === 0);
  const holds = (i: number, instrument: number[], p: InstrumentPointer) =>
    tables[i]!.id === p.table && (instrument[p.conditionPosition]! & p.conditionMask) === p.conditionValue;

  const names = tableText.get(tables[instrumentTable]!.id)?.[0] ?? [];
  const instrumentUsed = cells[instrumentTable]!.map((row, n) => referenced.instrument.has(n) || !blankRow(row) || !!names[n]);

  // Every track starts with instrument 0.
  const firstColumn = new Map<string, "note" | "instrument">();
  for (const [n, { data }] of sequences.entries()) {
    const found = data.find((v) => (v >= 0xa0 && v < 0xc0) || (v >= 1 && v <= 0x6f));
    if (found !== undefined) firstColumn.set(`${n}`, found >= 0xa0 ? "instrument" : "note");
  }
  const starts = notesBeforeInstrument(lists.map((list) => {
    const end = list.findIndex((v) => v >= 0xfe);
    return [...list.subarray(0, end < 0 ? list.length : end)].filter((v) => v < 0x80).map((v) => `${v}`);
  }), firstColumn);

  // Rows that something points at, so that other blank rows are free space.
  const pointed = tables.map(() => new Set<number>());
  for (const [i, table] of tables.entries()) {
    for (const [n, instrument] of cells[instrumentTable]!.entries()) {
      if (!instrumentUsed[n] && !(n === 0 && starts)) continue;
      for (const p of instrumentPointers) if (holds(i, instrument, p)) pointed[i]!.add(instrument[p.position]! & p.mask);
    }
    const jump = PROGRAMS[table.name]?.jump;
    if (jump !== undefined) for (const row of cells[i]!) if (row[0] === 0x7f) pointed[i]!.add(row[jump]!);
    if (isDriver11 && table.name === "Arp") for (const [n, row] of cells[commandTable]!.entries()) if (row[0] === 3 && (referenced.command.has(n) || !blankRow(row))) pointed[i]!.add(row[2]!);
  }
  const init = byName("Init");
  if (init >= 0 && byName("Tempo") >= 0) for (let s = 0; s < songs; s++) pointed[byName("Tempo")]!.add(cells[init]![s]?.[0] ?? 0);

  const programs = tables.map((table, i) => {
    const program = PROGRAMS[table.name];
    if (!program) return undefined;
    return segments(table.rows, (r) => program.ends(cells[i]![r]![0]!), (r) => blankRow(cells[i]![r]!) && !pointed[i]!.has(r));
  });
  const targets = programs.map((list, i) => (list ? rowTargets(`${nameOf(i)} program`, list) : undefined));
  type List = ReturnType<typeof refList>;
  const to = (list: List, i: number, row: number): number | "@" => {
    const target = targets[i]?.(row);
    return target ? list.ref(target.to, target.at) : row;
  };

  const instrumentNames: Neutral["instruments"] = [];
  for (const [i, table] of tables.entries()) {
    const program = PROGRAMS[table.name];
    if (program) {
      for (const [first, last] of programs[i]!) {
        const refs = refList();
        const rows = [];
        for (let r = first; r <= last; r++) {
          const row: unknown[] = [...cells[i]![r]!];
          if (program.jump !== undefined && row[0] === 0x7f) row[program.jump] = to(refs, i, cells[i]![r]![program.jump]!);
          rows.push(row);
        }
        // A program at row 0 also runs without a pointer that names it; the wave program only for the start instrument.
        project.add(`${nameOf(i)} program ${first}`, "table", rows, { refs: refs.refs, numbered: first === 0 && (table.name !== "Wave" || starts) });
      }
    } else if (i === init) {
      const tempo = byName("Tempo");
      for (let s = 0; s < songs && s < table.rows; s++) {
        const refs = refList();
        const row: unknown[] = [...cells[i]![s]!];
        if (tempo >= 0) row[0] = to(refs, tempo, cells[i]![s]![0]!);
        project.add(`init of subtune ${s + 1}`, "tempo", row, { refs: refs.refs, root: true });
      }
      for (let r = songs; r < table.rows; r++) if (!blankRow(cells[i]![r]!)) project.add(`init row ${r}`, "table", cells[i]![r]);
    } else if (i !== instrumentTable) {
      for (const [r, row] of cells[i]!.entries()) {
        const refs = refList();
        const value: unknown[] = [...row];
        if (i === commandTable && isDriver11 && row[0] === 3 && byName("Arp") >= 0) value[2] = to(refs, byName("Arp"), row[2]!);
        // Instrument flags name HR rows in a way that the header blocks do not describe, so blank HR rows count too.
        // Only commands are named by references; the player selects the rows of the other tables by number.
        if ((i === commandTable && referenced.command.has(r)) || table.name === "HR" || !blankRow(row)) {
          project.add(`${nameOf(i)} ${r}`, "table", value, { refs: refs.refs, root: table.name === "HR" && r === 0, numbered: i !== commandTable });
        }
      }
    }
  }
  for (const [n, row] of cells[instrumentTable]!.entries()) {
    if (!instrumentUsed[n] && !(n === 0 && starts)) continue;
    const refs = refList();
    const value: unknown[] = [...row];
    for (const p of instrumentPointers) {
      const i = tables.findIndex((_, k) => holds(k, row, p));
      if (i < 0) continue;
      const pointer = row[p.position]! & p.mask;
      value[p.position] = [row[p.position]! & ~p.mask & 0xff, to(refs, i, pointer)];
    }
    const name = names[n] ?? "";
    project.add(`instrument ${n}`, "instrument", [...value, name], { refs: refs.refs, root: n === 0 && starts, numbered: n === 0 && starts });
    if (instrumentUsed[n]) instrumentNames.push({ id: `instrument ${n}`, name });
  }
  for (const [table, layers] of tableText) {
    const own = table === tables[instrumentTable]!.id ? layers.slice(1) : layers;
    if (own.some((layer) => layer.some((s) => s))) project.add(`texts of table ${table}`, "text", own, { root: true });
  }

  let patterns = 0;
  for (const [n, { data, blank }] of sequences.entries()) {
    if (blank && !usedSequences.has(n)) continue;
    const refs = refList();
    const pitches: number[] = [];
    const value = [...data].map((v) => {
      if (v >= 0xc0) return ["command", project.has(`command ${v & 0x3f}`) ? refs.ref(`command ${v & 0x3f}`) : v & 0x3f];
      if (v >= 0xa0) return ["instrument", project.has(`instrument ${v & 0x1f}`) ? refs.ref(`instrument ${v & 0x1f}`) : v & 0x1f];
      if (v >= 1 && v <= 0x6f) pitches.push(v);
      return v;
    });
    project.add(`pattern ${n}`, "pattern", value, { refs: refs.refs, pitches });
    patterns++;
  }

  project.add("subtune count", "subtunes", songs, { root: true });
  project.add("SID count", "sids", sids, { root: true });
  const channels = lists.map((list, i) => {
    const subtune = Math.floor(i / tracks), voice = i % tracks;
    const id = `order list ${subtune + 1}.${voice + 1}`;
    const refs = refList();
    const value: unknown[] = [];
    const order: { pattern: string; transpose: number }[] = [];
    const entryAt: number[] = [];
    let transpose = 0, loop: number | undefined;
    for (let j = 0; j < list.length; j++) {
      const v = list[j]!;
      entryAt[j] = order.length;
      if (v >= 0xfe) {
        value.push(...list.subarray(j));
        if (v === 0xff) loop = entryAt[list[j + 1] ?? 0];
        break;
      }
      if (v < 0x80) {
        value.push(project.has(`pattern ${v}`) ? refs.ref(`pattern ${v}`) : v);
        order.push({ pattern: `pattern ${v}`, transpose });
      } else {
        transpose = (v & 0x7f) - 0x20;
        value.push(v);
      }
    }
    project.add(id, "orderlist", value, { refs: refs.refs, root: true });
    return project.channel(subtune + 1, voice + 1, id, order, loop);
  });

  // Everything else is the driver: its code, header blocks, pointer tables and variables, with their addresses.
  const rest = createHash("sha256").update(String(load));
  const padding = map.padding();
  let next = 2;
  for (const { offset: from, length } of [...padding, { offset: bytes.length, length: 0 }]) {
    for (let i = next; i < from; i++) {
      if (map.isClaimed(i)) continue;
      rest.update(`${i}:${bytes[i]};`);
      map.at(i, 1);
    }
    next = from + length;
  }
  project.add("driver", "driver", [driver!.name, ...driver!.version, rest.digest("hex")], { root: true });

  // A probe copy (V15) writes into the first song. Events are one row each.
  const probe = (id: string): Uint8Array | undefined => {
    const [kind, number] = elementNumber(id);
    let copy = Uint8Array.from(bytes);
    const at = (address: number, values: readonly number[]): boolean => {
      const from = offsetOf(address);
      if (from < 0 || address + values.length > 0x10000) return false;
      // A file may end before a sequence that it does not use.
      if (from + values.length > copy.length) {
        const grown = new Uint8Array(from + values.length);
        grown.set(copy);
        copy = grown;
      }
      copy.set(values, from);
      return true;
    };
    const cell = (i: number, row: number, column: number, value: number) =>
      at(tables[i]!.address + (tables[i]!.columnMajor ? column * tables[i]!.rows + row : row * tables[i]!.columns + column), [value]);
    const spare = (taken: number, from: number, step: number) => (taken === from ? from + step : from);
    const slots = cells[instrumentTable]!.length;
    let sequence: number | undefined, instrument = spare(kind === "instrument" ? number : -1, slots - 1, -1), command: number | undefined;
    if (kind === "pattern") sequence = number;
    else if (kind === "instrument") instrument = number;
    else {
      // A canonical instrument of driver 11 with its own wave program.
      const wave = byName("Wave"), pulse = byName("Pulse"), filter = byName("Filter");
      if (!isDriver11 || wave < 0 || pulse < 0 || filter < 0) return undefined;
      const programRow = (name: string) => (kind === `${name} program` ? number : 0);
      const own = kind === "wave program" && number >= 250 ? 240 : 250;
      for (const [r, row] of [[own, [0x41, 0]], [own + 1, [0x7f, own]]] as const) for (const [c, v] of row.entries()) if (!cell(wave, r, c, v)) return undefined;
      if (kind === "command") command = number;
      else if (!["wave program", "pulse program", "filter program"].includes(kind)) return undefined;
      const fields = [PROBE_AD, PROBE_SR, 0x80 | (kind === "filter program" ? 0x40 : 0), programRow("filter"), programRow("pulse"), kind === "wave program" ? number : own];
      for (const [c, v] of fields.entries()) if (!cell(instrumentTable, instrument, c, v)) return undefined;
    }
    const size = music!.sequenceSize;
    const played = spare(sequence ?? -1, 0, 2), silent = spare(sequence ?? -1, 1, 2);
    const events = PROBE_ROWS.flatMap((row, i) => [
      ...(typeof row === "number" && command !== undefined ? [0xc0 | command] : []),
      ...(typeof row === "number" ? [0xa0 | instrument] : []),
      ...(i === 0 ? [0x80] : []),
      row === undefined ? 0x7e : row === "off" ? 0 : row,
    ]);
    if (events.length >= size || !at(sequence0 + played * size, [...events, 0x7f])) return undefined;
    if (!at(sequence0 + silent * size, [0x80, 0, 0x7f])) return undefined;
    const intro = spare(sequence ?? -1, 2, 1);
    const start = INTRO_ROWS.flatMap((row) => (row === undefined ? [0x7e] : [0xa0, 0x80, row as number]));
    if (!at(sequence0 + intro * size, [...start, 0x7f])) return undefined;
    const first = sequence === undefined ? [played] : [intro, sequence];
    for (let track = 0; track < tracks; track++) {
      if (!at(order1 + track * orderSize, [0xa0, ...(track === 0 ? first : [silent]), 0xff, 0])) return undefined;
    }
    return copy;
  };

  return project.finish("sf2", { subtunes: songs, sids, instruments: instrumentNames, patterns, channels }, map, probe);
}
