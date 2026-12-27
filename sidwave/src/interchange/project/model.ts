// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDWave Player Exception.
// The tracker project model (doc/design/tracker-project.md): what a tracker file holds, in the units of the source.
// Pitches are semitones above C-0, times are player calls, and table positions are counted from 0.

import type { Adsr, JumpStep, WavePitch } from "../program/model.js";

/** The element as the source file stored it. Only a writer of the same format may read the bytes. */
export interface Origin { id: string; bytes: Uint8Array }

/** A text field; `raw` is the field as stored and stays valid only while it still decodes to `text`. */
export interface TrackerText { text: string; raw?: Uint8Array }

export type TableKind = "wave" | "pulse" | "filter" | "speed";
export interface TableRef { table: number; position: number }

/** A speed of a slide or a vibrato: register units for each call, or the semitone distance at the current note divided by 2^shift. */
export type Rate = { unit: "register"; value: number } | { unit: "semitone"; shift: number };
/** `calls` is the player's compare value: the vibrato changes direction after it is exceeded. */
export interface VibratoShape { depth: Rate; calls: number }

/**
 * A command of a row, an order entry or a table. `ref` is the position in the speed table that the source shares the value
 * through; the value in the command is authoritative, and a writer keeps `ref` only while the entry holds that value.
 */
export type Command =
  | { kind: "slide"; direction: "up" | "down"; rate: Rate | null; ref?: number }
  | { kind: "portamento"; rate: Rate | "immediate"; ref?: number }
  | { kind: "vibrato"; shape: VibratoShape | null; ref?: number }
  | { kind: "envelope"; attack?: number; decay?: number; sustain?: number; release?: number }
  | { kind: "waveform"; value: number }
  /** Starts a table; `position` null stops it. */
  | { kind: "table"; table: "wave" | "pulse" | "filter"; position: number | null }
  /** Register values: `cutoff` is the byte of $D416, `route` the low and `resonance` the high nibble of $D417, `mode` the bits 4 to 6 of $D418. */
  | { kind: "filter"; cutoff?: number; resonance?: number; route?: number; mode?: number }
  | { kind: "volume"; value: number }
  /**
   * Calls for each row. `cycle` holds one value, several that alternate, or null for the funk tempo pair that is already set;
   * `start` is then the value of the pair that the next row uses.
   */
  | { kind: "tempo"; scope: "voice" | "all"; cycle: number[] | null; start?: number; ref?: number }
  | { kind: "delay"; calls: number }
  /** A command of the source that has no kind here. */
  | { kind: "raw"; code: number; value: number };

export type Note =
  | { kind: "on"; pitch: number }
  | { kind: "tie"; pitch?: number }
  | { kind: "off" }
  | { kind: "gate-on" }
  | { kind: "rest" }
  | { kind: "raw"; value: number };

export interface Row { note: Note; instrument?: number; commands: Command[] }

export interface Pattern {
  id: number;
  name?: string;
  rows: Row[];
  /** True for a pattern that an order list names and the file does not store. */
  implicit?: boolean;
  origin?: Origin;
}

export interface OrderEntry {
  pattern: number;
  /** Semitones; sets the transposition before this entry. Absent: the transposition stays as it is. */
  transpose?: number;
  /** Number of times the pattern plays. */
  repeat: number;
  commands?: Command[];
}

export interface Channel {
  order: OrderEntry[];
  /**
   * Where the list continues after its end, or null when it stops. `from` says which part of the entry runs again: all of it,
   * the repeat count and the pattern, or the pattern alone. `entry` equal to the list length names `tail`.
   */
  loop: { entry: number; from: "entry" | "repeat" | "pattern" } | null;
  /** Commands after the last entry, which the loop passes. */
  tail?: { transpose?: number; commands?: Command[] };
  origin?: Origin;
}

export interface Subtune {
  /** Calls for each row at the start. */
  tempo: { cycle: number[] };
  channels: Channel[];
}

export interface WaveEntry {
  kind: "wave";
  /** Calls the player waits before the step acts. */
  delay: number;
  /** Control register byte, or null to keep the waveform. */
  control: number | null;
  /** `abs` is in semitones above C-0. */
  pitch: WavePitch;
}
/** `set` is the 12-bit pulse width; `add` changes it in each of `calls` calls. */
export type PulseEntry = { kind: "pulse"; set: number } | { kind: "pulse"; add: number; calls: number };
export type FilterEntry =
  | { kind: "filter-control"; mode: number; resonance: number; route: number }
  | { kind: "filter"; cutoff: number }
  | { kind: "filter"; add: number; calls: number };
export type TableEntry =
  | WaveEntry
  | PulseEntry
  | FilterEntry
  | { kind: "speed"; left: number; right: number }
  | { kind: "command"; command: Command }
  | { kind: "raw"; left: number; right: number }
  | ({ kind: "jump" } & JumpStep)
  | { kind: "end" };

export interface Table { id: number; kind: TableKind; entries: TableEntry[]; /** Largest number of entries the source can hold. */ capacity: number; origin?: Origin }

export interface Instrument {
  id: number;
  name: TrackerText;
  /** Attack, decay, sustain, release. */
  envelope: Adsr;
  /** What the player writes on the first call of a note; null keeps the value of the voice. */
  start: { control: number | null; gate: boolean | null };
  /**
   * The calls before the next note: how many, whether the gate goes off, the envelope written in them (`player`: the value
   * that the player is set to, which the file does not store) and the control byte. Null values keep the voice as it is.
   */
  restart: { calls: number; gateOff: boolean; envelope: Adsr | "player" | null; control: number | null } | null;
  vibrato: { shape: VibratoShape | null; ref?: number; delay: number };
  tables: Partial<Record<"wave" | "pulse" | "filter", TableRef>>;
  /** True for an instrument that a pattern names and the file does not store. */
  implicit?: boolean;
  origin?: Origin;
}

/** What the model has no field for, with the element it belongs to. */
export type Extra = { kind: string; element: string; bytes: Uint8Array };

export interface TrackerProject {
  source: { format: string; version: string; driver?: string };
  texts: { title: TrackerText; author: TrackerText; copyright: TrackerText };
  /** Only when the file stores it. */
  clock?: "PAL" | "NTSC";
  sidModels?: Array<"6581" | "8580">;
  sids: number;
  callsPerFrame: number;
  subtunes: Subtune[];
  patterns: Pattern[];
  instruments: Instrument[];
  tables: Table[];
  extras: Extra[];
}

/** The problems of the references of a project; empty when every id, table position and loop names something. */
export function projectProblems(project: TrackerProject): string[] {
  const problems: string[] = [];
  const ids = (what: string, list: ReadonlyArray<{ id: number }>): Set<number> => {
    const seen = new Set<number>();
    for (const { id } of list) { if (seen.has(id)) problems.push(`${what} ${id} occurs twice`); seen.add(id); }
    return seen;
  };
  const patterns = ids("pattern", project.patterns);
  const instruments = ids("instrument", project.instruments);
  ids("table", project.tables);
  const tableOf = (kind: TableKind): Table | undefined => project.tables.find((t) => t.kind === kind);
  const position = (where: string, table: Table | undefined, at: number): void => {
    if (!table) problems.push(`${where} names a table that does not exist`);
    else if (!Number.isInteger(at) || at < 0 || at >= table.capacity) problems.push(`${where} names position ${at} of the ${table.kind} table, which holds ${table.capacity}`);
  };
  const command = (where: string, c: Command): void => {
    if (c.kind === "table" && c.position !== null) position(where, tableOf(c.table), c.position);
    if ("ref" in c && c.ref !== undefined) position(where, tableOf("speed"), c.ref);
  };
  project.subtunes.forEach((subtune, s) => subtune.channels.forEach((channel, v) => {
    const where = `order list ${s + 1}.${v + 1}`;
    for (const entry of channel.order) {
      if (!patterns.has(entry.pattern)) problems.push(`${where} names pattern ${entry.pattern}, which does not exist`);
      entry.commands?.forEach((c) => command(where, c));
    }
    channel.tail?.commands?.forEach((c) => command(where, c));
    if (channel.loop && !(channel.loop.entry >= 0 && channel.loop.entry <= channel.order.length)) problems.push(`${where} loops to entry ${channel.loop.entry} of ${channel.order.length}`);
  }));
  for (const pattern of project.patterns) pattern.rows.forEach((row, r) => {
    const where = `pattern ${pattern.id} row ${r}`;
    if (row.instrument !== undefined && !instruments.has(row.instrument)) problems.push(`${where} names instrument ${row.instrument}, which does not exist`);
    row.commands.forEach((c) => command(where, c));
  });
  for (const instrument of project.instruments) {
    const where = `instrument ${instrument.id}`;
    for (const [kind, ref] of Object.entries(instrument.tables)) {
      const table = project.tables.find((t) => t.id === ref.table);
      position(where, table?.kind === kind ? table : undefined, ref.position);
    }
    if (instrument.vibrato.ref !== undefined) position(where, tableOf("speed"), instrument.vibrato.ref);
  }
  for (const table of project.tables) table.entries.forEach((entry, at) => {
    if (entry.kind === "jump") position(`${table.kind} table entry ${at}`, table, entry.jump);
    if (entry.kind === "command") command(`${table.kind} table entry ${at}`, entry.command);
  });
  return problems;
}
