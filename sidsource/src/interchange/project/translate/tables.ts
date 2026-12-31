// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Table programs: a program is read from where a player starts it, following its jumps, and written again in the step
// forms of the target. Times are kept call by call; where the target has no such form, the values at the end of a step stay
// exact and the calls in between differ.

import type { TargetCapabilities } from "../capabilities.js";
import type { FilterEntry, PulseEntry, Table, TableEntry, TypedEntry, WaveEntry } from "../model.js";
import type { TranslationLog } from "./log.js";

export interface Program {
  steps: TypedEntry[];
  /** Index of the step that follows the last one; undefined: it stops. */
  loop?: number;
  /** Semitones that the steps were raised by; the notes that play the program are lowered by as much. */
  shift?: number;
}

const typed = (entry: TableEntry): TypedEntry => (entry.kind === "raw" ? entry.meaning : entry);

/** The steps that the player runs from `position`, in order. */
export function readProgram(table: Table | undefined, position: number): Program {
  const steps: TypedEntry[] = [];
  const at = new Map<number, number>();
  if (!table) return { steps };
  let i = position;
  while (i < table.entries.length) {
    // A jump back to a place without a step after it, such as a jump to itself, ends the program.
    if (at.has(i)) return at.get(i)! < steps.length ? { steps, loop: at.get(i)! } : { steps };
    const entry = typed(table.entries[i]!);
    if (entry.kind === "end") return { steps };
    if (entry.kind === "jump") {
      at.set(i, steps.length);
      i = entry.jump;
      continue;
    }
    at.set(i, steps.length);
    steps.push(entry);
    if ((entry.kind === "pulse" || entry.kind === "filter") && entry.next !== undefined) {
      if (entry.next === null) return { steps };
      i = entry.next;
    } else i++;
  }
  return { steps };
}

/** A program as table entries that begin at `base`, with the jump or end after them. */
export function programEntries(program: Program, base: number): TableEntry[] {
  return [...program.steps, program.loop === undefined ? { kind: "end" as const } : { kind: "jump" as const, jump: base + program.loop }];
}

/** Builds a program while keeping track of where the loop of the source lands. */
class Builder<E extends TypedEntry> {
  readonly steps: E[] = [];
  private loopAt: number | undefined;
  mark(): void { this.loopAt = this.steps.length; }
  push(...steps: E[]): void { this.steps.push(...steps); }
  program(): Program {
    return { steps: this.steps, ...(this.loopAt === undefined || this.loopAt >= this.steps.length ? {} : { loop: this.loopAt }) };
  }
}

export interface WaveContext {
  element: string;
  /** Calls for each step of the source that has no time of its own. */
  speed: number;
  /** Semitones that the source adds to every note of the instrument and the target cannot. */
  transpose: number;
  /** The waveform that plays when the program starts. */
  control: number;
  /** The notes of the chord of the instrument, and whether it starts again after the last one. */
  chord?: { notes: number[]; loops: boolean };
  /** For a target without pitches below the note: the semitones to raise every relative pitch by. */
  shift?: number;
  log: TranslationLog;
}

/** One step of a wave program: it waits, writes, and holds. */
interface WaveAction { before: number; control: number | null; pitch: WaveEntry["pitch"]; detune?: number; after: number; command?: boolean }

export function translateWave(program: Program, target: TargetCapabilities, context: WaveContext): Program {
  const { element, speed, transpose, chord, log } = context;
  const actions: WaveAction[] = [];
  const startOf: number[] = [];
  let loopForever: number | undefined;
  for (const step of program.steps) {
    startOf.push(actions.length);
    if (step.kind === "command") {
      log.unsupported(element, "a command in the wave table is left out; its row passes without it");
      actions.push({ before: 0, control: null, pitch: "hold", after: 0, command: true });
      continue;
    }
    if (step.kind !== "wave") continue;
    const after = step.hold ?? speed - 1;
    if (step.detune && !target.wave.detune) log.unsupported(element, "the detune of a wave table step is missing");
    const detune = step.detune !== undefined && target.wave.detune ? { detune: step.detune } : {};
    let pitch = step.pitch;
    if (pitch === "chord" && !target.wave.chords) {
      if (!chord?.notes.length) { log.unsupported(element, "a chord step plays the note alone"); pitch = { rel: 0 }; } else {
        const first = actions.length;
        chord.notes.forEach((note, n) => actions.push({ before: n ? 0 : step.wait, control: n ? null : step.control, pitch: { rel: note + transpose }, after }));
        log.note(element, "EXPANDED", "the chord is written out in the wave table");
        if (chord.loops) { loopForever = first; break; }
        continue;
      }
    }
    if (pitch !== "chord" && pitch !== "hold" && "rel" in pitch && transpose) pitch = { rel: pitch.rel + transpose };
    actions.push({ before: step.wait, control: step.control, pitch, ...detune, after });
  }
  const loopAction = loopForever ?? (program.loop === undefined ? undefined : startOf[program.loop]);

  // A target without pitches below the note plays the program raised, and the notes lowered by as much.
  let shift = context.shift;
  if (!target.wave.negativePitch) {
    const relative = (p: WaveEntry["pitch"]): number[] => (typeof p === "object" && "rel" in p ? [p.rel] : []);
    shift ??= Math.max(0, -Math.min(0, ...actions.flatMap((a) => relative(a.pitch))));
    for (const action of actions) {
      if (!relative(action.pitch).length) continue;
      const rel = relative(action.pitch)[0]! + shift;
      if (rel < 0) log.approximate(element, "a pitch below the note cannot be written");
      action.pitch = { rel: Math.max(0, rel) };
    }
    if (shift) log.note(element, "EXPANDED", `the wave program is written ${shift} semitones up and its notes as much lower`);
  }

  const out = new Builder<WaveEntry>();
  const wave = (control: number | null, pitch: WaveEntry["pitch"], extra: Partial<WaveEntry> = {}): WaveEntry => ({ kind: "wave", wait: 0, control, pitch, ...extra });
  // A step without a waveform: one entry holds at most 16 calls.
  const pause = (calls: number): void => {
    for (let left = calls; left > 0; left -= 16) {
      const n = Math.min(16, left);
      out.push(target.wave.delay === "wait" ? wave(null, "hold", { wait: n - 1 }) : wave(null, "hold", n > 1 ? { hold: n - 1 } : target.wave.delayOnNext ? {} : { hold: 0 }));
    }
  };
  let control = context.control;
  actions.forEach((action, i) => {
    let written = action.control;
    if (written !== null && written < target.wave.minControl) {
      log.unsupported(element, `the waveform byte $${written.toString(16).padStart(2, "0")} cannot be written; the one before it stays`);
      written = null;
    }
    control = written ?? control;
    const loops = i === loopAction;
    // A jump of this target lands only on a step with a waveform.
    if (loops) {
      out.mark();
      if (written === null && action.before === 0 && target.wave.jumpNeedsControl) {
        if (control >= target.wave.minControl) written = control; else log.approximate(element, "the loop writes a wrong waveform");
      }
    }
    const detune = action.detune === undefined ? {} : { detune: action.detune };
    if (action.before) {
      if (action.pitch === "hold" && written === null) pause(action.before + 1);
      else {
        pause(action.before);
        if (loops && target.wave.jumpNeedsControl) log.approximate(element, "the loop writes a wrong waveform");
        out.push(wave(written, action.pitch, { ...detune, ...(target.wave.delay === "hold" && written === null ? { hold: 0 } : {}) }));
      }
      pause(action.after);
    } else if (target.wave.delay === "hold" && written === null) {
      const held = Math.min(15, action.after);
      out.push(wave(null, action.pitch, { ...detune, ...(held || !target.wave.delayOnNext ? { hold: held } : {}) }));
      pause(action.after - held);
    } else {
      out.push(wave(written, action.pitch, detune));
      pause(action.after);
    }
  });
  const built = out.program();
  const result = target.wave.delayOnNext || !target.wave.holdPitch ? carried(built, target) : built;
  return shift ? { ...result, shift } : result;
}

/**
 * The steps for a player that names a pitch in every step and stores a delay in the following step: a pause repeats the
 * pitch before it, and a step of several calls is followed by a step without a waveform that carries its delay and takes
 * the last of those calls.
 */
function carried(program: Program, target: TargetCapabilities): Program {
  const out = new Builder<WaveEntry>();
  let last: WaveEntry["pitch"] = { rel: 0 };
  (program.steps as WaveEntry[]).forEach((step, i) => {
    if (i === program.loop) out.mark();
    const { hold = 0, ...rest } = step;
    const pitch = !target.wave.holdPitch && step.pitch === "hold" ? last : step.pitch;
    last = pitch;
    if (!target.wave.delayOnNext) { out.push({ ...step, pitch }); return; }
    out.push({ ...rest, pitch, ...(hold > 1 ? { hold: hold - 1 } : {}) });
    if (hold) out.push({ kind: "wave", wait: 0, control: null, pitch });
  });
  return out.program();
}

export interface SweepContext {
  element: string;
  /** `pulse` or `filter`: the unit of the values differs. */
  kind: "pulse" | "filter";
  /** Voices that a filter step routes when the source leaves them to the instrument. */
  route: number;
  /** The calls in which the source player skips the table: every `every` calls, counted from the start of the note. */
  pause?: { every: number; at: number };
  log: TranslationLog;
}

/** A run of calls: `count` changes by `add` each, then `idle` calls without change; or one call that sets values. */
type Run = { set: Omit<FilterEntry, "kind" | "calls"> } | { add: number; count: number; idle: number };

function runs(program: Program, source: TargetCapabilities, context: SweepContext): { list: Run[]; loop?: number } {
  const list: Run[] = [];
  const startOf: number[] = [];
  const steps = program.steps as Array<PulseEntry | FilterEntry>;
  const sweepAtLoop = program.loop !== undefined && steps[program.loop]!.set === undefined && (steps[program.loop] as FilterEntry).mode === undefined;
  steps.forEach((step, i) => {
    startOf.push(list.length);
    if (step.track) context.log.unsupported(context.element, `the ${context.kind} keyboard tracking is missing`);
    const filter = step.kind === "filter" ? step : undefined;
    const params = filter && (filter.mode !== undefined || filter.resonance !== undefined || filter.route !== undefined);
    if (step.set !== undefined || params) {
      const set = { set: step.set, mode: filter?.mode, resonance: filter?.resonance, route: filter?.route };
      const before = list[list.length - 1];
      // A player that reads a cutoff step right after a parameter step does both in one call.
      const previous = steps[i - 1] as FilterEntry | undefined;
      if (source.sweep.idle === 0 && filter && !params && previous && previous.set === undefined && previous.mode !== undefined && program.loop !== i && before && "set" in before) before.set.set = step.set;
      else list.push({ set });
      // A step that writes a value and sweeps: a sweep without a delay adds to the value in the same call.
      if (!params && step.add && step.calls > 0) {
        if (!step.delay && step.set !== undefined) set.set = (step.set + step.add) & (filter ? 0xffff : 4095);
        if (step.calls > 1) list.push({ add: step.add, count: step.calls - 1, idle: step.idle ?? 0 });
      }
    } else if (step.delay && step.add) {
      // The first call of the sweep does not add.
      list.push({ add: 0, count: 0, idle: step.delay });
      if (step.calls > step.delay) list.push({ add: step.add, count: step.calls - step.delay, idle: step.idle ?? 0 });
    } else {
      const count = step.calls;
      list.push({ add: step.add ?? 0, count, idle: step.idle ?? (count || !source.sweep.idle ? 0 : source.sweep.idle) });
    }
  });
  // The jump costs calls of its own when it lands on a sweep.
  if (sweepAtLoop && source.sweep.jumpCalls) list.push({ add: 0, count: 0, idle: source.sweep.jumpCalls });
  return { list, ...(program.loop === undefined ? {} : { loop: startOf[program.loop]! }) };
}

/**
 * The runs with the calls in which the source player skips the table written out as idle calls. A loop is unrolled until it
 * starts in the same call of a row again.
 */
function paused(list: readonly Run[], loop: number | undefined, { every, at }: { every: number; at: number }): { list: Run[]; loop?: number } {
  const out: Run[] = [];
  // The first call of the table is the second call of the note.
  let call = 1;
  const skip = (): void => {
    if (((call - at) % every + every) % every) return;
    const last = out[out.length - 1];
    if (last && "add" in last) last.idle++; else out.push({ add: 0, count: 0, idle: 1 });
    call++;
  };
  const emit = (run: Run): void => {
    skip();
    if ("set" in run) { out.push(run); call++; return; }
    if (!run.count && !run.idle) { out.push(run); return; }
    for (let left = run.count; left > 0;) {
      skip();
      const next = ((at - call) % every + every) % every;
      const n = Math.min(left, next);
      out.push({ add: run.add, count: n, idle: 0 });
      call += n;
      left -= n;
      if (left) skip();
    }
    for (let i = 0; i < run.idle; i++) { skip(); out.push({ add: 0, count: 0, idle: 1 }); call++; }
  };
  list.slice(0, loop ?? list.length).forEach(emit);
  if (loop === undefined) return { list: out };
  const seen = new Map<number, number>();
  for (let pass = 0; pass <= every; pass++) {
    const phase = call % every;
    const start = seen.get(phase);
    if (start !== undefined) return { list: out, loop: start };
    seen.set(phase, out.length);
    list.slice(loop).forEach(emit);
  }
  return { list: out, loop: seen.values().next().value! };
}

/** A step that sets a pulse width: a player that sets it in larger steps adds the rest in the same call. */
export function setPulse(width: number, target: TargetCapabilities): PulseEntry {
  const rest = width % target.sweep.pulseSetStep;
  return { kind: "pulse", set: width - rest, ...(target.sweep.nextInStep ? { add: rest } : {}), calls: 1 };
}

/** The width that a player with coarse pulse writes for one. */
const coarse = (width: number): number => (width & 0xff0) | (width >> 8);

/** The value at the start of every run, where it is the same in every pass. */
function values(list: readonly Run[], loop: number | undefined): Array<number | undefined> {
  const after = (value: number | undefined, run: Run): number | undefined =>
    ("set" in run ? run.set.set ?? value : value === undefined ? (run.add * run.count ? undefined : value) : (((value + run.add * run.count) % 4096) + 4096) % 4096);
  const out: Array<number | undefined> = [];
  let value: number | undefined;
  for (const run of list) { out.push(value); value = after(value, run); }
  if (loop !== undefined && loop < list.length && out[loop] !== value) {
    for (let i = loop; i < list.length && !("set" in list[i]! && (list[i] as { set: { set?: number } }).set.set !== undefined); i++) out[i] = undefined;
  }
  return out;
}

export function translateSweep(program: Program, source: TargetCapabilities, target: TargetCapabilities, context: SweepContext): Program {
  const { element, kind, log } = context;
  const read = runs(program, source, context);
  const { list, loop } = context.pause ? paused(read.list, read.loop, context.pause) : read;
  const rounded = kind === "pulse" && source.sweep.coarsePulse && !target.sweep.coarsePulse
    && (program.steps as PulseEntry[]).every((s) => !((s.set ?? 0) & 15) && !((s.add ?? 0) & 15));
  const known = values(list, loop);
  const out = new Builder<PulseEntry | FilterEntry>();
  const unit = kind === "filter" ? target.sweep.filterUnit : 1;
  const [low, high] = [-128 * unit, 127 * unit];
  let params: { mode?: number; resonance?: number; route?: number | "voice" } = {};
  let cutoff: number | undefined;
  const step = (entry: Omit<FilterEntry, "kind">): void => out.push({ ...entry, kind } as PulseEntry | FilterEntry);
  const delay = kind === "filter" && target.sweep.filterDelay ? { delay: 1 } : {};
  const sweep = (add: number, calls: number, idle = 0): void => step({ add, calls, ...(target.sweep.idle ? { idle: target.sweep.idle } : {}), ...(idle ? { idle } : {}), ...delay });
  /** A step that writes a value. */
  const write = (entry: Omit<FilterEntry, "kind" | "calls">): void => step({ ...entry, ...(target.sweep.nextInStep ? { add: 0 } : {}), calls: 1, ...delay });
  /** `calls` calls without change. */
  const pause = (calls: number): void => {
    for (let left = calls; left > 0;) {
      const n = Math.min(127, left - target.sweep.idle);
      sweep(0, n);
      left -= n + target.sweep.idle;
    }
  };
  /** `count` calls that each add `add`, in steps of the target. */
  const changes = (add: number, count: number, from: number | undefined, idles: boolean): void => {
    if (!target.sweep.idle) {
      // The change in the unit of the target; where it is not whole, two sweeps with neighbouring rates keep the sum.
      const total = Math.round((add * count) / unit), rate = Math.trunc(total / count), more = Math.abs(total - rate * count);
      if (total * unit !== add * count || more) log.approximate(element, `the ${kind} sweep changes in steps of ${unit}`);
      let value = from;
      for (const [r, n] of [[rate + Math.sign(total), more], [rate, count - more]] as const) {
        for (let left = n; left > 0; left -= 127) {
          const calls = Math.min(127, left), change = r * unit;
          if (!delay.delay) sweep(change, calls);
          else {
            // The first call of the step does not add: it writes the value that the first addition would give.
            const first = value === undefined ? undefined : value + change;
            if (first !== undefined && first >= 0 && first <= 254 * 16 && first % 16 === 0) step({ set: first, add: change, calls, ...delay });
            else {
              sweep(change, calls + 1);
              log.approximate(element, `each ${kind} sweep starts one call late`);
            }
          }
          value = value === undefined ? undefined : value + change * calls;
        }
      }
      return;
    }
    const whole = (v: number): number => Math.min(high, Math.max(low, Math.round(v / unit) * unit));
    // The sweep of this target and its idle call are the changes and the call without change that follows them.
    if (idles && count <= 127 && whole(add) === add) { sweep(add, count); return; }
    if (from !== undefined) {
      // A sweep of this target takes one call more than it changes: the last change is written as a value.
      const end = (((from + add * count) % 4096) + 4096) % 4096;
      if (count > 1) sweep(whole(add), Math.min(127, count - 2));
      if (count > 129) { log.approximate(element, `a ${kind} sweep longer than 129 calls ends early`); }
      step({ set: rounded ? coarse(end) : end, calls: 1, ...(kind === "filter" ? params : {}) });
      log.approximate(element, `one call of each ${kind} sweep lags by one step`);
    } else {
      log.approximate(element, `a ${kind} sweep changes in other steps`);
      if (count > 1) sweep(whole((add * count) / (count - 1)), Math.min(127, count - 1));
      else pause(1);
    }
  };
  list.forEach((run, i) => {
    if (i === loop) out.mark();
    if ("set" in run) {
      const { set, mode, resonance, route } = run.set;
      params = { ...params, ...(mode === undefined ? {} : { mode }), ...(resonance === undefined ? {} : { resonance }), ...(route === undefined ? {} : { route }) };
      cutoff = set ?? cutoff;
      const hasParams = mode !== undefined || resonance !== undefined || route !== undefined;
      if (kind === "pulse" && set !== undefined) step(setPulse(rounded ? coarse(set) : set, target));
      else if (kind === "pulse") write({});
      else if (target.sweep.paramsWithCutoff) {
        const stored = set === undefined ? {} : { set: Math.min(254 * 16, Math.round(set / 16) * 16) };
        if (hasParams) write({ mode: params.mode ?? 0, resonance: params.resonance ?? 0, route: params.route === undefined || params.route === "voice" ? context.route : params.route, ...stored });
        else write(stored);
      }
      else if (target.sweep.idle) {
        // One step holds mode, resonance, voices and cutoff.
        const value = set ?? known[i];
        if (value === undefined) log.approximate(element, "the filter cutoff is set where the source keeps it");
        step({ set: value ?? 0, mode: params.mode ?? 0, resonance: params.resonance ?? 0, ...(params.route === undefined ? {} : { route: params.route }), calls: 1 });
      } else {
        if (hasParams) step({ mode: params.mode ?? 0, resonance: params.resonance ?? 0, route: params.route === undefined || params.route === "voice" ? context.route : params.route, calls: 1 });
        if (set !== undefined) step({ set, calls: 1 });
      }
      return;
    }
    const { add, count, idle } = run;
    const taken = count && target.sweep.idle && idle ? 1 : 0;
    if (count) changes(add, count, known[i], taken === 1);
    if (!count && !idle) pause(1);
    if (idle - taken > 0) pause(idle - taken);
    cutoff = cutoff === undefined ? undefined : cutoff + add * count;
  });
  return out.program();
}
