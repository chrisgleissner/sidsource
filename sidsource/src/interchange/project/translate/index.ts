// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// A tracker project in the terms of another target (doc/design/tracker-project.md): the writer of the target can hold the
// result exactly, and each source element has one classification. It knows the project and the capabilities, no pair.

import { InterchangeLimitError } from "../../errors.js";
import { LossCode } from "../../loss.js";
import { TARGET_CAPABILITIES, type TargetCapabilities } from "../capabilities.js";
import type { Classified } from "../classification.js";
import type { Channel, Command, Instrument, Pattern, Table, TrackerProject } from "../model.js";
import { translateClocks, translateCycle } from "./clocks.js";
import { commandTranslator, type CommandContext } from "./commands.js";
import { translateInstruments } from "./instruments.js";
import { TranslationLog } from "./log.js";
import { fitPatterns, surveyPatterns, translateOrders, translateRows } from "./order.js";
import { translateTexts } from "./texts.js";

export interface Translation { project: TrackerProject; classifications: Classified[] }

/** The calls for each row with which the player of a target without a stored start tempo begins. */
const defaultTempo = (callsPerFrame: number): number => 6 * callsPerFrame;

/** Patterns numbered from the first number of the target; the classifications keep the numbers of the source. */
function numberPatterns(project: TrackerProject, first: number): TrackerProject {
  const numbers = new Map([...project.patterns].sort((a, b) => a.id - b.id).map((p, i) => [p.id, first + i]));
  return {
    ...project,
    patterns: project.patterns.map((p) => ({ ...p, id: numbers.get(p.id)! })),
    subtunes: project.subtunes.map((s) => ({ ...s, channels: s.channels.map((c) => ({ ...c, order: c.order.map((e) => ({ ...e, pattern: numbers.get(e.pattern)! })) })) })),
  };
}

/**
 * A target with fewer instruments than the song holds plays equal ones as one. What still does not fit is an error, which
 * leaves the conversion to the score.
 */
function fitInstruments(project: TrackerProject, target: TargetCapabilities, log: TranslationLog): TrackerProject {
  if (project.instruments.every((i) => i.id >= 1 && i.id <= target.instruments)) return project;
  const named = new Set(project.patterns.flatMap((p) => p.rows.flatMap((r) => (r.instrument === undefined ? [] : [r.instrument]))));
  const first = new Map<string, number>();
  let base = 1;
  const numbers = new Map<number, number>();
  const instruments: Instrument[] = [];
  if (target.instrumentZero && project.instruments.length === target.instruments + 1) base = 0;
  // When not all of them fit, those that no row names are left out.
  const all = project.instruments.length > target.instruments + (target.instrumentZero ? 1 : 0);
  for (const instrument of project.instruments) {
    if (all && !named.has(instrument.id)) { log.unsupported(`instrument ${instrument.id}`, "no row names it, and the target holds fewer instruments", LossCode.INSTRUMENT_SIMPLIFIED); continue; }
    const { id, name: _name, origin: _origin, implicit: _implicit, ...sound } = instrument;
    const key = JSON.stringify(sound);
    let number = first.get(key);
    if (number === undefined) {
      first.set(key, (number = instruments.length + base));
      instruments.push({ ...instrument, id: number });
    } else log.note(`instrument ${id}`, "EXPANDED", `it plays as instrument ${number}, which is equal`, LossCode.INSTRUMENT_SIMPLIFIED);
    numbers.set(id, number);
  }
  if (instruments.length + base > target.instruments + 1) throw new InterchangeLimitError(`the song has ${instruments.length} different instruments; the target holds ${target.instruments}`);
  return {
    ...project, instruments,
    patterns: project.patterns.map((p) => ({ ...p, rows: p.rows.map((r) => (r.instrument === undefined ? r : { ...r, instrument: numbers.get(r.instrument) ?? r.instrument })) })),
  };
}

/**
 * A player with one attack and decay value for all hard restarts takes the one that most instruments have. The value is row
 * 0 of the command table, which no row can name.
 */
function sharedRestart(instruments: Instrument[], tables: Table[], target: TargetCapabilities, log: TranslationLog): void {
  if (!target.restart.sharedAttackDecay) return;
  const full = instruments.flatMap((i) => (i.restart && Array.isArray(i.restart.envelope) && !i.restart.releaseOnly ? [i.restart.envelope] : []));
  const counts = new Map<number, number>();
  for (const [attack, decay] of full) counts.set(attack * 16 + decay, (counts.get(attack * 16 + decay) ?? 0) + 1);
  const [value = 0] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
  instruments.forEach((instrument, i) => {
    const restart = instrument.restart;
    if (!restart || !Array.isArray(restart.envelope) || restart.releaseOnly) return;
    const [attack, decay, sustain, release] = restart.envelope;
    if (attack * 16 + decay === value) return;
    log.approximate(`instrument ${instrument.id}`, "the hard restart writes the attack and decay of other instruments");
    instruments[i] = { ...instrument, restart: { ...restart, envelope: [value >> 4, value & 15, sustain, release] } };
  });
  if (value) tables.push({
    id: tables.reduce((n, t) => Math.max(n, t.id), 0) + 1, kind: "command",
    entries: [{ kind: "command", command: { kind: "slide", direction: "up", rate: { unit: "register", value: value << 8 }, lasts: "note" } }],
  });
}

/**
 * A row command reaches only the first rows of a table: the programs that commands start are moved there. A program ends
 * with the step that names the one after it.
 */
function reachable(tables: Table[], instruments: Instrument[], patterns: Pattern[], target: TargetCapabilities): void {
  const limit = target.commandPositions;
  if (limit === undefined) return;
  for (const table of tables) {
    if (table.kind !== "pulse" && table.kind !== "filter") continue;
    const commands = patterns.flatMap((p) => p.rows.flatMap((r) => r.commands.flatMap((c) => (c.kind === "table" && c.table === table.kind && c.ref && !c.relative ? [c] : []))));
    if (commands.every((c) => c.ref!.table !== table.id || c.ref!.position < limit)) continue;
    const blocks: Array<{ start: number; length: number }> = [];
    let start = 0;
    table.entries.forEach((e, i) => {
      if ((e.kind === "pulse" || e.kind === "filter") && e.next === undefined) return;
      blocks.push({ start, length: i + 1 - start });
      start = i + 1;
    });
    const wanted = new Set(commands.map((c) => c.ref!.position));
    const named = (b: { start: number; length: number }): number => Number([...wanted].some((at) => at >= b.start && at < b.start + b.length));
    const order = [blocks[0]!, ...blocks.slice(1).sort((a, b) => named(b) - named(a))];
    const moved: number[] = [];
    const entries: Table["entries"] = [];
    for (const block of order) for (let i = 0; i < block.length; i++) { moved[block.start + i] = entries.length; entries.push(table.entries[block.start + i]!); }
    table.entries = entries.map((e) => ((e.kind === "pulse" || e.kind === "filter") && typeof e.next === "number" ? { ...e, next: moved[e.next]! } : e));
    const move = <T extends { table: number; position: number }>(ref: T): T => (ref.table === table.id ? { ...ref, position: moved[ref.position]! } : ref);
    for (const pattern of patterns) pattern.rows = pattern.rows.map((r) => ({ ...r, commands: r.commands.map((c) => (c.kind === "table" && c.table === table.kind && c.ref && !c.relative ? { ...c, ref: move(c.ref) } : c)) }));
    instruments.forEach((instrument, i) => {
      const ref = instrument.tables[table.kind as "pulse" | "filter"];
      if (ref) instruments[i] = { ...instrument, tables: { ...instrument.tables, [table.kind]: move(ref) } };
    });
  }
}

/**
 * A target that holds one longer tempo cycle keeps the first one that the song uses in its table; rows of every other one
 * take their mean.
 */
function tempoTable(lists: Array<{ cycle: number[] }>, patterns: Pattern[], tables: Table[], target: TargetCapabilities, log: TranslationLog): void {
  if (!target.tempoTable) return;
  let held: string | undefined;
  const fit = (cycle: number[], element: string): number[] => {
    if (cycle.length < 2) return cycle;
    held ??= String(cycle);
    if (held === String(cycle)) return cycle;
    log.approximate(element, "a second alternating tempo does not alternate", 0, LossCode.TEMPO_SIMPLIFIED);
    return [Math.round(cycle.reduce((a, b) => a + b, 0) / cycle.length)];
  };
  lists.forEach((tempo, s) => { tempo.cycle = fit(tempo.cycle, `subtune ${s + 1} start tempo`); });
  for (const pattern of patterns) pattern.rows = pattern.rows.map((r) => ({ ...r, commands: r.commands.map((c) => (c.kind === "tempo" && c.cycle ? { ...c, cycle: fit(c.cycle, `pattern ${pattern.id}`) } : c)) }));
  if (held === undefined) return;
  // A row of the table holds the calls of a row less one.
  const values = held.split(",").map((v) => ({ kind: "chord" as const, semitones: Number(v) - 1 }));
  tables.push({ id: tables.reduce((n, t) => Math.max(n, t.id), 0) + 1, kind: target.tempoTable, entries: [...values, { kind: "jump", jump: 0 }] });
}

/**
 * A song whose speed commands all set one speed, which it has from its first row on, starts at that speed without them. A
 * CheeseCutter command for rows of 3 calls skips the call that moves to the next pattern.
 */
function startingTempo(subtunes: Array<{ tempo: { cycle: number[] }; channels: Channel[] }>, patterns: Pattern[], target: TargetCapabilities, log: TranslationLog): void {
  if (!target.fragileTempoCommand) return;
  const commands = patterns.flatMap((p) => p.rows.flatMap((r) => r.commands.flatMap((c) => (c.kind === "tempo" ? [c] : []))));
  const [first] = commands;
  if (!first?.cycle || first.cycle.length !== 1 || !commands.every((c) => c.scope === "all" && String(c.cycle) === String(first.cycle))) return;
  const byId = new Map(patterns.map((p) => [p.id, p]));
  const starts = (channel: Channel): boolean => !!channel.order[0] && !!byId.get(channel.order[0].pattern)?.rows[0]?.commands.some((c) => c.kind === "tempo");
  if (!subtunes.every((s) => String(s.tempo.cycle) === String(first.cycle) || s.channels.some(starts))) return;
  for (const subtune of subtunes) subtune.tempo.cycle = [...first.cycle];
  for (const pattern of patterns) {
    if (!pattern.rows.some((r) => r.commands.some((c) => c.kind === "tempo"))) continue;
    pattern.rows = pattern.rows.map((r) => ({ ...r, commands: r.commands.filter((c) => c.kind !== "tempo") }));
    log.note(`pattern ${pattern.id}`, "EQUIVALENT");
  }
}

/** A player with coarse pulse writes every width exactly once one value of its table does not end in four zero bits. */
function exactWidths(tables: Table[], target: TargetCapabilities, log: TranslationLog): void {
  if (!target.sweep.coarsePulse) return;
  const entries = tables.filter((t) => t.kind === "pulse").flatMap((t) => t.entries.map((entry, i) => ({ t, i, entry })));
  if (entries.some(({ entry }) => entry.kind === "pulse" && ((entry.set ?? 0) & 15 || (entry.add ?? 0) & 15))) return;
  const found = entries.find(({ entry }) => entry.kind === "pulse" && (entry.set ?? 0) >> 8);
  if (!found || found.entry.kind !== "pulse") return;
  found.t.entries[found.i] = { ...found.entry, set: found.entry.set! + 1 };
  log.approximate("player timing", "one pulse width is one step higher, so that the player writes the other widths exactly", 0, LossCode.PULSE_MODULATION);
}

export function translateProject(original: TrackerProject, target: TargetCapabilities): Translation {
  const sourceCaps = TARGET_CAPABILITIES[original.source.format]!;
  const log = new TranslationLog();
  const source = fitInstruments(original, target, log);
  const clocks = translateClocks(source, target, log);
  const texts = translateTexts(source.texts, target, log);
  const { patterns: contexts, use } = surveyPatterns(source, sourceCaps);

  // Every instrument that the source stores, and every one that a note plays.
  const stored = source.instruments.filter((i) => !i.implicit || use.has(i.id));
  const instruments = translateInstruments(source, stored, sourceCaps, target, clocks, use, log);
  const commands = commandTranslator(source, sourceCaps, target, clocks, instruments, use, log);

  const patterns: Pattern[] = source.patterns.map((pattern) => {
    const context = contexts.get(pattern.id) ?? { instrument: sourceCaps.firstInstrument, transpose: 0, pitch: 48, rowCalls: 6, funk: [9, 6], voice: 0 };
    const rows = translateRows(source, pattern, context, sourceCaps, target, commands, instruments, log);
    log.settle(`pattern ${pattern.id}`, pattern.rows, rows);
    return { id: pattern.id, rows, ...(pattern.implicit ? { implicit: true as const } : {}) };
  });

  if (source.subtunes.length > target.subtunes) log.unsupported("subtunes", `the target holds ${target.subtunes} subtunes; the others are left out`, LossCode.SONGS_DROPPED);
  const callsPerFrame = clocks.callsPerFrame;
  const tempos = source.subtunes.slice(0, target.subtunes).map((s, i) => translateCycle(s.tempo.cycle, clocks, target, `subtune ${i + 1} start tempo`, log, target.startTempoRange));
  const starts = tempos.map((cycle): Command | undefined => {
    if (target.startTempo || (cycle.length === 1 && cycle[0] === defaultTempo(callsPerFrame))) return undefined;
    return { kind: "tempo", scope: "all", cycle };
  });
  const orderContext: CommandContext = { element: "", pitch: 48, instrument: sourceCaps.firstInstrument, rowCalls: 6, funk: [9, 6] };
  const lists = translateOrders(source, patterns, target, starts, (command, element) => commands(command, { ...orderContext, element }), log);
  const subtunes = lists.channels.map((channels, s) => ({
    tempo: { cycle: target.startTempo ? tempos[s]! : [defaultTempo(callsPerFrame)] },
    channels,
  }));
  lists.channels.forEach((channels, s) => {
    log.settle(`subtune ${s + 1} start tempo`, source.subtunes[s]!.tempo.cycle, tempos[s]);
    channels.forEach((channel, v) => {
      const { origin: _origin, ...before } = source.subtunes[s]!.channels[v]!;
      log.settle(`order list ${s + 1}.${v + 1}`, before, channel);
    });
  });

  instruments.instruments.forEach((instrument) => log.settle(`instrument ${instrument.id}`, source.instruments.find((i) => i.id === instrument.id), instrument));
  instruments.finish();

  // Tempo programs that a command of a voice plays need a place in the tempo table of a target that has one.
  const tables: Table[] = [...instruments.tables];
  exactWidths(tables, target, log);
  startingTempo(subtunes, lists.patterns, target, log);
  sharedRestart(instruments.instruments, tables, target, log);
  reachable(tables, instruments.instruments, lists.patterns, target);
  tempoTable(subtunes.map((s) => s.tempo), lists.patterns, tables, target, log);
  if (target.tables.tempo) {
    const entries: Table["entries"] = [];
    const seen = new Set<string>();
    for (const pattern of lists.patterns) for (const row of pattern.rows) for (const c of row.commands) {
      if (c.kind !== "tempo" || !c.cycle || c.cycle.length < 2 || (c.cycle.length === 2 && c.cycle.every((v) => v < 16)) || seen.has(String(c.cycle))) continue;
      seen.add(String(c.cycle));
      const at = entries.length;
      entries.push(...c.cycle.map((calls) => ({ kind: "tempo" as const, calls })), { kind: "jump", jump: at });
    }
    if (entries.length) tables.push({ id: tables.reduce((n, t) => Math.max(n, t.id), 0) + 1, kind: "tempo", entries });
  }

  if (source.clock !== undefined && !target.storesMachine) log.unsupported("clock", "the target does not store the clock", LossCode.METADATA_DROPPED);
  if (source.sidModels !== undefined && !target.storesMachine) log.unsupported("SID models", "the target does not store the SID models", LossCode.METADATA_DROPPED);
  for (const extra of source.extras) {
    // Spellings only say how the source file writes what the model holds.
    if (extra.kind.endsWith("-spelling") || extra.kind.endsWith("-header") || extra.kind.endsWith("-sequence-count")) continue;
    // What the editor keeps for itself, and fields that hold nothing.
    if (extra.kind === "row-highlight" || extra.kind === "unused-speeds" || extra.kind === "chord-index" || extra.bytes.every((b) => !b)) continue;
    log.unsupported(`${extra.kind} of ${extra.element}`, `the ${extra.kind} is left out`, LossCode.METADATA_DROPPED);
  }
  log.settle("player timing", { callsPerFrame: source.callsPerFrame }, { callsPerFrame });

  const project: TrackerProject = {
    source: { format: target.format, version: target.version, translatedFrom: source.source.format },
    texts, sids: source.sids, callsPerFrame,
    ...(target.storesMachine && source.clock !== undefined ? { clock: source.clock } : {}),
    ...(target.storesMachine && source.sidModels !== undefined ? { sidModels: source.sidModels } : {}),
    advance: { ...target.clocks.advance }, rules: { ...target.clocks.rules },
    subtunes, patterns: lists.patterns, instruments: instruments.instruments, tables, extras: [],
  };
  return { project: numberPatterns(fitPatterns(project, target, log), target.firstPattern), classifications: log.classified() };
}
