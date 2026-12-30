// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

// The musical difference of two tracker projects of one format. Elements are matched by their number and, when they
// were moved or renumbered, by their content; rows, table rows and order positions by an alignment that keeps an
// insertion from turning every later line into a change.

import type { Command, Instrument, Pattern, Row, Table, TableEntry, TrackerProject } from "../interchange/project/model.js";
import type { TrackerFile } from "./load.js";

export type ChangeKind = "note" | "instrument" | "command" | "table" | "order" | "loop" | "tempo" | "name" | "sharing" | "element" | "stored";

/** `scope` is the element, `unit` and `at` the line in it, in the editor's numbering. */
export type TrackerChange = { kind: ChangeKind; scope: string; unit?: "row" | "position"; at?: string; what: string };

// --- alignment -----------------------------------------------------------------------------------------------------

/** Pairs of indices: both set for a kept or changed line, one set for an inserted or a removed line. */
export type Aligned = Array<[number | undefined, number | undefined]>;

export function align(a: readonly string[], b: readonly string[]): Aligned {
  const positional: Aligned = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [i < a.length ? i : undefined, i < b.length ? i : undefined]);
  const changed = positional.filter(([i, j]) => i === undefined || j === undefined || a[i] !== b[j]).length;
  if (changed === 0) return positional;
  const rows = a.length + 1, width = b.length + 1;
  const common = new Uint16Array(rows * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] = a[i] === b[j] ? common[(i + 1) * width + j + 1]! + 1 : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
    }
  }
  const out: Aligned = [];
  const removed: number[] = [], added: number[] = [];
  const flush = (): void => {
    for (let k = 0; k < Math.max(removed.length, added.length); k++) out.push([removed[k], added[k]]);
    removed.length = added.length = 0;
  };
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) { flush(); out.push([i++, j++]); }
    else if (j >= b.length || (i < a.length && common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) removed.push(i++);
    else added.push(j++);
  }
  flush();
  // Positional comparison unless the alignment explains the difference with far fewer edits (lines were shifted).
  const edits = out.filter(([i, j]) => i === undefined || j === undefined || a[i] !== b[j]).length;
  return a.length === b.length && edits * 2 >= changed ? positional : out;
}

// --- words -----------------------------------------------------------------------------------------------------------

const NOTES = ["C-", "C#", "D-", "D#", "E-", "F-", "F#", "G-", "G#", "A-", "A#", "B-"];
export const noteName = (pitch: number): string => `${NOTES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12)}`;
const hex = (value: number, width = 2): string => value.toString(16).toUpperCase().padStart(width, "0");
const signed = (value: number): string => (value > 0 ? `+${value}` : String(value));

/** A value without what a file does not have to keep. */
function plain(value: unknown): unknown {
  if (value instanceof Uint8Array) return [...value];
  if (Array.isArray(value)) return value.map(plain);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([k, v]) => v !== undefined && k !== "origin" && k !== "implicit").sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => [k, plain(v)]));
}
const key = (value: unknown): string => JSON.stringify(plain(value)) ?? "";

/** The value of a field as a musician reads it: `rate 4/call` rather than JSON. */
function words(value: unknown): string {
  if (value === undefined || value === null) return "none";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) return value.map(words).join("/");
  return Object.entries(plain(value) as Record<string, unknown>).map(([k, v]) => `${k} ${words(v)}`).join(", ");
}

const COMMAND_NAMES: Partial<Record<Command["kind"], string>> = {
  slide: "slide", portamento: "glide to note", vibrato: "vibrato", envelope: "envelope", waveform: "waveform", table: "table",
  filter: "filter", volume: "volume", tempo: "tempo", delay: "note delay", detune: "detune", chord: "chord", pulse: "pulse width", offset: "frequency", raw: "command",
};

function commandText(command: Command): string {
  const { kind, entry, ...rest } = command as Command & Record<string, unknown>;
  const name = COMMAND_NAMES[kind] ?? kind;
  if (command.kind === "raw") return command.meaning ?? `command ${hex(command.code)} ${hex(command.value)}`;
  if (command.kind === "filter") {
    return [name, command.cutoff === undefined ? "" : `cutoff $${hex(command.cutoff >> 4)}`, command.resonance === undefined ? "" : `resonance ${hex(command.resonance, 1)}`,
      command.route === undefined ? "" : `voices ${command.route === "voice" ? "this one" : hex(command.route, 1)}`, command.mode === undefined ? "" : `mode ${hex(command.mode, 1)}`].filter(Boolean).join(" ");
  }
  delete rest.ref;
  if (command.kind === "tempo" && command.cycle) return `tempo ${command.cycle.join("/")}${command.scope === "voice" ? " (this voice)" : ""}`;
  if (command.kind === "waveform") return `waveform $${hex(command.value)}`;
  if (command.kind === "slide") return `slide ${command.direction} (${words({ rate: command.rate, lasts: command.lasts })})`;
  if (command.kind === "volume") return `${name} ${hex(command.value, 1)}`;
  if (command.kind === "table") return `${command.table} table ${command.ref ? "start" : "stop"}`;
  return Object.keys(rest).length ? `${name} (${words(rest)})` : name;
}

// --- tables ----------------------------------------------------------------------------------------------------------

/** Where the rows of each table of the first project are in the second. */
type TableMap = Map<number, { id: number; positions: Map<number, number> }>;

const meaning = (entry: TableEntry) => (entry.kind === "raw" ? entry.meaning : entry);

/** A table row without its jump target, which moves when rows are inserted. */
function entryKey(entry: TableEntry): string {
  const value = { ...meaning(entry) } as Record<string, unknown>;
  delete value.jump;
  delete value.next;
  return key(entry.kind === "raw" ? { left: entry.left, right: entry.right, value } : value);
}

/** A command without the positions of shared tables; `ref` and `entry` compare through the table alignment. */
function commandKey(command: Command, map: TableMap | undefined): string {
  const moved = (ref: { table?: number; position: number }): string => {
    const to = ref.table === undefined ? undefined : map?.get(ref.table);
    return `${to?.id ?? ref.table}:${to?.positions.get(ref.position) ?? ref.position}`;
  };
  const c = command as Command & { ref?: { table?: number; position: number } | null };
  // A value that the row takes from a table is compared in that table, so an edit there is reported once.
  if (c.entry) return `entry ${moved(c.entry)}`;
  if (c.ref && c.kind !== "table" && c.kind !== "chord") return `shared ${c.kind} ${c.kind === "slide" ? c.direction : ""} ${moved(c.ref)}`;
  if (c.ref) return key({ ...c, ref: { ...c.ref, table: moved(c.ref), position: 0 } });
  return key(c);
}

const tableOf = (project: TrackerProject, id: number): Table | undefined => project.tables.find((t) => t.id === id);

/** The rows that a program reads from `position` on, as far as it goes, with jumps relative to the start. */
function program(project: TrackerProject, ref: { table: number; position: number }): string {
  const table = tableOf(project, ref.table), seen: number[] = [], out: string[] = [];
  let at: number | null | undefined = ref.position;
  while (table && typeof at === "number" && at >= 0 && at < table.entries.length) {
    if (seen.includes(at)) { out.push(`loop ${seen.indexOf(at)}`); break; }
    seen.push(at);
    const entry = meaning(table.entries[at]!);
    if (entry.kind === "jump") { at = entry.jump; continue; }
    out.push(entryKey(table.entries[at]!));
    if (entry.kind === "end") break;
    at = (entry.kind === "pulse" || entry.kind === "filter") && entry.next !== undefined ? entry.next : at + 1;
  }
  return out.join(";");
}

/** The tables that belong to one instrument alone (SID-Wizard); the others are shared by the whole song. */
function owned(project: TrackerProject): Set<number> {
  if (project.source.format !== "sidwizard") return new Set();
  const shared = new Set(project.tables.filter((t) => t.kind === "chord" || t.kind === "tempo").map((t) => t.id));
  return new Set(project.instruments.flatMap((i) => Object.values(i.tables).map((r) => r.table)).filter((id) => !shared.has(id)));
}

// --- matching ----------------------------------------------------------------------------------------------------

/** Matches elements by number and content; returns first id to second id. */
function match<T extends { id: number }>(a: readonly T[], b: readonly T[], content: (e: T, side: 0 | 1) => string,
  alike: (x: T, y: T) => number, blank: (e: T) => boolean): Map<number, number> {
  const out = new Map<number, number>(), taken = new Set<number>();
  const pair = (x: T, y: T | undefined): void => { if (y && !out.has(x.id) && !taken.has(y.id)) { out.set(x.id, y.id); taken.add(y.id); } };
  const free = () => b.filter((y) => !taken.has(y.id));
  const sameId = (x: T) => free().find((y) => y.id === x.id);
  for (const x of a) pair(x, free().find((y) => y.id === x.id && content(y, 1) === content(x, 0)));
  for (const x of a) if (!out.has(x.id) && !blank(x)) pair(x, free().find((y) => content(y, 1) === content(x, 0)));
  for (const x of a) if (!out.has(x.id)) { const y = sameId(x); if (y && alike(x, y) >= 0.5) pair(x, y); }
  for (const x of a) {
    if (out.has(x.id) || blank(x)) continue;
    const best = free().map((y) => ({ y, score: alike(x, y) })).sort((m, n) => n.score - m.score)[0];
    if (best && best.score >= 0.6) pair(x, best.y);
  }
  for (const x of a) if (!out.has(x.id)) pair(x, sameId(x));
  return out;
}

const blankRow = (row: Row): boolean => row.note.kind === "rest" && row.instrument === undefined && row.commands.length === 0;

function instrumentKey(project: TrackerProject, instrument: Instrument): string {
  const { id: _id, name: _name, tables, vibrato, ...rest } = instrument;
  return key({ ...rest, vibrato: { shape: vibrato.shape, delay: vibrato.delay }, programs: Object.fromEntries(Object.entries(tables).map(([k, ref]) => [k, program(project, ref)])) });
}

// --- the diff --------------------------------------------------------------------------------------------------------

export function diffTracker(A: TrackerFile, B: TrackerFile): TrackerChange[] {
  const a = A.project, b = B.project;
  const changes: TrackerChange[] = [];
  const add = (kind: ChangeKind, scope: string, what: string, unit?: "row" | "position", at?: string): void => {
    changes.push({ kind, scope, what, ...(unit ? { unit, at: at! } : {}) });
  };
  // GoatTracker counts rows in decimal and table rows from 01; the other editors use hexadecimal from 00.
  const gt = A.format === "goattracker";
  const rowNo = (row: number): string => (gt ? String(row).padStart(2, "0") : hex(row));
  const tableNo = (row: number): string => hex(gt ? row + 1 : row);

  const instruments = match(a.instruments, b.instruments,
    (i, side) => `${i.name.text}|${instrumentKey(side ? b : a, i)}`,
    (x, y) => (x.name.text && x.name.text === y.name.text ? 0.8 : instrumentKey(a, x) === instrumentKey(b, y) ? 0.7 : 0),
    (i) => !i.name.text && i.envelope.every((v) => !v));

  // Shared tables are matched by kind, the tables of an instrument through the instrument.
  const ownA = owned(a), ownB = owned(b);
  const tablePairs: Array<{ from?: Table; to?: Table; scope: string }> = [];
  for (const table of a.tables) if (!ownA.has(table.id)) tablePairs.push({ from: table, to: b.tables.find((t) => !ownB.has(t.id) && t.kind === table.kind), scope: `${table.kind} table` });
  for (const x of a.instruments) {
    const y = b.instruments.find((i) => i.id === instruments.get(x.id));
    if (!y) continue;
    for (const kind of new Set([...Object.keys(x.tables), ...Object.keys(y.tables)]) as Set<keyof Instrument["tables"]>) {
      const from = x.tables[kind], to = y.tables[kind];
      if ((from && ownA.has(from.table)) || (to && ownB.has(to.table))) {
        tablePairs.push({ from: from && tableOf(a, from.table), to: to && tableOf(b, to.table), scope: `instrument ${hex(y.id)} ${kind} table` });
      }
    }
  }
  const tables: TableMap = new Map();
  const tableRows: Array<{ pair: (typeof tablePairs)[number]; aligned: Aligned }> = [];
  for (const pair of tablePairs) {
    const from = pair.from?.entries ?? [], to = pair.to?.entries ?? [];
    let aligned = align(from.map(entryKey), to.map(entryKey));
    // A fixed-size table that gets a row inserted drops a filler row at its end.
    if (from.length === to.length && from.length) {
      const filler = entryKey(from[from.length - 1]!);
      while (aligned.length) {
        const [i, j] = aligned[aligned.length - 1]!;
        if ((i === undefined && entryKey(to[j!]!) === filler) || (j === undefined && entryKey(from[i!]!) === filler)) aligned = aligned.slice(0, -1);
        else break;
      }
    }
    if (pair.from && pair.to) tables.set(pair.from.id, { id: pair.to.id, positions: new Map(aligned.flatMap(([i, j]) => (i === undefined || j === undefined ? [] : [[i, j] as const]))) });
    tableRows.push({ pair, aligned });
  }

  const rowKey = (row: Row, side: 0 | 1): string => key({
    note: row.note,
    instrument: row.instrument === undefined ? undefined : side ? row.instrument : instruments.get(row.instrument) ?? -1,
    commands: row.commands.map((c) => commandKey(c, side ? undefined : tables)),
  });
  const patternKey = (p: Pattern, side: 0 | 1): string => p.rows.map((r) => rowKey(r, side)).join("\n");
  const patterns = match(a.patterns, b.patterns, patternKey,
    (x, y) => {
      const other = y.rows.map((r) => rowKey(r, 1));
      const used = x.rows.filter((r, i) => !blankRow(r) || (y.rows[i] && !blankRow(y.rows[i]!))).length;
      const same = x.rows.filter((r, i) => !blankRow(r) && other[i] === rowKey(r, 0)).length;
      return used ? same / used : 0;
    },
    (p) => p.rows.every(blankRow));

  // Table rows.
  const rowText = (table: Table, i: number): string => {
    if (gt) {
      const bytes = table.origin!.bytes;
      return `${hex(bytes[i]!)} ${hex(bytes[table.entries.length + i]!)}`;
    }
    const entry = meaning(table.entries[i]!);
    if (entry.kind === "wave") {
      const pitch = typeof entry.pitch !== "object" ? String(entry.pitch) : "abs" in entry.pitch ? noteName(entry.pitch.abs) : "rel" in entry.pitch ? `pitch ${signed(entry.pitch.rel) === "0" ? "+0" : signed(entry.pitch.rel)}` : words(entry.pitch);
      return `${entry.control === null ? "keep waveform" : `waveform $${hex(entry.control)}`}, ${pitch}${entry.wait ? `, wait ${entry.wait}` : ""}${entry.hold ? `, hold ${entry.hold}` : ""}${entry.detune ? `, detune ${entry.detune}` : ""}`;
    }
    if (entry.kind === "tempo") return `${entry.calls} calls per row`;
    const { kind, ...rest } = entry as TableEntry & Record<string, unknown>;
    return kind === "command" ? commandText((rest as { command: Command }).command) : `${kind} ${words(rest)}`;
  };
  for (const { pair: { from, to, scope }, aligned } of tableRows) {
    for (const [i, j] of aligned) {
      if (i === undefined) add("table", scope, `row inserted: ${rowText(to!, j!)}`, "row", tableNo(j!));
      else if (j === undefined) add("table", scope, `row removed: ${rowText(from!, i)}`, "row", tableNo(i));
      else {
        const x = meaning(from!.entries[i]!), y = meaning(to!.entries[j]!);
        const target = (e: typeof x) => (e.kind === "jump" ? e.jump : e.kind === "pulse" || e.kind === "filter" ? e.next : undefined);
        const before = target(x), after = target(y);
        const retargeted = typeof before === "number" ? (tables.get(from!.id)?.positions.get(before) ?? before) !== after : before !== after;
        if (entryKey(from!.entries[i]!) !== entryKey(to!.entries[j]!) || retargeted) add("table", scope, `${rowText(from!, i)} -> ${rowText(to!, j)}`, "row", tableNo(j));
      }
    }
  }

  // Instruments.
  const label = (i: Instrument): string => `instrument ${hex(i.id)}${i.name.text ? ` "${i.name.text}"` : ""}`;
  const renumbered: string[] = [];
  for (const x of a.instruments) {
    const y = b.instruments.find((i) => i.id === instruments.get(x.id));
    if (!y) continue;
    const scope = label(y);
    if (x.id !== y.id) renumbered.push(`${hex(x.id)} -> ${hex(y.id)}`);
    if (x.name.text !== y.name.text) add("name", `instrument ${hex(y.id)}`, `name "${x.name.text}" -> "${y.name.text}"`);
    for (const [part, name] of (["attack", "decay", "sustain", "release"] as const).entries()) {
      if (x.envelope[part] !== y.envelope[part]) add("instrument", scope, `${name} ${hex(x.envelope[part]!, 1)} -> ${hex(y.envelope[part]!, 1)}`);
    }
    const fields: Array<[string, unknown, unknown]> = [
      ["first-frame waveform", x.start.control, y.start.control], ["first-frame gate", x.start.gate, y.start.gate],
      ["calls prepared before a note", x.gateLead, y.gateLead], ["hard restart", x.restart, y.restart],
      ["vibrato", x.vibrato.shape, y.vibrato.shape], ["vibrato delay", x.vibrato.delay, y.vibrato.delay],
      ["routed to the filter", x.routeFilter, y.routeFilter], ["gate-off table positions", x.gateOff, y.gateOff],
      ["transpose", x.transpose, y.transpose], ["pulse width", x.pulseWidth, y.pulseWidth], ["wave table speed", x.waveSpeed, y.waveSpeed],
      ["frame or call timing", x.advance, y.advance],
    ];
    for (const [name, before, after] of fields) if (key(before) !== key(after)) add("instrument", scope, `${name} ${words(before)} -> ${words(after)}`);
    for (const kind of new Set([...Object.keys(x.tables), ...Object.keys(y.tables)]) as Set<keyof Instrument["tables"]>) {
      const from = x.tables[kind], to = y.tables[kind];
      if ((from && ownA.has(from.table)) || (to && ownB.has(to.table))) continue;
      const moved = from && (tables.get(from.table)?.positions.get(from.position) ?? from.position);
      if (!from || !to || moved !== to.position || from.reset !== to.reset) {
        add("instrument", scope, `${kind} table ${from ? `starts at ${tableNo(from.position)}` : "off"} -> ${to ? `starts at ${tableNo(to.position)}` : "off"}`);
      }
    }
  }
  if (renumbered.length) add("element", "instruments", `renumbered: ${renumbered.join(", ")}`);

  // Patterns.
  const patternName = (p: Pattern): string => `pattern ${hex(p.id)}`;
  const moved: string[] = [];
  for (const x of a.patterns) {
    const y = b.patterns.find((p) => p.id === patterns.get(x.id));
    if (!y) continue;
    if (x.id !== y.id) moved.push(`${hex(x.id)} -> ${hex(y.id)}`);
    const scope = patternName(y);
    if (x.name !== y.name) add("name", scope, `name "${x.name ?? ""}" -> "${y.name ?? ""}"`);
    if (x.rows.length !== y.rows.length) add("note", scope, `length ${x.rows.length} -> ${y.rows.length} rows`);
    const aligned = align(x.rows.map((r) => rowKey(r, 0)), y.rows.map((r) => rowKey(r, 1)));
    const noteText = (row: Row): string => {
      const n = row.note;
      return n.kind === "on" ? `${noteName(n.pitch)}${n.restart ? "" : " (no restart)"}` : n.kind === "off" ? "key off" : n.kind === "gate-on" ? "key on" : n.kind === "raw" ? `note byte ${hex(n.value)}` : "empty";
    };
    const whole = (row: Row): string => blankRow(row) ? "empty" : [noteText(row), row.instrument === undefined ? "" : `instrument ${hex(row.instrument)}`, ...row.commands.map(commandText)].filter((t) => t && t !== "empty").join(", ");
    // Many notes moved by one interval read as a transposition.
    const shifts = aligned.map(([i, j]) => {
      const m = i === undefined ? undefined : x.rows[i]!.note, n = j === undefined ? undefined : y.rows[j]!.note;
      return m?.kind === "on" && n?.kind === "on" && m.pitch !== n.pitch ? n.pitch - m.pitch : undefined;
    });
    const counts = new Map<number, number>();
    for (const shift of shifts) if (shift !== undefined) counts.set(shift, (counts.get(shift) ?? 0) + 1);
    const transposed = [...counts].find(([, n]) => n >= 6);
    if (transposed) add("note", scope, `${transposed[1]} notes transposed ${transposed[0] > 0 ? "up" : "down"} ${Math.abs(transposed[0])} semitones`);
    aligned.forEach(([i, j], at) => {
      if (i === undefined) { if (x.rows.length === y.rows.length || !blankRow(y.rows[j!]!)) add("note", scope, `row inserted: ${whole(y.rows[j!]!)}`, "row", rowNo(j!)); return; }
      if (j === undefined) { if (x.rows.length === y.rows.length || !blankRow(x.rows[i]!)) add("note", scope, `old row removed: ${whole(x.rows[i]!)}`, "row", rowNo(i)); return; }
      const from = x.rows[i]!, to = y.rows[j]!;
      if (key(from.note) !== key(to.note) && !(transposed && shifts[at] === transposed[0])) add("note", scope, `note ${noteText(from)} -> ${noteText(to)}`, "row", rowNo(j));
      const played = from.instrument === undefined ? undefined : instruments.get(from.instrument) ?? from.instrument;
      if (played !== to.instrument) add("instrument", scope, `instrument ${from.instrument === undefined ? "none" : hex(from.instrument)} -> ${to.instrument === undefined ? "none" : hex(to.instrument)}`, "row", rowNo(j));
      const before = from.commands.map((c) => commandKey(c, tables)), after = to.commands.map((c) => commandKey(c, undefined));
      if (key(before) !== key(after)) {
        const gone = from.commands.filter((_, k) => !after.includes(before[k]!)).map(commandText);
        const come = to.commands.filter((_, k) => !before.includes(after[k]!)).map(commandText);
        add("command", scope, gone.length && come.length ? `${gone.join(", ")} -> ${come.join(", ")}` : come.length ? `${come.join(", ")} added` : gone.length ? `${gone.join(", ")} removed` : "command order changed", "row", rowNo(j));
      }
    });
  }
  if (moved.length) add("element", "patterns", `renumbered: ${moved.join(", ")}`);

  // Order lists, loop and tempo. `places` collects, for each pattern, the pattern that now plays where it played.
  const subtuneName = (s: number): string => (Math.max(a.subtunes.length, b.subtunes.length) > 1 ? `subtune ${gt || A.format === "cheesecutter" ? s : s + 1} ` : "");
  const places = new Map<number, Array<{ now: number; where: string }>>();
  for (let s = 0; s < Math.max(a.subtunes.length, b.subtunes.length); s++) {
    const x = a.subtunes[s], y = b.subtunes[s];
    if (!x || !y) { add("element", `subtune ${s + 1}`, x ? "removed" : "added"); continue; }
    if (key(x.tempo) !== key(y.tempo)) add("tempo", `${subtuneName(s)}start tempo`.trim(), `${x.tempo.cycle.join("/")} -> ${y.tempo.cycle.join("/")} calls per row`);
    for (let v = 0; v < Math.max(x.channels.length, y.channels.length); v++) {
      const from = x.channels[v], to = y.channels[v];
      const scope = `${subtuneName(s)}voice ${v + 1} order list`;
      if (!from || !to) { add("order", scope, from ? "removed" : "added"); continue; }
      // The transposition that is in force at each entry; an entry without one keeps the last.
      const transposition = (order: typeof from.order) => order.reduce<number[]>((all, e) => [...all, e.transpose ?? all[all.length - 1] ?? 0], []);
      const ta = transposition(from.order), tb = transposition(to.order);
      const entry = (e: (typeof from.order)[number], transpose: number, side: 0 | 1): string => key({ ...e, transpose, pattern: side ? e.pattern : patterns.get(e.pattern) ?? -1 });
      const aligned = align(from.order.map((e, i) => entry(e, ta[i]!, 0)), to.order.map((e, i) => entry(e, tb[i]!, 1)));
      const posA = (i: number) => hex(A.orderPosition(s, v, i)), posB = (j: number) => hex(B.orderPosition(s, v, j));
      for (const [i, j] of aligned) {
        const m = i === undefined ? undefined : from.order[i]!, n = j === undefined ? undefined : to.order[j]!;
        if (!m) { add("order", scope, `pattern ${hex(n!.pattern)} inserted`, "position", posB(j!)); continue; }
        if (!n) { add("order", scope, `pattern ${hex(m.pattern)} removed`, "position", posA(i!)); continue; }
        const now = places.get(m.pattern) ?? [];
        now.push({ now: n.pattern, where: `${scope} position ${posB(j!)}` });
        places.set(m.pattern, now);
        if ((patterns.get(m.pattern) ?? -1) !== n.pattern) add("order", scope, `plays pattern ${hex(n.pattern)} instead of ${hex(m.pattern)}`, "position", posB(j!));
        if (ta[i!] !== tb[j!]) add("order", scope, `transpose ${signed(ta[i!]!)} -> ${signed(tb[j!]!)}`, "position", posB(j!));
        if (m.repeat !== n.repeat) add("order", scope, `plays ${m.repeat} -> ${n.repeat} times`, "position", posB(j!));
        if (key(m.commands ?? []) !== key(n.commands ?? [])) add("order", scope, `commands ${words((m.commands ?? []).map(commandText))} -> ${words((n.commands ?? []).map(commandText))}`, "position", posB(j!));
      }
      const positions = new Map(aligned.flatMap(([i, j]) => (i === undefined || j === undefined ? [] : [[i, j] as const])));
      const m = from.loop, n = to.loop;
      if (!m || !n) {
        if (m || n || from.end !== to.end) add("loop", scope, m ? "no longer loops" : n ? `now loops to position ${posB(n.entry)}` : `end of list stops the ${to.end ?? "song"}`);
      } else if ((m.entry === from.order.length ? to.order.length : positions.get(m.entry) ?? m.entry) !== n.entry || m.subtune !== n.subtune || m.from !== n.from) {
        add("loop", scope, `loop moved from position ${posA(m.entry)} to ${posB(n.entry)}`);
      }
      if (key(from.tail) !== key(to.tail)) add("order", scope, `commands after the last pattern ${words(from.tail)} -> ${words(to.tail)}`);
    }
  }

  // Sharing: places that played one pattern (or instrument program) and now play different ones, and the reverse.
  for (const [was, now] of places) {
    const kept = patterns.get(was);
    const others = now.filter((p) => p.now !== kept);
    if (now.length > 1 && others.length && new Set(now.map((p) => p.now)).size > 1) {
      for (const other of others) add("sharing", `pattern ${hex(was)}`, `no longer shared: ${other.where} now plays pattern ${hex(other.now)}`);
    }
  }
  for (const [id, to] of patterns) {
    for (const [other, same] of patterns) {
      if (id < other && same === to) add("sharing", `pattern ${hex(to)}`, `now shared by the places of patterns ${hex(id)} and ${hex(other)}`);
    }
  }
  for (const x of a.instruments) {
    for (const y of a.instruments) {
      if (x.id >= y.id) continue;
      const m = b.instruments.find((i) => i.id === instruments.get(x.id)), n = b.instruments.find((i) => i.id === instruments.get(y.id));
      if (!m || !n) continue;
      for (const kind of Object.keys(x.tables) as Array<keyof Instrument["tables"]>) {
        const shared = (p: Instrument, q: Instrument) => p.tables[kind] !== undefined && key(p.tables[kind]) === key(q.tables[kind]);
        if (shared(x, y) && !shared(m, n)) add("sharing", `instruments ${hex(m.id)} and ${hex(n.id)}`, `no longer share their ${kind} table program`);
      }
    }
  }

  // Added, removed and unused elements.
  const usedPatterns = (p: TrackerProject) => new Set(p.subtunes.flatMap((s) => s.channels.flatMap((c) => c.order.map((e) => e.pattern))));
  const usedInstruments = (p: TrackerProject) => {
    const played = usedPatterns(p);
    return new Set(p.patterns.filter((x) => played.has(x.id)).flatMap((x) => x.rows.flatMap((r) => (r.instrument === undefined ? [] : [r.instrument]))));
  };
  const elements = (what: string, from: ReadonlyArray<{ id: number }>, to: ReadonlyArray<{ id: number }>, matched: Map<number, number>,
    before: Set<number>, after: Set<number>, empty: (side: 0 | 1, id: number) => boolean): void => {
    const kept = new Set(matched.values());
    for (const x of from) {
      const now = matched.get(x.id);
      if (now === undefined) { if (!empty(0, x.id) || before.has(x.id)) add("element", `${what} ${hex(x.id)}`, "removed"); }
      else if (before.has(x.id) && !after.has(now)) add("element", `${what} ${hex(now)}`, "no longer used");
    }
    for (const y of to) if (!kept.has(y.id) && (!empty(1, y.id) || after.has(y.id))) add("element", `${what} ${hex(y.id)}`, after.has(y.id) ? "added" : "added, not used");
  };
  elements("pattern", a.patterns, b.patterns, patterns, usedPatterns(a), usedPatterns(b),
    (side, id) => (side ? b : a).patterns.find((p) => p.id === id)!.rows.every(blankRow));
  elements("instrument", a.instruments, b.instruments, instruments, usedInstruments(a), usedInstruments(b),
    (side, id) => (side ? b : a).instruments.find((i) => i.id === id)!.implicit === true);

  // Song-wide values.
  for (const field of ["title", "author", "copyright"] as const) if (a.texts[field].text !== b.texts[field].text) add("name", "song", `${field} "${a.texts[field].text}" -> "${b.texts[field].text}"`);
  const song: Array<[ChangeKind, string, unknown, unknown]> = [
    ["tempo", "player calls per frame", a.callsPerFrame, b.callsPerFrame], ["tempo", "video clock", a.clock, b.clock],
    ["element", "SID chips", a.sids, b.sids], ["element", "SID model", a.sidModels, b.sidModels],
    ["element", "file format version", a.source.version, b.source.version], ["element", "driver", a.source.driver, b.source.driver],
  ];
  for (const [kind, name, before, after] of song) if (key(before) !== key(after)) add(kind, "song", `${name} ${words(before)} -> ${words(after)}`);

  // Data the model has no field for (player code, editor settings, the spelling of packed data).
  if (changes.length === 0 && !Buffer.from(A.bytes).equals(B.bytes)) {
    const stored = (p: TrackerProject) => p.extras.map((e) => `${e.kind} ${e.element}\n${key(e.bytes)}`);
    const before = new Set(stored(a)), after = new Set(stored(b));
    const kinds = new Set([...[...after].filter((e) => !before.has(e)), ...[...before].filter((e) => !after.has(e))].map((e) => e.slice(0, e.indexOf(" "))));
    add("stored", "file", `stored data differs, the music does not${kinds.size ? ` (${[...kinds].join(", ")})` : ""}`);
  }
  return changes;
}

// --- text ------------------------------------------------------------------------------------------------------------

const MAX_LINES = 40;
const MAX_PLACES = 8;

/** Equal changes are one line that lists every place. */
export function groupLines(changes: readonly TrackerChange[]): string[] {
  const groups = new Map<string, { what: string; scopes: Map<string, { unit?: string; at: string[] }> }>();
  for (const change of changes) {
    const id = `${change.kind}\n${change.what}`;
    const group = groups.get(id) ?? { what: change.what, scopes: new Map() };
    const scope = group.scopes.get(change.scope) ?? { unit: change.unit, at: [] };
    if (change.at !== undefined) scope.at.push(change.at);
    group.scopes.set(change.scope, scope);
    groups.set(id, group);
  }
  return [...groups.values()].map(({ what, scopes }) => {
    const places = [...scopes].map(([scope, { unit, at }]) => (at.length
      ? `${scope} ${unit}${at.length > 1 ? "s" : ""} ${at.slice(0, MAX_PLACES).join(", ")}${at.length > MAX_PLACES ? ` and ${at.length - MAX_PLACES} more` : ""}`
      : scope));
    return `${places.join("; ")}: ${what}`;
  });
}

const KIND_WORDS: Record<ChangeKind, string> = {
  note: "note", instrument: "instrument", command: "command", table: "table", order: "order list", loop: "loop", tempo: "tempo",
  name: "name", sharing: "sharing", element: "element", stored: "stored data",
};

export function summaryLine(changes: readonly TrackerChange[]): string {
  if (!changes.length) return "summary: no differences";
  const counts = new Map<ChangeKind, number>();
  for (const { kind } of changes) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return `summary: ${changes.length} change${changes.length === 1 ? "" : "s"} (${[...counts].map(([kind, n]) => `${n} ${KIND_WORDS[kind]}`).join(", ")})`;
}

export function changeLines(changes: readonly TrackerChange[]): string[] {
  const lines = groupLines(changes);
  return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `... ${lines.length - MAX_LINES} more lines; use --json for all changes`] : lines;
}
