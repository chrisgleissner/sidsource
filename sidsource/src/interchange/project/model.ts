// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The tracker project model (doc/design/tracker-project.md): what a tracker file holds, in the units of the source.
// Pitches are semitones above C-0, times are player calls, and table positions are counted from 0.

import type { Adsr, JumpStep, WavePitch } from "../program/model.js";
import { TARGET_CAPABILITIES } from "./capabilities.js";

/** The element as the source file stored it. Only a writer of the same format may read the bytes. */
export interface Origin { id: string; bytes: Uint8Array }

/** A text field; `raw` is the field as stored and stays valid only while it still decodes to `text`. */
export interface TrackerText { text: string; raw?: Uint8Array }

export type TableKind = "wave" | "pulse" | "filter" | "speed" | "chord" | "tempo" | "command" | "restart";
/** A table that an instrument can start and a command can select. */
export type StartedTable = "wave" | "pulse" | "filter" | "chord" | "tempo" | "restart";
/**
 * A position in a table. `reset` says when the player returns to it: at every note, or only when a row names the instrument
 * (absent: the rule of the source player).
 */
export interface TableRef { table: number; position: number; reset?: "note" | "instrument" }

/**
 * A speed of a slide or a vibrato: register units for each call, the semitone distance at the current note divided by 2^shift,
 * or an index into the exponential table of the player, to which the player adds the note.
 */
export type Rate = { unit: "register"; value: number } | { unit: "semitone"; shift: number } | { unit: "exponential"; index: number };
/**
 * A triangle. `callsPerDirection` calls move one way before it turns (0: it never turns); the first direction takes `firstCalls`
 * calls in `firstDirection` (a half means that the first call moves half the depth). `depth` is the change in each call and
 * `growth` the register units added to it in each call.
 */
export interface VibratoShape { depth: Rate; callsPerDirection: number; firstCalls: number; firstDirection: "up" | "down"; growth?: number }
/** How long a continuous effect acts: while the row has it, until the next note, or until another command replaces it. */
export type Lasts = "row" | "note" | "changed";

/**
 * A command of a row, an order entry or a table. `entry` is the position of the command table that a row takes the command
 * from, under the same rule as `ref`. A `ref` of a slide, vibrato or tempo command is the entry of a table that the
 * source shares the value through; the value in the command is authoritative, and a writer keeps `ref` only while the entry
 * holds that value.
 */
export type Command = CommandValue & { entry?: TableRef };
type CommandValue =
  | { kind: "slide"; direction: "up" | "down"; rate: Rate | null; lasts: Lasts; ref?: TableRef }
  | { kind: "portamento"; rate: Rate | "immediate"; lasts: Lasts; ref?: TableRef }
  | { kind: "vibrato"; shape: VibratoShape | null; lasts: Lasts; ref?: TableRef }
  /** `lasts` `note`: until the next note; `changed`: until a note names the instrument again. */
  | { kind: "envelope"; attack?: number; decay?: number; sustain?: number; release?: number; lasts?: "note" | "changed" }
  | { kind: "waveform"; value: number }
  /** Starts the table at `ref`; `ref` null stops it. */
  | { kind: "table"; table: StartedTable; ref: TableRef | null; relative?: false }
  /** Starts it at a position counted from where the table of the sounding instrument starts. */
  | { kind: "table"; table: StartedTable; ref: Omit<TableRef, "table">; relative: true }
  /**
   * `cutoff` is in 1/16 of a step of $D416 (0 to 4095), `resonance` the high nibble of $D417, `route` its low nibble or the
   * voice of the command, `mode` the bits 4 to 6 of $D418.
   */
  | { kind: "filter"; cutoff?: number; resonance?: number; route?: number | "voice"; mode?: number }
  | { kind: "volume"; value: number }
  /** Ends the running slide, vibrato or portamento; the pitch stays where it is. */
  | { kind: "stop" }
  /**
   * Calls for each row. `cycle` holds one value, several that alternate, or null for the funk tempo pair that is already set;
   * `start` is then the value of the pair that the next row uses.
   */
  | { kind: "tempo"; scope: "voice" | "all"; cycle: number[] | null; start?: number; ref?: TableRef }
  | { kind: "delay"; calls: number }
  /** Register units added to the frequency of the voice while it sounds. */
  | { kind: "detune"; value: number }
  /** Plays the chord at `ref` of the chord table, `calls` calls for each of its notes; `ref` null ends the chord. */
  | { kind: "chord"; ref: TableRef | null; calls?: number }
  /** Sets the 12-bit pulse width. */
  | { kind: "pulse"; value: number }
  /** Writes the 16-bit frequency of the voice. */
  | { kind: "offset"; value: number }
  /** A command of the source that has no kind here; `meaning` says what its player does with it, as a sentence. */
  | { kind: "raw"; code: number; value: number; meaning?: string };

export type Note =
  /** `restart` false: the pitch changes and the envelope and the tables of the sounding note continue. */
  | { kind: "on"; pitch: number; restart: boolean }
  | { kind: "off" }
  | { kind: "gate-on" }
  | { kind: "rest" }
  | { kind: "raw"; value: number };

/**
 * `columns` names, for each command, the column of the source row that holds it, for a source whose columns differ in what
 * they can hold; absent: all in the effect column.
 */
export interface Row { note: Note; instrument?: number; commands: Command[]; columns?: Array<"note" | "instrument" | "effect"> }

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
   * the repeat count and the pattern, or the pattern alone. `entry` equal to the list length names `tail`. `subtune` (from 0)
   * names another subtune whose lists take over.
   */
  loop: { entry: number; from: "entry" | "repeat" | "pattern"; subtune?: number } | null;
  /** With `loop` null: whether the end of the list stops this voice or the whole song. */
  end?: "voice" | "song";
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
  wait: number;
  /** Further calls after the step acts before the next step starts. */
  hold?: number;
  /** Control register byte, or null to keep the waveform. */
  control: number | null;
  /** `abs` is in semitones above C-0; `chord` takes the note of the chord that is running. */
  pitch: WavePitch | "chord";
  /** Register units added to the frequency in this step. */
  detune?: number;
}
/**
 * A step of a pulse or a filter table. `set` is written in the first call of the step, `add` in each of its `calls` calls
 * (`calls` 0: the player stays on the step), then `idle` further calls pass. `track` is the keyboard tracking value of the
 * player, `next` the position that follows (absent: the following entry; null: the table stops). `delay` is the number of
 * the first of the `calls` calls in which `add` is not applied yet.
 */
export interface SweepStep { set?: number; add?: number; calls: number; idle?: number; delay?: number; track?: number; next?: number | null }
/** `set` is the 12-bit pulse width. */
export type PulseEntry = { kind: "pulse" } & SweepStep;
/** `set` and `add` are cutoff values in 1/16 of a step of $D416; `route` as in the filter command. */
export type FilterEntry = { kind: "filter"; mode?: number; resonance?: number; route?: number | "voice" } & SweepStep;
export type TypedEntry =
  | WaveEntry
  | PulseEntry
  | FilterEntry
  | { kind: "speed"; left: number; right: number }
  /** Semitones added to the note. */
  | { kind: "chord"; semitones: number }
  /** Calls of one row. */
  | { kind: "tempo"; calls: number }
  /** The envelope of one row of a hard restart table. */
  | { kind: "restart"; envelope: Adsr }
  /** `delay` is the number of calls that a row of this command table entry also waits before its note. */
  | { kind: "command"; command: Command; delay?: number }
  /** `fromStart`: `jump` counts from the position where the table was started. */
  | ({ kind: "jump"; fromStart?: true } & JumpStep)
  | { kind: "end" };
/** `raw` keeps the two bytes of the source when `meaning`, the decoded step, would be written differently. */
export type TableEntry = TypedEntry | { kind: "raw"; left: number; right: number; meaning: TypedEntry };

export interface Table { id: number; kind: TableKind; entries: TableEntry[]; origin?: Origin }

/**
 * For each part of the player, whether it advances once in each video frame or in every player call. `row` is the sequencer
 * (tempo counter and rows), `motion` slides, portamento and vibrato.
 */
export type Advance = Record<"row" | "motion" | "wave" | "pulse" | "filter", "frame" | "call">;

/** Behaviour of the source player that changes what a row means. */
export interface PlayerRules {
  /** The call of a row, from 0, in which the commands of the row first act on a row with a note. */
  commandCall: number;
  /** A row that names an instrument without a note: it changes only the vibrato, starts its tables, or waits for the next note. */
  instrumentWithoutNote: "vibrato" | "tables" | "next-note";
  /** The instrument whose `gateLead` applies before a note; absent: the sounding one, `next`: that of the coming note. */
  gateLeadFrom?: "next";
}

export interface Instrument {
  id: number;
  name: TrackerText;
  /** Attack, decay, sustain, release. */
  envelope: Adsr;
  /** What the player writes on the first call of a note; null keeps the value of the voice. */
  start: { control: number | null; gate: boolean | null };
  /** Calls before the next note in which the player prepares it, while this instrument sounds. */
  gateLead: number;
  /**
   * What the player writes in those calls before a note of this instrument: whether the gate goes off, the envelope
   * (`player`: the value that the player is set to, which the file does not store; `releaseOnly`: only its sustain and
   * release) and the control byte. Null: nothing.
   */
  restart: { gateOff: boolean; envelope: Adsr | "player" | null; control: number | null; releaseOnly?: boolean } | null;
  /** `delay` is the number of calls of effects before the vibrato starts; null: it never starts. */
  vibrato: { shape: VibratoShape | null; ref?: TableRef; delay: number | null };
  tables: Partial<Record<StartedTable, TableRef>>;
  /** A note that names the instrument routes its voice to the filter. */
  routeFilter?: boolean;
  /** Positions that the tables jump to when the gate goes off. */
  gateOff?: Partial<Record<StartedTable, number>>;
  /** Semitones added to every note of the instrument. */
  transpose?: number;
  /** The 12-bit pulse width set at the start of a note. */
  pulseWidth?: number;
  /** Calls for each step of the wave table; absent: one. */
  waveSpeed?: number;
  /** Where this instrument differs from the `advance` of the project. */
  advance?: Partial<Advance>;
  /** True for an instrument that a pattern names and the file does not store. */
  implicit?: boolean;
  origin?: Origin;
}

/** What the model has no field for, with the element it belongs to. `subtune` and `channel` are counted from 0. */
export type Extra = { kind: string; element: string; subtune?: number; channel?: number; bytes: Uint8Array };

export interface TrackerProject {
  /** `translatedFrom`: the format of the source of a project that was translated into the terms of `format`. */
  source: { format: string; version: string; driver?: string; translatedFrom?: string };
  texts: { title: TrackerText; author: TrackerText; copyright: TrackerText };
  /** Only when the file stores it. */
  clock?: "PAL" | "NTSC";
  sidModels?: Array<"6581" | "8580">;
  sids: number;
  callsPerFrame: number;
  advance: Advance;
  rules: PlayerRules;
  subtunes: Subtune[];
  patterns: Pattern[];
  instruments: Instrument[];
  tables: Table[];
  extras: Extra[];
}

/** The project with one of its subtunes (from 0) and what belongs to it. */
export function selectSubtune(project: TrackerProject, index: number): TrackerProject {
  return {
    ...project,
    subtunes: [project.subtunes[index]!],
    extras: project.extras.filter((e) => e.subtune === undefined || e.subtune === index).map((e) => (e.subtune === undefined ? e : { ...e, subtune: 0 })),
  };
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
  const limits = TARGET_CAPABILITIES[project.source.format]?.tables;
  const position = (where: string, ref: TableRef, kind: TableKind): void => {
    const table = project.tables.find((t) => t.id === ref.table);
    const limit = limits?.[kind]?.entries ?? 0x10000;
    if (table?.kind !== kind) problems.push(`${where} names ${kind} table ${ref.table}, which does not exist`);
    else if (!Number.isInteger(ref.position) || ref.position < 0 || ref.position >= limit) problems.push(`${where} names position ${ref.position} of the ${kind} table, which holds ${limit}`);
  };
  const command = (where: string, c: Command): void => {
    if (c.entry) position(where, c.entry, "command");
    if (c.kind === "table") { if (c.ref && !c.relative) position(where, c.ref, c.table); }
    else if (c.kind === "chord") { if (c.ref) position(where, c.ref, "chord"); }
    else if (c.kind === "tempo") { if (c.ref) position(where, c.ref, project.tables.find((t) => t.id === c.ref!.table)?.kind === "tempo" ? "tempo" : "speed"); }
    else if ((c.kind === "slide" || c.kind === "portamento" || c.kind === "vibrato") && c.ref) position(where, c.ref, "speed");
  };
  project.subtunes.forEach((subtune, s) => subtune.channels.forEach((channel, v) => {
    const where = `order list ${s + 1}.${v + 1}`;
    for (const entry of channel.order) {
      if (!patterns.has(entry.pattern)) problems.push(`${where} names pattern ${entry.pattern}, which does not exist`);
      entry.commands?.forEach((c) => command(where, c));
    }
    channel.tail?.commands?.forEach((c) => command(where, c));
    const loop = channel.loop;
    if (loop && loop.subtune === undefined && !(loop.entry >= 0 && loop.entry <= channel.order.length)) problems.push(`${where} loops to entry ${loop.entry} of ${channel.order.length}`);
    if (loop?.subtune !== undefined && !project.subtunes[loop.subtune]) problems.push(`${where} continues in subtune ${loop.subtune + 1}, which does not exist`);
  }));
  for (const pattern of project.patterns) pattern.rows.forEach((row, r) => {
    const where = `pattern ${pattern.id} row ${r}`;
    if (row.instrument !== undefined && !instruments.has(row.instrument)) problems.push(`${where} names instrument ${row.instrument}, which does not exist`);
    row.commands.forEach((c) => command(where, c));
  });
  for (const instrument of project.instruments) {
    const where = `instrument ${instrument.id}`;
    for (const [kind, ref] of Object.entries(instrument.tables)) position(where, ref, kind as TableKind);
    if (instrument.vibrato.ref) position(where, instrument.vibrato.ref, "speed");
  }
  for (const table of project.tables) table.entries.forEach((stored, at) => {
    const entry = stored.kind === "raw" ? stored.meaning : stored;
    const where = `${table.kind} table ${table.id} entry ${at}`;
    if (entry.kind === "jump") position(where, { table: table.id, position: entry.jump }, table.kind);
    if (entry.kind === "command") command(where, entry.command);
    if ((entry.kind === "pulse" || entry.kind === "filter") && typeof entry.next === "number") position(where, { table: table.id, position: entry.next }, table.kind);
  });
  return problems;
}
