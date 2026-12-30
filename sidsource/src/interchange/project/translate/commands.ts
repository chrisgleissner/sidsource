// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The commands of a row in the terms of the target: rates, how long an effect lasts, and the table positions that a command
// names. Commands that a target lacks are left out.

import { LossCode } from "../../loss.js";
import type { TargetCapabilities } from "../capabilities.js";
import type { Command, Instrument, Rate, StartedTable, TrackerProject } from "../model.js";
import { rateUnits } from "../rates.js";
import { translateCycle, type Clocks } from "./clocks.js";
import { translateShape, type TranslatedInstruments, type Use } from "./instruments.js";
import type { TranslationLog } from "./log.js";
import { nearestRate } from "./motion.js";

export interface CommandContext {
  element: string;
  /** The note that sounds, the instrument that plays it, and the calls of a row in the source. */
  pitch: number;
  instrument: number;
  rowCalls: number;
  /** The row lengths that the funk tempo command without a value goes back to. */
  funk: number[];
}

export interface CommandTranslator {
  (command: Command, context: CommandContext): Command | undefined;
  /** The command that ends an effect which the target would else keep. */
  stop(command: Command): Command | undefined;
}

export function commandTranslator(source: TrackerProject, sourceCaps: TargetCapabilities, target: TargetCapabilities, clocks: Clocks,
  instruments: TranslatedInstruments, use: ReadonlyMap<number, Use>, log: TranslationLog): CommandTranslator {
  const byId = new Map<number, Instrument>(source.instruments.map((i) => [i.id, i]));
  /**
   * The rate that moves as far over a row: the units of one call, for as many calls of the row as each player runs.
   */
  const rate = (value: Rate, context: CommandContext, element: string): Rate => {
    const calls = Math.max(2, context.rowCalls);
    const sourceRuns = calls - (sourceCaps.slide.pausesOnRow ? 1 : 0);
    const rows = Math.max(2, Math.round(calls / clocks.scale.row));
    const targetRuns = (clocks.scale.motion === 1 ? rows : Math.round(calls / clocks.scale.motion)) - (target.slide.pausesOnRow ? 1 : 0);
    const units = (rateUnits(value, context.pitch) * sourceRuns) / Math.max(1, targetRuns);
    const near = nearestRate(units, context.pitch, value, sourceCaps, target);
    if (near.error > 0.005 || targetRuns !== sourceRuns) log.approximate(element, "a slide moves in other steps", near.error, LossCode.BEND_APPROXIMATED);
    return near.rate;
  };
  const table = (kind: StartedTable, context: CommandContext, id: number | null, position: number): Command | undefined => {
    if (!target.commandTables.includes(kind) || (kind !== "wave" && kind !== "pulse" && kind !== "filter")) return undefined;
    const ref = instruments.program(context.instrument, kind, id, position);
    return ref ? { kind: "table", table: kind, ref } : undefined;
  };

  const translate = (c: Command, context: CommandContext): Command | undefined => {
    const element = context.element;
    const drop = (what: string): undefined => { log.unsupported(element, what); return undefined; };
    if (c.kind !== "raw" && c.kind !== "table" && !target.commands.includes(c.kind) && !(c.kind === "pulse" && target.commandTables.includes("pulse"))) {
      return drop(`the ${c.kind} command is left out`);
    }
    const lasts = target.lasts;
    switch (c.kind) {
      case "slide": return { kind: "slide", direction: c.direction, rate: c.rate ? rate(c.rate, context, element) : null, lasts };
      case "portamento":
        return { kind: "portamento", rate: c.rate === "immediate" ? "immediate" : rate(c.rate, context, element), lasts };
      case "vibrato": return { kind: "vibrato", shape: c.shape ? translateShape(c.shape, [context.pitch], sourceCaps, target, clocks, element, log) : null, lasts };
      case "envelope": {
        const { kind, attack, decay, sustain, release } = c;
        if (target.commands.includes("delay")) return { kind, ...(attack === undefined ? {} : { attack }), ...(decay === undefined ? {} : { decay }), ...(sustain === undefined ? {} : { sustain }), ...(release === undefined ? {} : { release }) };
        // A target that writes a register byte takes the other half from the instrument.
        const envelope = byId.get(context.instrument)?.envelope ?? [0, 0, 0, 0];
        const low = attack !== undefined || decay !== undefined, high = sustain !== undefined || release !== undefined;
        if (low && high) log.approximate(element, "only attack and decay of an envelope command are written");
        if ((low ? attack === undefined || decay === undefined : sustain === undefined || release === undefined)) log.approximate(element, "half of an envelope register is taken from the instrument");
        return low ? { kind, attack: attack ?? envelope[0], decay: decay ?? envelope[1] } : { kind, sustain: sustain ?? envelope[2], release: release ?? envelope[3] };
      }
      case "volume":
        if (sourceCaps.earlyGlobals !== target.earlyGlobals) log.approximate(element, `the volume changes one call ${target.earlyGlobals ? "earlier" : "later"}`);
        return c;
      case "waveform": return c;
      case "table": {
        if (c.relative) {
          const at = byId.get(context.instrument)?.tables[c.table];
          if (!c.ref || !at) return drop("a table jump without a table is left out");
          return table(c.table, context, at.table, at.position + c.ref.position) ?? drop(`the ${c.table} table command is left out`);
        }
        return table(c.table, context, c.ref?.table ?? null, c.ref?.position ?? 0) ?? drop(`the ${c.table} table command is left out`);
      }
      case "pulse": {
        if (target.commands.includes("pulse")) return c;
        const ref = instruments.width(context.instrument, c.value);
        if (ref) log.note(element, "EXPANDED", "the pulse width is set by a table step");
        return ref ? { kind: "table", table: "pulse", ref } : drop("the pulse width does not change");
      }
      case "filter": {
        const { cutoff, resonance, mode } = c;
        const route = c.route === "voice" ? undefined : c.route;
        if (target.commands.includes("delay")) return { ...c };
        // A target whose command holds either the cutoff, or the resonance with the routed voices.
        if (mode !== undefined) log.unsupported(element, "the filter mode does not change", LossCode.FILTER_DROPPED);
        if (cutoff !== undefined) {
          if (resonance !== undefined || route !== undefined) log.approximate(element, "only the cutoff of a filter command is written");
          return { kind: "filter", cutoff };
        }
        if (resonance === undefined) return route === undefined ? undefined : drop("the filter routing does not change");
        if (route === undefined) log.approximate(element, "a resonance command also names the voice that plays it");
        return { kind: "filter", resonance, route: route ?? (use.get(context.instrument)?.voices || 1) };
      }
      case "tempo": {
        let cycle = c.cycle ?? (c.start === 1 ? [...context.funk].reverse() : context.funk);
        if (cycle.length > 1 && c.scope === "voice" && target.voiceCycle < cycle.length) {
          log.approximate(element, "the tempo of one voice does not alternate", 0, LossCode.TEMPO_SIMPLIFIED);
          cycle = [Math.round(cycle.reduce((a, b) => a + b, 0) / cycle.length)];
        }
        return { kind: "tempo", scope: c.scope, cycle: translateCycle(cycle, clocks, target, element, log) };
      }
      case "delay": return { kind: "delay", calls: Math.round(c.calls / clocks.scale.row) };
      case "detune": case "chord": return c;
      case "offset": return drop("the frequency is not written");
      case "raw": return drop(c.meaning ? `a command that ${c.meaning.replace(/^the /, "the ")} is left out` : "a command is left out");
    }
  };
  return Object.assign(translate, {
    stop(command: Command): Command | undefined {
      if (command.kind === "slide" && target.commands.includes("slide")) return { kind: "slide", direction: command.direction, rate: null, lasts: target.lasts };
      if (command.kind === "vibrato" && target.commands.includes("vibrato")) return { kind: "vibrato", shape: null, lasts: target.lasts };
      return undefined;
    },
  });
}
