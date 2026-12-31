// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Order lists and patterns: transposition, repeats, loops, how a voice ends, and the rows of the patterns that they play.

import { LossCode } from "../../loss.js";
import type { TargetCapabilities } from "../capabilities.js";
import { isDeepStrictEqual } from "../../deepEqual.js";
import type { Channel, Command, Lasts, Note, OrderEntry, Pattern, Row, TrackerProject } from "../model.js";
import { splitPatterns } from "../patterns.js";
import type { CommandContext, CommandTranslator } from "./commands.js";
import type { TranslatedInstruments, Use } from "./instruments.js";
import type { TranslationLog } from "./log.js";

const FUNK = [9, 6];

/** What is known of a pattern from the first time an order list plays it. */
export interface PatternContext {
  instrument: number;
  transpose: number;
  pitch: number;
  rowCalls: number;
  funk: number[];
  /** The voice of its SID that plays it, from 0. */
  voice: number;
}

/** Follows every voice through its order list: which instrument plays what, and the state each pattern starts with. */
export function surveyPatterns(project: TrackerProject, caps: TargetCapabilities): { patterns: Map<number, PatternContext>; use: Map<number, Use> } {
  const byId = new Map(project.patterns.map((p) => [p.id, p]));
  const patterns = new Map<number, PatternContext>();
  const use = new Map<number, { voices: number; pitches: Set<number>; rowCalls: number }>();
  for (const subtune of project.subtunes) subtune.channels.forEach((channel, v) => {
    let instrument = caps.firstInstrument, transpose = 0, pitch = 48, funk = FUNK, rowCalls = subtune.tempo.cycle[0] ?? 6;
    // Twice, so that what stays over the loop counts as well.
    for (let pass = 0; pass < (channel.loop ? 2 : 1); pass++) for (const entry of channel.order.slice(pass ? channel.loop!.entry : 0)) {
      transpose = entry.transpose ?? transpose;
      if (!patterns.has(entry.pattern)) patterns.set(entry.pattern, { instrument, transpose, pitch, rowCalls, funk, voice: v % 3 });
      for (const row of byId.get(entry.pattern)?.rows ?? []) {
        instrument = row.instrument ?? instrument;
        for (const c of row.commands) {
          if (c.kind !== "tempo" || !c.cycle) continue;
          rowCalls = Math.round(c.cycle.reduce((a, b) => a + b, 0) / c.cycle.length);
          if (c.cycle.length === 2) funk = c.cycle;
        }
        if (row.note.kind !== "on") continue;
        pitch = row.note.pitch + transpose;
        let at = use.get(instrument);
        if (!at) use.set(instrument, (at = { voices: 0, pitches: new Set(), rowCalls }));
        at.voices |= 1 << (v % 3);
        at.pitches.add(pitch);
      }
    }
  });
  return { patterns, use: new Map([...use].map(([id, { voices, pitches, rowCalls }]) => [id, { voices, rowCalls, pitches: [...pitches].sort((a, b) => a - b) }])) };
}

/** Which commands a target row keeps first: those without which the note itself is wrong. */
const PRIORITY: Command["kind"][] = ["portamento", "tempo", "slide", "vibrato", "waveform", "envelope", "table", "filter", "volume"];
const priority = (c: Command): number => { const at = PRIORITY.indexOf(c.kind); return at < 0 ? PRIORITY.length : at; };

export function translateRows(project: TrackerProject, pattern: Pattern, context: PatternContext, source: TargetCapabilities, target: TargetCapabilities,
  commands: CommandTranslator, instruments: TranslatedInstruments, log: TranslationLog): Row[] {
  const element = `pattern ${pattern.id}`;
  let { instrument, pitch, rowCalls, funk } = context;
  let waiting: number | undefined;
  /** The effect that the row before had, while the target would keep it or the source still runs it. */
  let kept: Command | undefined, running: Command | undefined;
  /** The row of the last note that started, while the vibrato of its instrument has not started. */
  let vibratoFrom: number | undefined;
  const lastsIn = (caps: TargetCapabilities, c: Command): Lasts => (c.kind === "portamento" ? caps.portamentoLasts ?? caps.lasts : caps.lasts);
  const rows = pattern.rows.map((row, r): Row => {
    let note: Note = row.note;
    let number = row.instrument;
    if (number !== undefined && number > target.instruments) { log.unsupported(element, `an instrument above ${target.instruments} is not named`); number = undefined; }
    instrument = row.instrument ?? instrument;
    // What a row without a note does with an instrument differs between the players; the note that follows gets it.
    if (number !== undefined && note.kind !== "on" && project.rules.instrumentWithoutNote !== target.clocks.rules.instrumentWithoutNote) {
      log.approximate(element, "an instrument without a note is named at the next note instead");
      waiting = number;
      number = undefined;
    }
    if (note.kind === "on") {
      number ??= waiting;
      waiting = undefined;
      // The voice of a source that starts with an instrument has it without a row naming it.
      if (r === 0 || !pattern.rows.slice(0, r).some((x) => x.note.kind === "on")) {
        if (number === undefined && source.firstInstrument && !target.firstInstrument && instrument === source.firstInstrument) number = instrument;
      }
      pitch = note.pitch + context.transpose;
      const [low, high] = target.pitches;
      const wanted = note.pitch - instruments.shift(instrument);
      const clamped = Math.min(high, Math.max(low, wanted));
      if (clamped !== wanted) log.approximate(element, "a note outside the range of the target is moved into it", 0, LossCode.PITCH_OCTAVE);
      if (clamped !== note.pitch) note = { ...note, pitch: clamped };
      if (note.restart) vibratoFrom = r;
    } else if (note.kind !== "rest" && note.kind !== "raw" && source.releaseAtLead !== target.releaseAtLead) {
      log.approximate(element, `a release of the gate takes effect ${target.releaseAtLead ? "earlier" : "later"}, by the gate lead`);
    } else if (note.kind === "raw") {
      log.unsupported(element, "a note value that the target does not have is left out");
      note = { kind: "rest" };
    }
    const at: CommandContext = { element, pitch, instrument, rowCalls, funk, onNote: row.note.kind === "on" && row.note.restart };
    const translated: Command[] = [];
    let effect: Command | undefined;
    for (const command of row.commands) {
      // A note that keeps the instrument ends these effects of its own row in such a player.
      const ends = note.kind === "on" && !note.restart && (command.kind === "slide" || command.kind === "vibrato");
      if (ends && source.legatoEndsEffects) continue;
      if (ends && target.legatoEndsEffects) log.unsupported(element, `the ${command.kind} on a note that keeps its instrument does not act`);
      let out = commands(command, at);
      if (out?.kind === "portamento" && out.rate === "immediate" && target.legatoNote) {
        if (note.kind === "on") { note = { ...note, restart: false }; out = undefined; }
      }
      if (command.kind === "tempo" && command.cycle) {
        rowCalls = Math.round(command.cycle.reduce((a, b) => a + b, 0) / command.cycle.length);
        if (command.cycle.length === 2) funk = command.cycle;
      }
      // The source ends its effect here; a target with a command for that writes it.
      if (command.kind === "stop") { kept = undefined; running = undefined; }
      if (!out) continue;
      translated.push(out);
      if ((out.kind === "slide" && out.rate) || (out.kind === "vibrato" && out.shape)) effect = out;
      if (out.kind === "portamento" && out.rate !== "immediate") effect = out;
    }
    // A note that does not start the instrument again is a portamento without a rate.
    if (note.kind === "on" && !note.restart && !target.legatoNote && !translated.some((c) => c.kind === "portamento")) translated.unshift({ kind: "portamento", rate: "immediate", lasts: target.lasts });
    if (note.kind === "on") {
      // A new note ends every effect but one that lasts until another command replaces it.
      if (kept && lastsIn(target, kept) !== "changed") kept = undefined;
      if (running && lastsIn(source, running) !== "changed") running = undefined;
    }
    if (!effect) {
      // An effect that lasts longer in the target is ended; one that lasts longer in the source is repeated.
      if (kept && lastsIn(source, kept) === "row" && lastsIn(target, kept) !== "row" && !translated.length) {
        const stop = commands.stop(kept);
        if (stop) translated.push(stop);
        kept = undefined;
      } else if (running && lastsIn(source, running) !== "row" && lastsIn(target, running) === "row" && !translated.length) {
        translated.push(running);
        log.note(element, "EXPANDED", "an effect is repeated on the rows that it lasts");
      }
    } else {
      // A command that would start the swing of a running vibrato again is left out.
      if (target.vibratoRestarts && effect.kind === "vibrato" && note.kind !== "on" && kept && isDeepStrictEqual(kept, effect)) translated.splice(translated.indexOf(effect), 1);
      kept = effect;
      if (lastsIn(source, effect) !== "row") running = effect;
    }
    const vibrato = instruments.vibrato(instrument);
    if (vibrato && vibratoFrom !== undefined && !translated.length && (r - vibratoFrom + 1) * rowCalls > vibrato.delay) {
      translated.push({ kind: "vibrato", shape: vibrato.shape, lasts: target.lasts });
      vibratoFrom = undefined;
    }
    if (translated.length > target.commandsPerRow) {
      translated.sort((a, b) => priority(a) - priority(b));
      for (const c of translated.splice(target.commandsPerRow)) log.unsupported(element, `a row holds ${target.commandsPerRow} command${target.commandsPerRow > 1 ? "s" : ""}; the ${c.kind} command is left out`);
    }
    const columns = target.commandsPerRow > 1 ? row.columns : undefined;
    return { note, ...(number === undefined ? {} : { instrument: number }), commands: translated, ...(columns && translated.length === row.commands.length ? { columns } : {}) };
  });
  if (kept && lastsIn(source, kept) === "row" && lastsIn(target, kept) !== "row") log.approximate(element, "an effect of the last row can continue into the next pattern");
  return rows;
}

export interface Lists {
  channels: Channel[][];
  patterns: Pattern[];
}

/**
 * The order lists of every subtune in the terms of the target. `starts` are commands that the first row of a subtune must
 * hold: its start tempo, when the target does not store one.
 */
export function translateOrders(project: TrackerProject, patterns: readonly Pattern[], target: TargetCapabilities, starts: ReadonlyArray<Command | undefined>,
  translateCommand: (command: Command, element: string) => Command | undefined, log: TranslationLog): Lists {
  const all = [...patterns];
  const byId = new Map(all.map((p) => [p.id, p]));
  let next = all.reduce((n, p) => Math.max(n, p.id), 0) + 1;
  const added = (rows: Row[]): number => {
    const pattern = { id: next++, rows };
    all.push(pattern);
    byId.set(pattern.id, pattern);
    return pattern.id;
  };
  let silent: number | undefined;
  const silence = (): number => (silent ??= added(Array.from({ length: 16 }, (): Row => ({ note: { kind: "rest" }, commands: [] }))));
  /** The pattern with a command on its first row: a copy, so that other places that play it do not change. */
  const withCommand = (id: number, command: Command): number | undefined => {
    const pattern = byId.get(id);
    const first = pattern?.rows[0];
    if (!pattern || !first || first.commands.length >= target.commandsPerRow) return undefined;
    return added([{ ...first, commands: [...first.commands, command] }, ...pattern.rows.slice(1)]);
  };

  const channels = project.subtunes.slice(0, target.subtunes).map((subtune, s) => {
    let start = starts[s];
    return subtune.channels.map((channel, v): Channel => {
      const element = `order list ${s + 1}.${v + 1}`;
      const order: OrderEntry[] = [], begins: number[] = [];
      for (const entry of channel.order) {
        begins.push(order.length);
        let { pattern } = entry;
        let transpose = entry.transpose;
        if (transpose !== undefined) {
          const [low, high] = target.orderList.transpose;
          if (transpose < low || transpose > high) log.approximate(element, "a transposition outside the range of the target is cut", 0, LossCode.PITCH_OCTAVE);
          transpose = Math.min(high, Math.max(low, transpose));
        }
        const held: Command[] = [];
        for (const command of entry.commands ?? []) {
          const out = translateCommand(command, element);
          if (!out) continue;
          if (target.orderCommands.includes(out.kind)) { held.push(out); continue; }
          const copy = withCommand(pattern, out);
          if (copy === undefined) log.unsupported(element, `the ${out.kind} command of the order list is left out`);
          else { pattern = copy; log.note(element, "EXPANDED", "a command of the order list moves into a copy of its pattern"); }
        }
        const times = entry.repeat > target.orderList.repeat ? entry.repeat : 1;
        if (times > 1) log.note(element, "EXPANDED", "a repeated pattern is listed once for each time it plays");
        for (let i = 0; i < times; i++) {
          order.push({ pattern, repeat: times > 1 ? 1 : entry.repeat, ...(i === 0 && transpose !== undefined ? { transpose } : {}), ...(i === 0 && held.length ? { commands: held } : {}) });
        }
      }
      let loop = channel.loop ? { ...channel.loop, entry: channel.loop.entry >= channel.order.length ? order.length : begins[channel.loop.entry]! } : null;
      if (loop && loop.from !== "entry" && target.orderList.repeat === 1 && loop.from === "repeat") loop.from = "pattern";
      let end = channel.end;
      if (!order.length) {
        order.push({ pattern: silence(), repeat: 1 });
        loop = { entry: 0, from: "entry" };
        end = undefined;
      } else if (!loop && end === "voice" && !target.voiceEnd) {
        loop = { entry: order.length, from: "entry" };
        order.push({ pattern: silence(), repeat: 1 });
        end = undefined;
        log.note(element, "EXPANDED", "the voice stops in a pattern without notes that repeats");
      } else if (!loop && end === "song" && !target.voiceEnd && !target.songEnd) {
        loop = { entry: order.length, from: "entry" };
        order.push({ pattern: silence(), repeat: 1 });
        end = undefined;
        log.approximate(element, "the song does not stop: the voice goes on in a pattern without notes");
      } else if (!loop && end === "song" && target.voiceEnd) {
        end = "voice";
        if (subtune.channels.some((c) => c.loop)) log.approximate(element, "the other voices play on when this list ends");
      }
      if (start && order.length) {
        const copy = withCommand(order[0]!.pattern, start);
        if (copy !== undefined) {
          order[0] = { ...order[0]!, pattern: copy };
          start = undefined;
          log.note(element, "EXPANDED", "the start tempo is set by the first row");
        }
      }
      const { origin: _origin, tail, ...rest } = channel;
      const kept = tail?.transpose === undefined ? undefined : { transpose: tail.transpose };
      if (tail?.commands?.length) log.unsupported(element, "a command after the last entry is left out");
      const { end: _end, ...base } = rest;
      return { ...base, order, loop, ...(loop === null ? { end: end ?? (target.voiceEnd ? "voice" as const : "song" as const) } : {}), ...(kept ? { tail: kept } : {}) };
    });
  });
  return { channels, patterns: all };
}

/** Bytes of a row in a packed pattern, at most. */
const rowBytes = (row: Row): number => 1 + (row.commands.length ? 3 : row.instrument === undefined && row.note.kind !== "on" ? 0 : 1);

/** Splits the patterns that are longer than the target holds, in rows or in bytes. */
export function fitPatterns(project: TrackerProject, target: TargetCapabilities, log: TranslationLog): TrackerProject {
  let rows = target.patterns.rows;
  const bytes = target.patternBytes;
  const tooLong = (p: Pattern): boolean => {
    for (let at = 0; bytes !== undefined && at < p.rows.length; at += rows) if (p.rows.slice(at, at + rows).reduce((n, r) => n + rowBytes(r), 0) > bytes) return true;
    return false;
  };
  while (rows > 1 && project.patterns.some(tooLong)) rows = Math.floor(rows / 2);
  const { project: split, parts } = splitPatterns(project, rows);
  for (const id of parts.keys()) log.note(`pattern ${id}`, "EXPANDED", `the pattern is split into parts of at most ${rows} rows`);
  return split;
}
