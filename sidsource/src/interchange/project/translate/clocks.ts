// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Clocks: the call rate, and the unit of every time when a part of the target player runs at another rate than the same
// part of the source player. Also the start tempo, the gate lead and the hard restart of an instrument.

import { InterchangeLimitError } from "../../errors.js";
import { LossCode } from "../../loss.js";
import type { TargetCapabilities } from "../capabilities.js";
import type { Advance, Instrument, TrackerProject } from "../model.js";
import type { TranslationLog } from "./log.js";

export interface Clocks {
  callsPerFrame: number;
  /** For each part: how many runs of the source part one run of the target part stands for. 1: the same unit. */
  scale: Record<keyof Advance, number>;
}

export function translateClocks(source: TrackerProject, caps: TargetCapabilities, log: TranslationLog): Clocks {
  const callsPerFrame = Math.min(caps.clocks.callsPerFrame[1], Math.max(caps.clocks.callsPerFrame[0], source.callsPerFrame));
  if (callsPerFrame !== source.callsPerFrame) log.approximate("player timing", `the player is called ${callsPerFrame} times a frame instead of ${source.callsPerFrame}`, 0, LossCode.TEMPO_SIMPLIFIED);
  if (callsPerFrame > 1 && !caps.storesCallRate) log.approximate("player timing", `the file does not store that the song is played ${callsPerFrame} times a frame`, 0, LossCode.TEMPO_SIMPLIFIED);
  const runs = (advance: Advance, part: keyof Advance, calls: number): number => (advance[part] === "call" ? calls : 1);
  const scale = Object.fromEntries((Object.keys(source.advance) as Array<keyof Advance>)
    .map((part) => [part, runs(source.advance, part, source.callsPerFrame) / runs(caps.clocks.advance, part, callsPerFrame)])) as Clocks["scale"];
  return { callsPerFrame, scale };
}

/** A number of calls of the source in runs of the target part; `what` names it when it does not divide. */
export function scaledCalls(calls: number, scale: number, element: string, what: string, log: TranslationLog): number {
  const value = Math.max(calls ? 1 : 0, Math.round(calls / scale));
  if (value * scale !== calls) log.approximate(element, `${what} takes ${value * scale} calls instead of ${calls}`, calls ? Math.abs(value * scale - calls) / calls : 0, LossCode.TEMPO_SIMPLIFIED);
  return value;
}

/** A cycle of row lengths as the target holds it: each value in range, and not longer than the target's commands hold. */
export function translateCycle(cycle: readonly number[], clocks: Clocks, caps: TargetCapabilities, element: string, log: TranslationLog,
  [low, high]: readonly [number, number] = caps.clocks.tempo): number[] {
  let out = cycle.map((v) => scaledCalls(v, clocks.scale.row, element, "a row", log));
  // A table of the song can hold one longer cycle.
  if (out.length > (caps.tempoTable ? 32 : caps.clocks.cycle)) {
    const mean = out.reduce((a, b) => a + b, 0) / out.length;
    if (out.some((v) => v !== out[0])) log.approximate(element, `a tempo program of ${out.length} row lengths becomes rows of ${Math.round(mean)} calls`, 0, LossCode.TEMPO_SIMPLIFIED);
    out = [Math.round(mean)];
  }
  return out.map((v) => {
    // Rows the target cannot play would slow the song down. The score path merges them instead.
    if (v < low) throw new InterchangeLimitError(`rows of ${v} calls are shorter than the target plays`);
    const clamped = Math.min(high, Math.max(low, v));
    if (clamped !== v) log.approximate(element, `rows of ${v} calls become rows of ${clamped} calls`, Math.abs(clamped - v) / v, LossCode.TEMPO_SIMPLIFIED);
    return clamped;
  });
}

/** The gate lead and the hard restart of an instrument, in the terms of the target. */
export function translateRestart(instrument: Instrument, clocks: Clocks, caps: TargetCapabilities, log: TranslationLog,
  player: readonly [number, number, number, number]): Pick<Instrument, "gateLead" | "restart"> {
  const element = `instrument ${instrument.id}`;
  const [low, high] = caps.restart.lead;
  const sourceRestart = instrument.restart;
  const prepares = instrument.gateLead > 0 && sourceRestart !== null && (sourceRestart.gateOff || sourceRestart.envelope !== null || sourceRestart.control !== null);
  if (!prepares) {
    // A target that needs a lead for every instrument gets the shortest one, without any write in it, unless its player
    // always switches the gate off there.
    return { gateLead: low, restart: caps.restart.alwaysGateOff && caps.restart.optionalEnvelope && low ? { gateOff: true, envelope: null, control: null } : null };
  }
  const lead = scaledCalls(instrument.gateLead, clocks.scale.row, element, "the gate lead", log);
  const gateLead = Math.min(high, Math.max(Math.max(low, 1), lead));
  if (gateLead !== lead) log.approximate(element, `the note is prepared ${gateLead} calls before the next one instead of ${lead}`, Math.abs(gateLead - lead) / lead);
  let { gateOff, envelope, control } = sourceRestart;
  if (!gateOff && caps.restart.alwaysGateOff) { gateOff = true; log.approximate(element, "the gate goes off before the next note"); }
  if (envelope === "player" && caps.restart.envelope === "instrument") envelope = [...player] as [number, number, number, number];
  if (caps.restart.envelope === "player" && envelope !== null && envelope !== "player") {
    const equal = (a: readonly number[], b: readonly number[]): boolean => a.every((v, i) => v === b[i]);
    if (equal(envelope, instrument.envelope)) envelope = null;
    else {
      if (!equal(envelope, caps.restart.playerEnvelope)) log.approximate(element, "the hard restart writes the envelope of the player, not that of the instrument");
      envelope = "player";
    }
  }
  // A target that writes an envelope in every restart is given the own envelope of the instrument when there is none.
  if (envelope === null && caps.restart.envelope === "instrument" && !caps.restart.optionalEnvelope) envelope = instrument.envelope;
  if (control !== null && !caps.restart.control) { control = null; log.approximate(element, "the hard restart does not write its waveform"); }
  return { gateLead, restart: { gateOff, envelope, control } };
}
