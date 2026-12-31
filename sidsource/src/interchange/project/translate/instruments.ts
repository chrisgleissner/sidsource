// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Instruments and their tables. Each instrument gets a table of its own for each kind, read from where the source starts
// it; a target with one table of a kind places them one after another.

import { InterchangeLimitError } from "../../errors.js";
import { LossCode } from "../../loss.js";
import type { TargetCapabilities } from "../capabilities.js";
import type { Instrument, StartedTable, Table, TableEntry, TableRef, TrackerProject, TypedEntry, VibratoShape } from "../model.js";
import { rateUnits } from "../rates.js";
import { translateRestart, type Clocks } from "./clocks.js";
import type { TranslationLog } from "./log.js";
import { nearestRate } from "./motion.js";
import { programEntries, readProgram, setPulse, translateSweep, translateWave, type Program } from "./tables.js";
import { translateName } from "./texts.js";

const KINDS = ["wave", "pulse", "filter"] as const;
type Kind = (typeof KINDS)[number];
/** Rows that the three tables of an instrument of its own tables share. */
const INSTRUMENT_ROWS = 37;

/** Where an instrument is played. */
export interface Use {
  /** The voices of a SID that play it, as routing bits. */
  voices: number;
  /** The pitches it is played at. */
  pitches: number[];
  /** The calls of a row where it is first played. */
  rowCalls: number;
}

export interface TranslatedInstruments {
  instruments: Instrument[];
  tables: Table[];
  /**
   * The position of a program of the source in the table of an instrument, appended to it when it is not there yet.
   * `position` null: a position where the table stops.
   */
  program(instrument: number, kind: Kind, table: number | null, position: number): TableRef | undefined;
  /** A one-step pulse program that sets the width. */
  width(instrument: number, value: number): TableRef | undefined;
  /** A one-step filter program. */
  filter(instrument: number, step: { set?: number; mode: number; resonance: number; route: number | "voice" }): TableRef | undefined;
  /**
   * The wave program of the instrument with the notes of the chord at `position` added to its pitches, from its start
   * (`attack`) or from where it repeats.
   */
  chord(instrument: number, table: number, position: number, attack: boolean): TableRef | undefined;
  /** Semitones that the notes of the instrument are lowered by, because its wave program is written that much higher. */
  shift(instrument: number): number;
  /** The vibrato of an instrument of a target that plays it by row commands, with its delay in calls of effects. */
  vibrato(instrument: number): { shape: VibratoShape; delay: number } | undefined;
  /** Classifies the source tables; call it after every `program`. */
  finish(): void;
}

export function translateInstruments(project: TrackerProject, instruments: readonly Instrument[], source: TargetCapabilities, target: TargetCapabilities,
  clocks: Clocks, use: ReadonlyMap<number, Use>, log: TranslationLog): TranslatedInstruments {
  const byId = new Map(project.tables.map((t) => [t.id, t]));
  const covered = new Map<number, Set<number>>();
  const cover = (table: number, position: number): void => {
    const entries = byId.get(table)?.entries ?? [];
    let set = covered.get(table);
    if (!set) covered.set(table, (set = new Set()));
    for (let i = position; i < entries.length && !set.has(i);) {
      set.add(i);
      const stored = entries[i]!, entry = stored.kind === "raw" ? stored.meaning : stored;
      if (entry.kind === "end") break;
      if (entry.kind === "jump") i = entry.jump;
      else if ((entry.kind === "pulse" || entry.kind === "filter") && entry.next !== undefined) { if (entry.next === null) break; i = entry.next; }
      else i++;
    }
  };

  // The voices whose routing a filter table of the song switches on.
  let routed = 0;
  for (const table of project.tables) for (const stored of table.entries) {
    const entry = stored.kind === "raw" ? stored.meaning : stored;
    if (entry.kind === "filter" && typeof entry.route === "number") routed |= entry.route;
  }

  const tables: Table[] = [];
  let nextTable = 0;
  const own = new Map<number, Partial<Record<Kind, Table>>>();
  const contexts = new Map<number, { instrument: Instrument; use: Use }>();
  const shifts = new Map<number, number>();
  const rowVibrato = new Map<number, { shape: VibratoShape; delay: number }>();

  const convert = (instrument: Instrument, kind: Kind, program: Program, element: string, pauses = true): Program => {
    if (kind === "wave") {
      const chordRef = instrument.tables.chord;
      const chord = chordRef ? readProgram(byId.get(chordRef.table), chordRef.position) : undefined;
      if (chordRef) cover(chordRef.table, chordRef.position);
      const shift = shifts.get(instrument.id);
      const out = translateWave(program, target, {
        element, speed: instrument.waveSpeed ?? 1, transpose: target.wave.transpose ? 0 : instrument.transpose ?? 0,
        control: instrument.start.control ?? 0, log,
        ...(chord ? { chord: { notes: chord.steps.flatMap((s) => (s.kind === "chord" ? [s.semitones] : [])), loops: chord.loop !== undefined } } : {}),
        ...(shift === undefined ? {} : { shift }),
      });
      if (shift === undefined) shifts.set(instrument.id, out.shift ?? 0);
      return out;
    }
    const { use: at } = contexts.get(instrument.id)!;
    const pause = kind === "pulse" && pauses && source.sweep.pausesPulse && !target.sweep.pausesPulse && clocks.callsPerFrame === 1 && instrument.gateLead > 0 && at.rowCalls > instrument.gateLead
      ? { every: at.rowCalls, at: at.rowCalls - instrument.gateLead } : undefined;
    return translateSweep(program, source, target, { element, kind, route: at.voices || 1, log, ...(pause ? { pause } : {}) });
  };

  const rows = (id: number): number => Object.values(own.get(id)!).reduce((n, t) => n + t!.entries.length, 0);
  const append = (id: number, kind: Kind, program: Program): TableRef | undefined => {
    const set = own.get(id)!;
    // A target with a fixed table of commands also has one table of each other kind.
    let table = set[kind] ?? (target.commandTable ? shared.get(kind) : undefined);
    if (!table) { table = { id: nextTable++, kind, entries: [] }; tables.push(table); shared.set(kind, table); }
    set[kind] = table;
    const linked = target.sweep.nextInStep && kind !== "wave";
    const entriesAt = (base: number): TableEntry[] => (linked ? linkedEntries(program, base) : programEntries(program, base));
    // Row 0 of such a table is the one that a stopped program waits on.
    if (linked && !table.entries.length) table.entries.push({ kind, add: 0, calls: 1, next: null, ...(kind === "filter" ? { delay: 1 } : {}) } as TableEntry);
    if (linked && !program.steps.length) return { table: table.id, position: 0 };
    // The same program is there once.
    const length = entriesAt(0).length;
    for (let at = linked ? 1 : 0; at + length <= table.entries.length; at++) {
      const written = entriesAt(at);
      if (written.every((e, i) => JSON.stringify(e) === JSON.stringify(table.entries[at + i]))) return { table: table.id, position: at };
    }
    const position = table.entries.length;
    const entries = entriesAt(position);
    if (target.tables.wave?.scope === "instrument" && rows(id) + entries.length > INSTRUMENT_ROWS) return undefined;
    const limit = target.tables[kind];
    if (limit?.scope === "song" && position + entries.length > limit.entries) return undefined;
    table.entries.push(...entries);
    return { table: table.id, position };
  };

  // One table of a kind holds the programs of all instruments of a target without tables of their own.
  const shared = new Map<Kind, Table>();
  const translated = instruments.map((instrument): Instrument => {
    const element = `instrument ${instrument.id}`;
    const at = use.get(instrument.id) ?? { voices: 0, pitches: [], rowCalls: 6 };
    contexts.set(instrument.id, { instrument, use: at });
    own.set(instrument.id, {});
    const refs: Instrument["tables"] = {};

    for (const kind of KINDS) {
      const ref = instrument.tables[kind];
      let program: Program | undefined;
      if (ref) {
        cover(ref.table, ref.position);
        program = convert(instrument, kind, readProgram(byId.get(ref.table), ref.position), element);
      } else if (kind === "filter" && target.tables.filter?.scope === "instrument" && source.tables.filter?.scope === "song" && at.voices & routed) {
        // A step that writes nothing marks the instrument as filtered, so that a note does not take its voice from the filter.
        program = { steps: [{ kind: "filter", add: 0, calls: 0, idle: target.sweep.idle }] };
      }
      if (kind === "pulse" && instrument.pulseWidth !== undefined && !(target.format === source.format)) {
        // The width that the instrument sets itself is the first step of its program.
        const first: TypedEntry = setPulse(instrument.pulseWidth, target);
        program = { steps: [first, ...(program?.steps ?? [])], ...(program?.loop === undefined ? {} : { loop: program.loop + 1 }) };
      }
      if (!program) continue;
      if (!program.steps.length && program.loop === undefined) continue;
      if (kind === "filter" && ref && target.sweep.filterSameCall && !source.sweep.filterSameCall) {
        // The source starts the program a call after the note.
        const wait: TypedEntry = { kind: "filter", add: 0, calls: 1, ...(target.sweep.filterDelay ? { delay: 1 } : {}) };
        program = { steps: [wait, ...program.steps], ...(program.loop === undefined ? {} : { loop: program.loop + 1 }) };
      }
      let placed = append(instrument.id, kind, program);
      // Without the calls that the source skips the program is shorter.
      if (!placed && ref && kind === "pulse") {
        placed = append(instrument.id, kind, convert(instrument, kind, readProgram(byId.get(ref.table), ref.position), element, false));
        log.approximate(element, "the pulse sweep does not stop where the source player skips it");
      }
      if (!placed) throw new InterchangeLimitError(`the ${kind} table of ${element} does not fit into an instrument of the target`);
      // A target with tables in the instrument restarts its sweeps at every note unless the instrument says otherwise.
      const reset = ref?.reset ?? (kind !== "wave" && target.tables[kind]?.scope === "instrument" ? (ref ? "note" as const : "instrument" as const) : undefined);
      refs[kind] = { ...placed, ...(reset && kind !== "wave" && target.tables[kind]?.scope === "instrument" ? { reset } : {}) };
    }
    if (target.tables.wave?.scope === "instrument") {
      // The player resets these tables for every instrument, also for one without a program.
      for (const kind of KINDS) {
        if (refs[kind]) continue;
        let table = own.get(instrument.id)![kind];
        if (!table) { table = own.get(instrument.id)![kind] = { id: nextTable++, kind, entries: [] }; tables.push(table); }
        refs[kind] = { table: table.id, position: 0, ...(kind === "wave" ? {} : { reset: kind === "pulse" ? "instrument" as const : "note" as const }) };
      }
    }
    for (const kind of Object.keys(instrument.tables) as StartedTable[]) {
      if (kind === "chord" && !target.wave.chords) continue;
      if (!(KINDS as readonly string[]).includes(kind) && !target.tables[kind]) log.unsupported(element, `the ${kind} table of the instrument is missing`);
    }
    if (instrument.gateOff && Object.keys(instrument.gateOff).length) log.unsupported(element, "the tables do not jump when the gate goes off, so the release differs", LossCode.INSTRUMENT_SIMPLIFIED);
    if (instrument.routeFilter) log.unsupported(element, "a note does not route its voice to the filter by the instrument", LossCode.FILTER_DROPPED);

    if (source.earlyGlobals !== target.earlyGlobals && refs.filter && instrument.tables.filter) {
      log.approximate(element, `the voice is routed to the filter one call ${target.earlyGlobals ? "earlier" : "later"} at its first note`, 0, LossCode.FILTER_DROPPED);
    }
    let { control, gate } = instrument.start;
    if (target.gateAlways) {
      if (gate === false) log.approximate(element, "the first call of a note switches the gate on");
      gate = true;
    } else if (gate !== null && !target.restart.gateAlone) {
      log.approximate(element, "the first call of a note does not switch the gate alone");
      gate = null;
    }

    // The vibrato of the instrument, at the pitch in the middle of those it plays.
    let vibrato: Instrument["vibrato"] = { shape: null, delay: instrument.vibrato.delay };
    const shape = instrument.vibrato.shape;
    if (shape && instrument.vibrato.delay !== null && rateUnits(shape.depth, at.pitches[0] ?? 48)) vibrato = { shape: translateShape(shape, at.pitches, source, target, clocks, element, log, at.rowCalls), delay: scaled(instrument.vibrato.delay, clocks.scale.motion) };
    else vibrato = target.vibrato.none ?? { shape: null, delay: null };
    if (!target.vibrato.instrument && vibrato.shape && vibrato.delay !== null) {
      rowVibrato.set(instrument.id, { shape: vibrato.shape, delay: vibrato.delay });
      log.approximate(element, "the vibrato of the instrument is played by a command on the row in which it starts, and only there", 0, LossCode.BEND_APPROXIMATED);
      vibrato = { shape: null, delay: null };
    }

    const waveSpeed = target.wave.speed && instrument.waveSpeed && !refs.wave ? instrument.waveSpeed : undefined;
    const advance = Object.fromEntries(target.instrumentAdvance
      .filter((part) => clocks.scale[part] > 1 && clocks.callsPerFrame > 1 && refs[part]).map((part) => [part, "call" as const]));
    const name = translateName(instrument.name, target.nameLength, element, log);
    const { origin: _origin, routeFilter: _route, gateOff: _gateOff, waveSpeed: _speed, transpose, advance: _advance, implicit, pulseWidth: _width, ...rest } = instrument;
    return {
      ...rest, name, start: { control, gate }, vibrato, tables: refs,
      ...translateRestart(instrument, clocks, target, log, source.restart.playerEnvelope),
      ...(transpose && target.wave.transpose ? { transpose } : {}), ...(waveSpeed ? { waveSpeed } : {}),
      ...(Object.keys(advance).length ? { advance } : {}), ...(implicit ? { implicit } : {}),
    };
  });

  return {
    instruments: translated, tables,
    finish() {
      for (const table of project.tables) {
        const element = `${table.kind} table ${table.id}`;
        if (table.kind === "tempo") continue;
        const left = unreached(table, covered.get(table.id));
        // The commands of a command table are read with the rows that use them.
        if (table.kind === "command") { log.note(element, "EQUIVALENT"); continue; }
        // A table of speeds only holds values that commands and instruments name; those were translated with them.
        if (table.kind === "speed") log.note(element, "EQUIVALENT");
        else if (!target.tables[table.kind] && !(table.kind === "chord" && covered.has(table.id))) log.unsupported(element, `the target has no ${table.kind} table`);
        else if (left.length) log.unsupported(element, `${left.length} steps that nothing starts are left out`);
        else log.note(element, "EQUIVALENT");
      }
    },
    program(instrument, kind, table, position) {
      const context = contexts.get(instrument);
      if (!context) return undefined;
      if (table === null) return append(instrument, kind, { steps: [] });
      cover(table, position);
      return append(instrument, kind, convert(context.instrument, kind, readProgram(byId.get(table), position), `instrument ${instrument}`));
    },
    width(instrument, value) {
      return contexts.has(instrument) ? append(instrument, "pulse", { steps: [setPulse(value & 4095, target)] }) : undefined;
    },
    filter(instrument, step) {
      if (!contexts.has(instrument)) return undefined;
      const { use: at } = contexts.get(instrument)!;
      const route = step.route === "voice" ? at.voices || 1 : step.route;
      const delay = target.sweep.filterDelay ? { delay: 1 } : {};
      return append(instrument, "filter", { steps: [{ kind: "filter", ...step, route, calls: 1, ...(target.sweep.nextInStep ? { add: 0 } : {}), ...delay }] });
    },
    chord(instrument, table, position, attack) {
      const context = contexts.get(instrument);
      const ref = context?.instrument.tables.wave;
      if (!context || !ref) return undefined;
      const wave = readProgram(byId.get(ref.table), ref.position), chord = readProgram(byId.get(table), position);
      const notes = chord.steps.flatMap((s) => (s.kind === "chord" ? [s.semitones] : []));
      if (!notes.length || !wave.steps.length) return undefined;
      cover(table, position);
      // Each step of the wave program takes the next note of the chord, until both stand where they stood before.
      const steps: TypedEntry[] = [], seen = new Map<string, number>();
      let w = attack ? 0 : wave.loop ?? wave.steps.length - 1, c = 0;
      while (!seen.has(`${w},${c}`) && steps.length < 256) {
        seen.set(`${w},${c}`, steps.length);
        const step = wave.steps[w]!;
        steps.push(step.kind === "wave" && typeof step.pitch === "object" && "rel" in step.pitch ? { ...step, pitch: { rel: step.pitch.rel + notes[c]! } } : step);
        w = w + 1 < wave.steps.length ? w + 1 : wave.loop ?? w;
        c = c + 1 < notes.length ? c + 1 : chord.loop ?? c;
      }
      const loop = seen.get(`${w},${c}`);
      const program: Program = { steps, ...(loop === undefined ? {} : { loop }) };
      return append(instrument, "wave", convert(context.instrument, "wave", program, `instrument ${instrument}`));
    },
    shift: (instrument) => shifts.get(instrument) ?? 0,
    vibrato: (instrument) => rowVibrato.get(instrument),
  };
}

const scaled = (calls: number, scale: number): number => Math.round(calls / scale);

/** The nearest vibrato of the target: each way as long as it holds, and the depth that sweeps the same distance. */
export function translateShape(shape: VibratoShape, pitches: readonly number[], source: TargetCapabilities, target: TargetCapabilities,
  clocks: Clocks, element: string, log: TranslationLog, rowCalls = 6): VibratoShape {
  const at = pitches.length ? pitches[pitches.length >> 1]! : 48;
  const scale = clocks.scale.motion;
  // A source that skips the call that reads a row swings more slowly than its values say; a target that does not takes
  // the calls that the swing covers.
  const stretch = source.slide.pausesOnRow && !target.slide.pausesOnRow && rowCalls > 1 ? rowCalls / (rowCalls - 1) : 1;
  const wanted = scaled(shape.callsPerDirection * stretch, scale);
  const [least, most] = target.vibrato.calls;
  const half = wanted === 0 ? 0 : Math.min(most, Math.max(least, wanted));
  const swing = rateUnits(shape.depth, at) * shape.callsPerDirection;
  const units = half ? swing / half : rateUnits(shape.depth, at) * scale;
  const depth = nearestRate(units, at, shape.depth, source, target, true, half <= (target.vibrato.semitoneCalls ?? half));
  if (shape.growth) log.approximate(element, "the depth of the vibrato does not grow", 0, LossCode.BEND_APPROXIMATED);
  if (source.slide.pausesOnRow !== target.slide.pausesOnRow) log.approximate(element, `the vibrato ${target.slide.pausesOnRow ? "stops" : "goes on"} in the call that reads a row, so that its swings fall on other calls`, 0, LossCode.BEND_APPROXIMATED);
  if (units && !rateUnits(depth.rate, at)) log.unsupported(element, "a vibrato shallower than the target has is left out", LossCode.BEND_APPROXIMATED);
  if (depth.error > 0.03 || half * scale !== shape.callsPerDirection * stretch) log.approximate(element, "the depth or the speed of the vibrato differs", depth.error, LossCode.BEND_APPROXIMATED);
  // The first way of each target has the one length that its player derives from the others.
  const first = !target.vibrato.exactFirstWay ? half >> 1 : depth.rate.unit === "register" ? Math.ceil(half / 2) : half / 2;
  if (target.vibrato.exactFirstWay ? Math.abs(first - shape.firstCalls / scale) > 0.5 : first !== scaled(shape.firstCalls, scale)) log.approximate(element, "the vibrato starts at another point of its swing", 0, LossCode.BEND_APPROXIMATED);
  return { depth: depth.rate, callsPerDirection: half, ...(half && first ? { firstCalls: first, firstDirection: "up" as const } : { firstCalls: half, firstDirection: "down" as const }) };
}

/** A program of a table whose steps each name the next one, placed at `base`. */
function linkedEntries(program: Program, base: number): TableEntry[] {
  return program.steps.map((step, i) => {
    if (step.kind !== "pulse" && step.kind !== "filter") return step;
    const { next: _next, ...rest } = step;
    return i + 1 < program.steps.length ? rest : { ...rest, next: program.loop === undefined ? null : base + program.loop };
  });
}

/** A row of a table that holds nothing: the free rows of a player with tables of a fixed size. */
function blank(stored: TableEntry): boolean {
  const e = stored.kind === "raw" ? stored.meaning : stored;
  switch (e.kind) {
    case "wave": return !e.wait && !e.hold && e.control === null && typeof e.pitch === "object" && "rel" in e.pitch && !e.pitch.rel;
    case "pulse": case "filter": return !e.set && !e.add && e.calls <= 1 && !(e as { mode?: number }).mode && !(e as { route?: number }).route;
    case "chord": return !e.semitones;
    default: return false;
  }
}

/** Entries of a table that no program reached, ends, jumps and free rows left out. */
export const unreached = (table: Table, covered: ReadonlySet<number> | undefined): TableEntry[] =>
  table.entries.filter((e, i) => !covered?.has(i) && e.kind !== "end" && e.kind !== "jump" && !blank(e));
