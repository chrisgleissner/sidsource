// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// A tracker project in the terms of another target (doc/design/tracker-project.md): the writer of the target can hold the
// result exactly, and each source element has one classification. It knows the project and the capabilities, no pair.

import { InterchangeLimitError } from "../../errors.js";
import { LossCode } from "../../loss.js";
import { TARGET_CAPABILITIES, type TargetCapabilities } from "../capabilities.js";
import type { Classified } from "../classification.js";
import type { Command, Instrument, Pattern, Table, TrackerProject } from "../model.js";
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
  if (project.instruments.every((i) => i.id <= target.instruments)) return project;
  const first = new Map<string, number>();
  const numbers = new Map<number, number>();
  const instruments: Instrument[] = [];
  for (const instrument of project.instruments) {
    const { id, name: _name, origin: _origin, implicit: _implicit, ...sound } = instrument;
    const key = JSON.stringify(sound);
    let number = first.get(key);
    if (number === undefined) {
      first.set(key, (number = instruments.length + 1));
      instruments.push({ ...instrument, id: number });
    } else log.note(`instrument ${id}`, "EXPANDED", `it plays as instrument ${number}, which is equal`, LossCode.INSTRUMENT_SIMPLIFIED);
    numbers.set(id, number);
  }
  if (instruments.length > target.instruments) throw new InterchangeLimitError(`the song has ${instruments.length} different instruments; the target holds ${target.instruments}`);
  return {
    ...project, instruments,
    patterns: project.patterns.map((p) => ({ ...p, rows: p.rows.map((r) => (r.instrument === undefined ? r : { ...r, instrument: numbers.get(r.instrument) ?? r.instrument })) })),
  };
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
    const rows = translateRows(source, pattern, context, sourceCaps, target, commands, log);
    log.settle(`pattern ${pattern.id}`, pattern.rows, rows);
    return { id: pattern.id, rows, ...(pattern.implicit ? { implicit: true as const } : {}) };
  });

  if (source.subtunes.length > target.subtunes) log.unsupported("subtunes", `the target holds ${target.subtunes} subtunes; the others are left out`, LossCode.SONGS_DROPPED);
  const callsPerFrame = clocks.callsPerFrame;
  const tempos = source.subtunes.slice(0, target.subtunes).map((s, i) => translateCycle(s.tempo.cycle, clocks, target, `subtune ${i + 1} start tempo`, log));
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

  if (source.clock !== undefined) log.unsupported("clock", "the target does not store the clock", LossCode.METADATA_DROPPED);
  if (source.sidModels !== undefined) log.unsupported("SID models", "the target does not store the SID models", LossCode.METADATA_DROPPED);
  for (const extra of source.extras) {
    // Spellings only say how the source file writes what the model holds.
    if (extra.kind.endsWith("-spelling") || extra.kind.endsWith("-header") || extra.kind.endsWith("-sequence-count")) continue;
    log.unsupported(`${extra.kind} of ${extra.element}`, `the ${extra.kind} is left out`, LossCode.METADATA_DROPPED);
  }
  log.settle("player timing", { callsPerFrame: source.callsPerFrame }, { callsPerFrame });

  const project: TrackerProject = {
    source: { format: target.format, version: target.version, translatedFrom: source.source.format },
    texts, sids: source.sids, callsPerFrame,
    advance: { ...target.clocks.advance }, rules: { ...target.clocks.rules },
    subtunes, patterns: lists.patterns, instruments: instruments.instruments, tables, extras: [],
  };
  return { project: numberPatterns(fitPatterns(project, target, log), target.firstPattern), classifications: log.classified() };
}
