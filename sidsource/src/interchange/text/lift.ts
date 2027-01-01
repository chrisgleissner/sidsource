// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// lift: a tracker project as a Meaning. What the tracker's player does is said in the terms of "When things happen"
// (data/sound/sidsource.md); what these terms cannot say is a loss with its place and number.

import type { SidSourceSetFields } from "../../sidsource.js";
import type { Adsr } from "../program/model.js";
import type { Command, FilterEntry, Instrument as TrackerInstrument, PulseEntry, Rate, Row, TrackerProject, TypedEntry, VibratoShape } from "../project/model.js";
import { playRows, type PlayedPattern } from "./rows.js";
import { addLoss, emptyTables, type Entry, type Loss, type Meaning, type OrderItem, type Pattern, type Sound, type TableKind, type Vibrato, type VoicePart } from "./meaning.js";
import { stable } from "./canonical.js";
import type { TimingRules } from "./rules.js";

const FRAME_RATE = { PAL: 985248 / 19656, NTSC: 1022727 / 17095 };
const WAVES = ["none", "tri", "saw", "tri+saw", "pulse", "tri+pulse", "saw+pulse", "tri+saw+pulse", "noise", "noise+tri", "noise+saw", "noise+tri+saw", "noise+pulse", "noise+tri+pulse", "noise+saw+pulse", "noise+tri+saw+pulse"];
/** Semitones above C-0 of the highest note whose frequency fits the register on PAL. */
const TOP = 94;
const MIDI_C0 = 12;
/** More steps than this spell a sweep out; then it gets its mean speed. */
const spelledSteps = (): number => Number(process.env.SIDSOURCE_PROTOTYPE_STEPS ?? 8);
/** Steps of a loop of sweeps that is written out until its cycle fits the rows. */
const LOOP_STEPS = 16;

export const register = (note: number): number => Math.min(65535, Math.round(440 * 2 ** ((note - 57) / 12) * 2 ** 24 / 985248));
/** Register units for each call at a note. */
const unitsOf = (rate: Rate, note: number): number => rate.unit === "register" ? rate.value : rate.unit === "semitone" ? (register(note + 1) - register(note)) >> rate.shift : 0;
const typed = (entry: TypedEntry | { kind: "raw"; meaning: TypedEntry }): TypedEntry => entry.kind === "raw" ? entry.meaning : entry;
const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b);
const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;

type WaveStep = Record<string, unknown> & { frames: number };
type RegisterStep = { value: number; add: boolean; frames: number; resonance?: number; type?: number; route?: number[] };
interface Steps<S> { steps: S[]; loop?: number }

const controlStep = (control: number): Record<string, unknown> => ({
  wave: WAVES[control >> 4]!, gate: (control & 1) === 1,
  ...(control & 8 ? { test: true } : {}), ...(control & 4 ? { ring: true } : {}), ...(control & 2 ? { sync: true } : {}),
});

/** What a row changes about the instrument of its note. */
interface Override { adsr?: Adsr; control?: number; wave?: number | null; pulse?: number | null; filter?: number | null; slide?: number; vibrato?: Vibrato | false }

class Lift {
  readonly losses: Loss[] = [];
  readonly tables = emptyTables();
  readonly sounds = new Map<string, Sound>();
  private readonly soundKeys = new Map<string, string>();
  private readonly tableKeys = new Map<string, string>();
  private readonly instruments: Map<number, TrackerInstrument>;
  private readonly entries: Record<"wave" | "pulse" | "filter", TypedEntry[]>;
  private readonly fps: number;

  constructor(readonly p: TrackerProject, readonly rules: TimingRules) {
    this.instruments = new Map(p.instruments.map((i) => [i.id, i]));
    const table = (kind: string): TypedEntry[] => p.tables.find((t) => t.kind === kind)?.entries.map(typed) ?? [];
    this.entries = { wave: table("wave"), pulse: table("pulse"), filter: table("filter") };
    this.fps = FRAME_RATE[p.clock ?? "PAL"] * p.callsPerFrame;
  }

  lost(place: string, code: string, calls = 0): void { addLoss(this.losses, place, code, 1, calls); }
  instrument(id: number): TrackerInstrument | undefined { return this.instruments.get(id); }

  /** The position after the jumps at `at`, or null where the table stops. */
  private follow(kind: "wave" | "pulse" | "filter", at: number | null): number | null {
    for (let n = 0; at !== null; n++) {
      const entry = this.entries[kind][at];
      if (!entry || entry.kind === "end" || n > 255) return null;
      if (entry.kind !== "jump") return at;
      at = entry.jump;
    }
    return null;
  }

  // ---------------------------------------------------------------- tables

  /** The wave table from a position on. `control` is the control byte that sounds when it starts, `high` the highest note that plays it. */
  private waveSteps(from: number, control: number, high: number, place: string, open = true): Steps<WaveStep> {
    const shapeOf = (c: number): Record<string, unknown> => controlStep(open ? c : c & 0xfe);
    const steps: WaveStep[] = [], seen = new Map<string, number>();
    const push = (step: WaveStep): void => { steps.push(step); };
    let at = this.follow("wave", from), loop: number | undefined;
    while (at !== null && steps.length < 250) {
      const key = `${at}:${control}`;
      if (seen.has(key)) { loop = seen.get(key); break; }
      seen.set(key, steps.length);
      const entry = this.entries.wave[at]!;
      if (entry.kind === "wave") {
        if (entry.control !== null) control = entry.control;
        const shape = shapeOf(control);
        if (entry.pitch === "hold" || entry.pitch === "chord") push({ ...shape, note: "hold", frames: entry.wait + 1 });
        else {
          if (entry.wait) push({ ...shape, note: "hold", frames: entry.wait });
          let pitch: Record<string, unknown>;
          if ("rel" in entry.pitch) {
            let by = entry.pitch.rel;
            // A table can lift a note above the highest pitch; the player's pitch table ends there.
            while (high + by > TOP) by -= 12;
            if (by !== entry.pitch.rel) this.lost(place, "wavetable pitch above the highest note");
            pitch = { note: `${by < 0 ? "-" : "+"}${Math.abs(by)}` };
          } else {
            const note = "abs" in entry.pitch ? entry.pitch.abs : 0;
            pitch = note > TOP ? { reg: register(note) } : { note: noteText(note) };
          }
          push({ ...shape, ...pitch, frames: 1 });
        }
      } else if (entry.kind === "command") {
        const c = entry.command, shape = shapeOf(c.kind === "waveform" ? (control = c.value) : control);
        if (c.kind === "slide" && c.rate?.unit === "register") push({ ...shape, add: (c.direction === "up" ? 1 : -1) * c.rate.value, frames: 1 });
        else { if (c.kind !== "waveform") this.lost(place, `${c.kind} command in a wavetable`); push({ ...shape, note: "hold", frames: 1 }); }
      }
      at = this.follow("wave", at + 1);
    }
    // Equal neighbours are one step, except where the loop begins.
    for (let k = steps.length - 1; k > 0; k--) {
      const step = steps[k]!, before = steps[k - 1]!;
      if (k === loop || before.frames + step.frames > 255 || !same({ ...before, frames: 0 }, { ...step, frames: 0 })) continue;
      steps.splice(k - 1, 2, { ...before, frames: before.frames + step.frames });
      if (loop !== undefined && loop >= k) loop--;
    }
    // A loop over one unchanging step is a held step.
    if (loop !== undefined && loop === steps.length - 1 && steps[loop]!.add === undefined) loop = undefined;
    const held = last(steps);
    if (loop === undefined && held) {
      held.frames = 1;
      // The last step holds: without a pitch of its own, slides and vibrato act on it.
      if (held.note === "+0" || (held.note === "hold" && steps.slice(0, -1).every((s) => s.note === "hold" || s.note === "+0"))) delete held.note;
    }
    return { steps, ...(loop === undefined ? {} : { loop }) };
  }

  /**
   * A pulse table from a position on, in calls after the attack. With rests, `row` is the length of a row and `rest` the
   * call of the row that stands still: the ends of the sweeps keep their calls and their values, and the speed between them is even.
   */
  private pulseSteps(from: number, row: number, rest: number, place: string, late = this.rules.starts.pulse): Steps<RegisterStep> & { wrap?: boolean; sets: boolean } {
    const parts: { set?: number; add: number; calls: number }[] = [], seen = new Map<number, number>();
    let at = this.follow("pulse", from), loop: number | undefined;
    while (at !== null) {
      if (seen.has(at)) { loop = seen.get(at); break; }
      seen.set(at, parts.length);
      const e = this.entries.pulse[at] as PulseEntry;
      // A sweep of 0 calls counts through the whole byte.
      if (e.set !== undefined) parts.push({ set: Math.min(4094, e.set), add: 0, calls: 1 });
      else parts.push({ add: e.add ?? 0, calls: e.calls || 256 });
      at = this.follow("pulse", at + 1);
    }
    // A loop that does not return to its first width passes the end of the range some time.
    const drifts = loop !== undefined && !parts.slice(loop).some((x) => x.set !== undefined) && parts.slice(loop).reduce((n, x) => n + x.add * x.calls, 0) !== 0;
    const still = loop !== undefined && parts.slice(loop).every((x) => x.set === undefined && !x.add);
    if (still) loop = undefined;
    const sets = parts[0]?.set !== undefined;
    const resting = this.rules.rests.pulse !== "none" && parts.some((x) => x.add);
    const cycle = loop === undefined ? [] : parts.slice(loop);
    const length = cycle.reduce((n, x) => n + x.calls, 0);
    // The cycle repeats with the rows after `rounds` rounds.
    let rounds = 1;
    if (resting && loop !== undefined && cycle.some((x) => x.add)) {
      rounds = (row - 1) / gcd(length, row - 1);
      if (rounds * cycle.length > LOOP_STEPS) { this.lost(place, "pulse loop whose cycle does not fit the rows"); rounds = 1; }
    }
    const head = loop === undefined ? parts : parts.slice(0, loop);
    const all = [...head, ...Array.from({ length: rounds }, () => cycle).flat()];
    // The call in which the n-th step of the player acts, counted from 1.
    const resters = (call: number): number => resting ? Math.floor((call - rest + row) / row) : 0;
    const callOf = (n: number): number => { let call = n; for (;;) { const next = n + resters(call); if (next === call) return call; call = next; } };
    let wrap = drifts, value: number | undefined, done = 0, previous = 0;
    const steps: RegisterStep[] = [], begins: number[] = [];
    for (const part of all) {
      begins.push(steps.length);
      done += part.calls;
      const end = callOf(done), frames = end - previous, add = part.add * part.calls;
      previous = end;
      if (part.set !== undefined) { value = part.set; steps.push({ value, add: false, frames }); continue; }
      if (value !== undefined) { value += add; if (value < 1 || value > 4094) wrap = true; value &= 4095; }
      for (let left = frames; left > 0; left -= 255) steps.push({ value: Math.round(add / frames * 256) / 256, add: true, frames: Math.min(255, left) });
    }
    // A short sweep can say its rests: some calls of movement, one call without.
    if (resting) {
      const spelled = this.spelledSweep(all, loop === undefined ? undefined : head.length, row, rest);
      if (spelled) return { ...this.late(spelled.steps, sets, late, spelled.loop), ...(wrap ? { wrap } : {}), sets };
      this.lost(place, "pulse sweep without the rest of each row");
    }
    const start = loop === undefined ? undefined : begins[head.length]!;
    return { ...this.late(steps, sets, late, start), ...(wrap ? { wrap } : {}), sets };
  }

  /** PROTOTYPE (audit/pulse-pause): where a pulse table stands, in the terms of the tracker, and its next call. */
  pulseMove(s: PulsePlace): PulsePlace {
    const e = s === undefined ? undefined : this.entries.pulse[s.at] as PulseEntry;
    if (!s || !e) return undefined;
    const left = e.set !== undefined ? 1 : s.left || e.calls || 256;
    if (left > 1) return { ...s, left: left - 1 };
    const at = this.follow("pulse", s.at + 1);
    return at === null ? undefined : { ...s, at, left: 0 };
  }

  pulsePlace(from: number | null | undefined, lead: number): PulsePlace {
    const at = this.follow("pulse", from ?? null);
    return at === null ? undefined : { at, left: 0, lead };
  }

  /** Does the table still change the width? */
  pulseMoves(s: PulsePlace): boolean {
    const seen = new Set<number>();
    for (let at = s ? s.at : null; at !== null && !seen.has(at); at = this.follow("pulse", at + 1)) { seen.add(at); const e = this.entries.pulse[at] as PulseEntry; if (e.set !== undefined || e.add) return true; }
    return false;
  }

  /** The rest of a table behind a pause of one call, as a table of its own. */
  pulseTail(s: NonNullable<PulsePlace>, place: string): string {
    const { sets: _sets, ...t } = this.pulseSteps(s.at, 1, 1, place, 0);
    const first = t.steps[0]!, count = s.left && first.add ? s.left : first.frames;
    const again = t.loop === 0;
    const steps = [{ value: 0, add: true, frames: 1 }, ...(first.add ? [{ ...first, frames: Math.min(255, count) }] : [first]), ...t.steps.slice(1), ...(again ? t.steps : [])];
    return this.named("pulsetable", { ...t, steps, ...(t.loop === undefined ? {} : { loop: again ? t.steps.length + 1 : t.loop + 1 }), ...this.rowPause(s.lead) } as never, "tail");
  }

  rowPause(lead: number): { rowPause?: number } { return this.rules.pulse?.rowPause ? { rowPause: lead } : {}; }

  /** The first step acts one call after the gate: a width is written with the gate already, a sweep waits for a call. */
  private late(steps: RegisterStep[], sets: boolean, by: number, loop?: number): Steps<RegisterStep> {
    const at = (n: number): { loop?: number } => loop === undefined ? {} : { loop: loop + n };
    if (!steps.length || !by) return { steps, ...at(0) };
    if (!sets || this.rules.pulse?.waits) return { steps: [{ value: 0, add: true, frames: by }, ...steps], ...at(1) };
    // Only the first round waits.
    const first = { ...steps[0]!, frames: steps[0]!.frames + by };
    return loop === 0 ? { steps: [first, ...steps.slice(1), ...steps], ...at(steps.length) } : { steps: [first, ...steps.slice(1)], ...at(0) };
  }

  /** The sweeps with every rest, when that takes few steps. */
  private spelledSweep(parts: { set?: number; add: number; calls: number }[], loopPart: number | undefined, row: number, rest: number): Steps<RegisterStep> | undefined {
    const steps: RegisterStep[] = [], seen = new Map<string, number>();
    const endless = loopPart !== undefined && loopPart === parts.length - 1 && parts[loopPart]!.set === undefined;
    let i = 0, left = parts[0]!.calls, loop: number | undefined;
    for (let call = 1; i < parts.length; call++) {
      const part = parts[i]!, stands = call % row === rest % row, before = last(steps);
      const value = stands ? 0 : part.set ?? part.add, add = stands || part.set === undefined;
      const extends_ = before !== undefined && before.add && add && before.value === value && before.frames < 255;
      if (!extends_) {
        const state = `${i}:${endless && i === loopPart ? "" : left}:${call % row}`;
        if (seen.has(state)) { loop = seen.get(state)!; break; }
        seen.set(state, steps.length);
        if (steps.length === spelledSteps()) return undefined;
        steps.push({ value, add, frames: 1 });
      } else before.frames++;
      if (stands || --left) continue;
      if (++i === parts.length && loopPart !== undefined) i = loopPart;
      left = parts[i]?.calls ?? 0;
    }
    return { steps, ...(loop === undefined ? {} : { loop }) };
  }

  /** Instruments that only a change of a held note has asked for. */
  readonly onlyChanges = new Set<string>();
  readonly attacked = new Set<string>();
  unused(name: string): void { this.onlyChanges.add(name); }

  /** The filter of the chip runs by itself: its state before each row that changes it, and whether more than one voice does. */
  filterAt(starts: readonly { time: number; voice: number; start?: number | null; command?: Extract<Command, { kind: "filter" }> }[]): Map<string, FilterState> {
    const out = new Map<string, FilterState>(), state: FilterState = { void: false, driver: 0, cutoff: 0, resonance: 0, type: 0, route: [], moves: false };
    let at: number | null = null, left = 0, add = 0, time = 0;
    const call = (): void => {
      if (left) { left--; state.cutoff = (state.cutoff + add + 2048) % 2048; if (!left && at !== null) at = this.follow("filter", at + 1); return; }
      const e = at === null ? undefined : this.entries.filter[at] as FilterEntry | undefined;
      if (!e) { at = null; return; }
      if (e.mode !== undefined || e.route !== undefined) {
        state.type = e.mode ?? 0; state.resonance = e.resonance ?? 0; state.route = routed(e.route as number);
        const next = this.entries.filter[at! + 1];
        if (next?.kind === "filter" && next.set !== undefined) { at!++; state.cutoff = (next as FilterEntry).set! / 2; }
      } else if (e.set !== undefined) state.cutoff = e.set / 2;
      else { left = e.calls || 256; add = (e.add ?? 0) / 2; call(); return; }
      at = this.follow("filter", at! + 1);
    };
    const sets = (e: FilterEntry | undefined, cutoff: boolean): boolean => cutoff ? e?.set !== undefined : e?.route !== undefined;
    for (const event of starts) {
      for (; time < event.time; time++) call();
      if (event.start !== undefined) { at = event.start === null ? null : this.follow("filter", event.start); left = 0; state.driver = event.voice; continue; }
      const c = event.command!;
      out.set(`${event.voice}:${event.time}`, { ...state, route: [...state.route], moves: at !== null, void: starts.some((other) => {
        if (other.time !== event.time || other.start === undefined || other.start === null) return false;
        const first = this.entries.filter[this.follow("filter", other.start) ?? -1] as FilterEntry | undefined, next = this.entries.filter[(this.follow("filter", other.start) ?? -2) + 1];
        return sets(first, c.cutoff !== undefined) || (c.cutoff !== undefined && first?.route !== undefined && next?.kind === "filter" && next.set !== undefined);
      }) });
      if (c.cutoff !== undefined) state.cutoff = c.cutoff / 2; else { state.resonance = c.resonance!; state.route = routed(c.route as number); if (!state.route.length) at = null; }
      // A change from a voice that does not drive the filter starts it there.
      if (state.driver !== event.voice) state.driver = event.voice;
    }
    return out;
  }

  private filterSteps(from: number, place: string): Steps<RegisterStep> | undefined {
    const steps: RegisterStep[] = [], seen = new Map<number, number>();
    let at = this.follow("filter", from), loop: number | undefined;
    while (at !== null && steps.length < 250) {
      if (seen.has(at)) { loop = seen.get(at); break; }
      seen.set(at, steps.length);
      const e = this.entries.filter[at] as FilterEntry, next = this.entries.filter[at + 1];
      if (e.mode !== undefined || e.resonance !== undefined || e.route !== undefined) {
        const route = [1, 2, 3].filter((n) => (e.route as number) & (1 << (n - 1)));
        if ((e.route as number) & 8) this.lost(place, "external input through the filter");
        if (!route.length) this.lost(place, "filter without a voice");
        if (!e.mode) this.lost(place, "filter without a mode");
        const both = next?.kind === "filter" && next.set !== undefined;
        if (both) at++;
        steps.push({ value: both ? (next as FilterEntry).set! / 2 : 0, add: !both, frames: 1, resonance: e.resonance ?? 0, ...(e.mode ? { type: e.mode } : {}), ...(route.length ? { route } : {}) });
      } else if (e.set !== undefined) steps.push({ value: e.set / 2, add: false, frames: 1 });
      else steps.push({ value: (e.add ?? 0) / 2, add: true, frames: e.calls });
      at = this.follow("filter", at + 1);
    }
    if (!steps.length) return undefined;
    if (steps[0]!.type === undefined) this.lost(place, "filter table that goes on with the mode before");
    const wrapped = this.wrapCutoff(steps, loop, place);
    steps.splice(0, steps.length, ...wrapped.steps);
    loop = wrapped.loop;
    // The step is written one call early, with the gate; the steps behind it keep their calls.
    const first = steps[0]!;
    if (loop === 0) { steps.push(...steps.map((s) => ({ ...s }))); loop = steps.length / 2; }
    steps[0] = { ...first, frames: first.frames + this.rules.starts.filter };
    if (loop !== undefined && steps.slice(loop).every((s) => s.add && !s.value)) loop = undefined;
    return { steps, ...(loop === undefined ? {} : { loop }) };
  }

  /**
   * The cutoff of the tracker starts again at the other end of its range, where that of SIDSource stops. The call that
   * passes the end sets the value.
   */
  private wrapCutoff(steps: RegisterStep[], loop: number | undefined, place: string): Steps<RegisterStep> {
    const out: RegisterStep[] = [], begins: number[] = [];
    let value: number | undefined, drift = 0;
    for (const [k, step] of steps.entries()) {
      begins.push(out.length);
      if (!step.add) { value = step.value; out.push(step); continue; }
      if (loop !== undefined && k >= loop) drift += step.value * step.frames;
      if (!step.value || value === undefined) { out.push(step); continue; }
      let run = 0;
      for (let n = 0; n < step.frames; n++) {
        const next: number = value! + step.value;
        value = ((next % 2048) + 2048) % 2048;
        if (next === value) { run++; continue; }
        if (run) out.push({ ...step, frames: run });
        out.push({ ...step, value, add: false, frames: 1 });
        run = 0;
      }
      if (run) out.push({ ...step, frames: run });
    }
    const sets = loop !== undefined && steps.slice(loop).some((s) => !s.add);
    if (out.length > steps.length && loop !== undefined && !sets && drift % 2048) { this.lost(place, "filter sweep that runs through the end of its range"); return { steps, loop }; }
    if (out.length > 64) { this.lost(place, "filter sweep that runs through the end of its range"); return { steps, ...(loop === undefined ? {} : { loop }) }; }
    return { steps: out, ...(loop === undefined ? {} : { loop: begins[loop]! }) };
  }

  /** The name of a table with this content; `owner` names a new one. */
  private named(kind: TableKind, table: object, owner: string): string {
    // With more than one call for each frame the steps count calls.
    if (this.p.callsPerFrame > 1) table = { ...table, steps: (table as Steps<RegisterStep>).steps.map(({ frames, ...step }) => ({ ...step, calls: frames })) };
    const key = `${kind}:${stable(table)}`, found = this.tableKeys.get(key);
    if (found) return found;
    const base = `${owner}_${kind.replace("table", "")}`;
    let name = base;
    for (let n = 2; (this.tables[kind] as Map<string, unknown>).has(name); n++) name = `${base}${n}`;
    (this.tables[kind] as Map<string, unknown>).set(name, table);
    this.tableKeys.set(key, name);
    return name;
  }

  /** The waveform at the pitch of the note. */
  noteWave(control: number): string { return this.named("wavetable", { steps: [{ ...controlStep(control), frames: 1 }] }, "row"); }

  /** A table for a command on a row without a note: it starts at once. */
  rowTable(kind: "wave" | "pulse" | "filter", position: number | null, control: number, high: number, row: number, rest: number, place: string): string | undefined {
    if (kind === "wave") {
      const t = position === null ? { steps: [] } : this.waveSteps(position, control, high, place);
      return this.named("wavetable", t.steps.length ? t : { steps: [{ ...controlStep(control), note: "hold", frames: 1 }] }, "row");
    }
    if (kind === "pulse") {
      if (position === null) return this.named("pulsetable", { steps: [{ value: 0, add: true, frames: 1 }] }, "row");
      const { sets: _sets, ...t } = this.pulseSteps(position, row, rest, place, 0);
      return this.named("pulsetable", { ...t, ...this.rowPause(row - rest) }, "row");
    }
    const t = position === null ? undefined : this.filterSteps(position, place);
    return this.named("filtertable", (t ?? { steps: [{ value: 0, add: true, frames: 1 }] }) as never, "row");
  }

  // ---------------------------------------------------------------- instruments

  vibrato(shape: VibratoShape, delay: number, note: number, row: number, place: string): Vibrato | undefined {
    const calls = shape.callsPerDirection;
    if (!calls) { this.lost(place, "vibrato that never turns"); return undefined; }
    // With a rest in each row a swing takes longer.
    const slower = this.rules.rests.pitch === "none" ? 1 : row / (row - 1);
    const depth = Math.round(unitsOf(shape.depth, note) * calls / 2);
    if (!depth) return undefined;
    const rate = Math.round(this.fps / (2 * calls * slower) * 1000) / 1000;
    // The period of a vibrato in register units is a multiple of four calls.
    if (shape.depth.unit === "register" && calls % 2) this.lost(place, "vibrato whose period is no multiple of four calls");
    if (slower !== 1) this.lost(place, "vibrato without the rest of each row");
    return {
      ...(shape.depth.unit === "semitone" ? { depth: Math.round(calls / 2 / 2 ** shape.depth.shift * 1000) / 1000 } : { depth_reg: depth }),
      rate, ...(delay > 0 ? { delay: Math.round(delay / this.p.callsPerFrame) } : {}),
    };
  }

  /** The control byte that a note of the instrument starts with. Without one of its own it keeps the waveform `before`; a hard restart has closed the gate. */
  firstControl(i: TrackerInstrument, before: number): number {
    if (i.start.control !== null) return i.start.control;
    const open = i.start.gate ?? (!i.restart?.gateOff && (before & 1) === 1);
    return (before & 0xfe) | (open ? 1 : 0);
  }

  /** The control byte after the wave table of an instrument has run. */
  lastControl(i: TrackerInstrument, over: Override, first: number): number {
    let at = this.follow("wave", over.wave === undefined ? i.tables.wave?.position ?? null : over.wave), control = first;
    for (let n = 0; at !== null && n < 256; n++, at = this.follow("wave", at + 1)) {
      const e = this.entries.wave[at]!;
      if (e.kind === "wave" && e.control !== null) control = e.control;
      else if (e.kind === "command" && e.command.kind === "waveform") control = e.command.value;
    }
    return first & 1 || i.start.control !== null ? control : control & 0xfe;
  }

  /** Calls until a table of the instrument stands still; Infinity when it goes on. */
  settles(i: TrackerInstrument, over: Override): { wave: number; pulse: number } {
    const run = (kind: "wave" | "pulse", from: number | null | undefined): number => {
      let at = this.follow(kind, from ?? null), calls = 0, moved = 0;
      const seen = new Map<number, number>();
      while (at !== null) {
        if (seen.has(at)) return moved > seen.get(at)! && (kind === "pulse" || seen.size > 1) ? Infinity : moved;
        seen.set(at, calls);
        const e = this.entries[kind][at]!;
        if (e.kind === "wave") { calls += e.wait + 1; moved = calls; }
        else if (e.kind === "pulse") { calls += e.calls || 256; if (e.set !== undefined || e.add) moved = calls; }
        else { calls++; moved = calls; }
        at = this.follow(kind, at + 1);
      }
      return moved;
    };
    const pick = (kind: "wave" | "pulse", own: number | null | undefined): number | null | undefined => own === undefined ? i.tables[kind]?.position : own;
    return { wave: run("wave", pick("wave", over.wave)), pulse: run("pulse", pick("pulse", over.pulse)) };
  }

  /**
   * What the wave table does to the pitch: the calls until it leaves the pitch alone (Infinity: it sets it again and
   * again; `rests` then says that some calls do not), and whether the pitch it leaves is another than that of the note.
   */
  pitchEnd(i: TrackerInstrument, over: Override): { calls: number; rests: boolean; fixed: boolean } {
    let at = this.follow("wave", over.wave === undefined ? i.tables.wave?.position ?? null : over.wave), calls = 0, last_ = 0, fixed = false;
    const seen = new Map<number, number>();
    const pitched = (e: TypedEntry): boolean => e.kind === "wave" && e.pitch !== "hold" && e.pitch !== "chord";
    while (at !== null) {
      if (seen.has(at)) {
        const loop = [...seen.keys()].slice([...seen.keys()].indexOf(at)).map((k) => this.entries.wave[k]!);
        if (loop.some(pitched)) return { calls: Infinity, rests: !loop.every((e) => pitched(e) && (e as { wait: number }).wait === 0), fixed };
        break;
      }
      seen.set(at, calls);
      const e = this.entries.wave[at]!;
      calls += e.kind === "wave" ? e.wait + 1 : 1;
      if (e.kind === "wave" && pitched(e)) { last_ = calls; fixed = !(typeof e.pitch === "object" && "rel" in e.pitch && e.pitch.rel === 0); }
      at = this.follow("wave", at + 1);
    }
    return { calls: last_, rests: false, fixed };
  }

  sound(id: number, over: Override, row: number, high: number, lead: number, before: number): string {
    const i = this.instrument(id)!;
    const clean = i.name.text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const base = /^[a-z]/.test(clean) ? clean : `sound${id}${clean ? `_${clean}` : ""}`;
    const key = stable([id, over, row, high, lead, i.start.control === null ? before : 0]);
    const found = this.soundKeys.get(key);
    if (found) return found;
    const place = `instruments.${base}`;
    const control = over.control ?? this.firstControl(i, before), start = this.rules.starts.wave;
    const sound: Sound = { adsr: over.adsr ?? i.envelope };
    // wavetable: the first waveform at the pitch before, then the table
    const waveAt = over.wave === undefined ? i.tables.wave?.position : over.wave;
    const wave = waveAt === undefined || waveAt === null ? { steps: [] as WaveStep[] } : this.waveSteps(waveAt, control, high, place, i.start.control !== null || (control & 1) === 1);
    const first: WaveStep = { ...controlStep(control), note: "hold", frames: start };
    const shapes = [...wave.steps, first].map((s) => String(s.wave)).filter((w) => w !== "none");
    const plain = shapes.find((w) => !w.startsWith("noise+"));
    sound.waveform = plain ?? "pulse";
    const steps = start ? [first, ...wave.steps] : wave.steps;
    if (!wave.steps.length) { delete first.note; first.frames = 1; }
    const pulses = [first, ...wave.steps].some((s) => String(s.wave).includes("pulse"));
    // restart and release
    // A hard restart begins when the note before says so, a release when this one does.
    const atLead = this.rules.release === "lead" ? i.gateLead : 0;
    const frames = (calls: number): number => Math.max(0, Math.round(calls / this.p.callsPerFrame));
    const r = i.restart;
    if (r?.gateOff && r.envelope) sound.hard_restart = { frames: frames(lead), adsr: r.envelope === "player" ? [...this.rules.restart] : [...r.envelope] };
    else sound.hard_restart = { frames: 0 };
    sound.gate_off = frames(atLead);
    if (this.rules.say?.tablesEnd) sound.tables_end = "next_attack";
    // pulse
    const pulseAt = over.pulse === undefined ? i.tables.pulse?.position : over.pulse;
    const pulse = pulseAt === undefined || pulseAt === null ? undefined : this.pulseSteps(pulseAt, row, row - i.gateLead, place);
    // vibrato and slide
    if (over.slide !== undefined) sound.slide = { add: over.slide, wrap: true };
    if (over.vibrato) sound.vibrato = over.vibrato;
    else if (over.vibrato === undefined && i.vibrato.shape && i.vibrato.delay !== null) {
      const end = this.pitchEnd(i, over);
      if (end.calls === Infinity && end.rests) this.lost(place, "vibrato between the pitch steps of a wavetable loop");
      if (end.calls < Infinity && end.fixed) this.lost(place, "vibrato around a fixed pitch of the wavetable");
      // The first move comes `delay` moves after the first call behind the table; the calls that stand still do not count.
      const moves = i.vibrato.delay + Math.max(1, end.calls);
      const wait = this.rules.rests.pitch === "none" ? moves : moves + Math.floor(moves / (row - 1));
      const v = end.calls === Infinity || end.fixed ? undefined : this.vibrato(i.vibrato.shape, wait, Math.min(high, 60), row, place);
      if (v) sound.vibrato = v;
    }
    let name = base;
    for (let n = 2; this.sounds.has(name); n++) name = `${base}_${n}`;
    sound.wavetable = { use: this.named("wavetable", { steps, ...("loop" in wave && wave.loop !== undefined ? { loop: wave.loop + (start ? 1 : 0) } : {}) }, name), step: 0 };
    if (pulse?.steps.length) {
      const { sets, ...table } = pulse;
      sound.pulsetable = { use: this.named("pulsetable", { ...table, ...this.rowPause(i.gateLead), ...(sets && !this.rules.pulse?.waits ? {} : { continue: true }) }, name), step: 0 };
    } else if (pulses) sound.pulsetable = { use: this.named("pulsetable", { steps: [{ value: 0, add: true, frames: 1 }], continue: true }, name), step: 0 };
    if (pulses && !pulse?.steps.length && this.entries.pulse.length) this.lost(place, "pulse table that goes on from the note before");
    const filterAt = over.filter === undefined ? i.tables.filter?.position : over.filter;
    const filter = filterAt === undefined || filterAt === null ? undefined : this.filterSteps(filterAt, place);
    if (filter) sound.filtertable = { use: this.named("filtertable", filter, name), step: 0 };
    // Two notes can differ in what the instrument does not use.
    for (const [other, known] of this.sounds) if (same(known, sound)) { this.soundKeys.set(key, other); return other; }
    this.sounds.set(name, sound);
    this.soundKeys.set(key, name);
    return name;
  }
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const noteText = (note: number): string => `${NAMES[note % 12]}${Math.floor(note / 12)}`;

// ------------------------------------------------------------------ voices

/** A place in the pulse table of the tracker: the entry, the calls left in it (0: it begins), and the lead of the instrument. */
type PulsePlace = { at: number; left: number; lead: number } | undefined;

interface VoiceState {
  pulse?: PulsePlace;
  instrument: number;
  /** Semitones above C-0 without the transposition of the order list. */
  pitch?: number;
  /** A note is held or released with its gate open to changes. */
  sounding: boolean;
  /** The gate was closed with a rest, so that no change reaches the voice. */
  rested: boolean;
  adsr?: Adsr;
  /** A slide has moved the pitch: SIDSource keeps the distance under a legato note, the tracker glides to the note itself. */
  slid?: boolean;
  /** The note has a vibrato of its own; `wait` is the number of moves until it starts, which rows with a command of their own do not count. */
  vibrates?: boolean;
  wait: number;
  control: number;
  /** Call of the last attack, and when its tables stand still. */
  attack: number;
  settle: { wave: number; pulse: number };
  /** The wave table has left another pitch than that of the note: the pitch of a later row does not reach the voice. */
  fixed: boolean;
  /** The voice has started the filter, and another voice uses it too. */
  filters: boolean;
  /** The slide or vibrato that a row has started. */
  effect?: { kind: "slide" | "vibrato" | "glide"; value: unknown };
}

const runs = (c: Command | undefined): boolean => c?.kind === "slide" || c?.kind === "vibrato" || c?.kind === "portamento";
/** A command that leaves the running slide or vibrato alone. */
const passive = (c: Command | undefined): boolean => c !== undefined && !runs(c) && !(c.kind === "raw" && c.code === 0);

interface FilterState { /** A table that starts in the same row writes over the change. */ void: boolean; driver: number; cutoff: number; resonance: number; type: number; route: number[]; moves: boolean }
interface ChipFilter { at: Map<string, FilterState>; /** More than one voice uses the filter. */ shared: boolean }
const routed = (bits: number): number[] => [1, 2, 3].filter((n) => bits & (1 << (n - 1)));

/** Every start and change of the filter in the order of time. */
function chipFilter(l: Lift, plays: PlayedPattern[][]): ChipFilter {
  const events: { time: number; voice: number; start?: number | null; command?: Extract<Command, { kind: "filter" }> }[] = [];
  plays.forEach((list, n) => {
    let instrument = 1;
    for (const play of list) {
      let time = play.start;
      play.rows.forEach((row, k) => {
        instrument = row.instrument ?? instrument;
        const c = row.commands[0], own = l.instrument(instrument)?.tables.filter;
        if (c?.kind === "table" && c.table === "filter") events.push({ time, voice: n + 1, start: c.ref?.position ?? null });
        else if (row.note.kind === "on" && row.note.restart && own) events.push({ time, voice: n + 1, start: own.position });
        if (c?.kind === "filter") events.push({ time, voice: n + 1, command: c });
        time += play.calls[k]!;
      });
    }
  });
  events.sort((a, b) => a.time - b.time || a.voice - b.voice);
  return { at: l.filterAt(events), shared: new Set(events.map((e) => e.voice)).size > 1 };
}

/** A command for the filter or the volume of the chip. */
function chipChange(l: Lift, c: Extract<Command, { kind: "filter" | "volume" }>, place: string, chip: ChipFilter, channel: number, time: number): SidSourceSetFields {
  if (c.kind === "volume") return { volume: c.value };
  // The tracker has one filter; a change from a voice that does not drive it has to name all of its values.
  const now = chip.at.get(`${channel}:${time}`), all: SidSourceSetFields = now && now.driver !== channel
    ? { cutoff: now.cutoff, resonance: now.resonance, ...(now.type ? { type: now.type as never } : {}), ...(now.route.length ? { route: now.route } : {}) } : {};
  if (now?.void) return {};
  if (now && now.driver !== channel && now.moves) l.lost(place, "filter table that another voice changes");
  if (c.cutoff !== undefined) return { ...all, cutoff: c.cutoff / 2 };
  const route = [1, 2, 3].filter((v) => (c.route as number) & (1 << (v - 1)));
  if (!route.length) l.lost(place, "filter without a voice");
  return { ...all, resonance: c.resonance!, ...(route.length ? { route } : {}) };
}

function voicePart(l: Lift, played: PlayedPattern[], chip: ChipFilter, channel: number, base: number, cycle: boolean, loopPlay: number | undefined): VoicePart {
  const place = `voice ${channel}`;
  const s: VoiceState = { instrument: 1, sounding: false, rested: false, control: 0x11, fixed: false, filters: false, wait: 0, attack: 0, settle: { wave: 0, pulse: 0 } };
  const patterns = new Map<string, Pattern>(), names = new Map<string, string>(), order: OrderItem[] = [];
  const row = base, resting = l.rules.rests.pitch !== "none";
  const flat = played.flatMap((play, n) => play.rows.map((r, k) => ({ r, n, k })));
  let index = 0, loopTo: number | undefined;
  /** Does a row change the voice before its next note? Then it has to stay open after a release. */
  const changesLater = (from: number): boolean => {
    for (let k = from; k < flat.length; k++) {
      const { r } = flat[k]!, c = r.commands[0];
      if (r.note.kind === "on" && r.note.restart) return false;
      if (r.note.kind === "on" || r.note.kind === "gate-on" || (c && c.kind !== "tempo" && c.kind !== "raw")) return true;
    }
    return false;
  };
  /** The call in which a glide of so many moves arrives, when the first call of each row stands still. */
  const glide = (from: number, moves: number): number => {
    let calls = 0;
    for (let k = from; ; k++) {
      const at = flat[k], row = at && (k === from || at.r.commands[0]?.kind === "portamento") ? played[at.n]!.calls[at.k]! : Infinity;
      if (moves <= row - 1) return calls + moves;
      moves -= row - 1;
      calls += row;
    }
  };
  /** A transposed note below or above the range moves by octaves. */
  const inRange = (pitch: number, by: number): number => {
    let note = pitch;
    while (note + by < 0) note += 12;
    while (note + by > TOP) note -= 12;
    if (note !== pitch) l.lost(place, "note outside the range");
    return note;
  };
  /** The highest note from now on until the next attack: the tables have to hold it. */
  const highest = (now: number, from: number): number => {
    let high = now, id = s.instrument;
    for (let k = from + 1; k < flat.length; k++) {
      const { r, n } = flat[k]!;
      id = r.instrument ?? id;
      if (r.note.kind !== "on") continue;
      if (r.note.restart && l.instrument(id)?.restart?.gateOff) break;
      high = Math.max(high, Math.min(TOP, Math.max(0, r.note.pitch + played[n]!.transpose)));
    }
    return high;
  };
  const byEvent = l.rules.pulse?.pause === "event", lastRow = (k: number): boolean => flat[k]!.k === played[flat[k]!.n]!.rows.length - 1;
  /** Does a pattern end before the next note? */
  const pausesLater = (from: number): boolean => { for (let k = from; k < flat.length; k++) { const { r } = flat[k]!; if (r.note.kind === "on" && r.note.restart) return false; if (lastRow(k)) return true; } return false; };
  const nextAttack = (from: number): number => { let calls = 0; for (let k = from; k < flat.length; k++) { const { r, n, k: q } = flat[k]!; if (r.note.kind === "on" && r.note.restart) return calls; calls += played[n]!.calls[q]!; } return calls; };

  played.forEach((play, n) => {
    if (n === loopPlay) loopTo = order.length;
    const entries: (Entry & { at: number; calls: number })[] = [];
    let at = 0;
    play.rows.forEach((r: Row, k) => {
      const calls = play.calls[k]!, c = r.commands[0], trans = play.transpose;
      if (r.instrument !== undefined) s.instrument = r.instrument;
      const i = l.instrument(s.instrument);
      const set: SidSourceSetFields = {}, later: SidSourceSetFields = {};
      const attack = r.note.kind === "on" && r.note.restart && i !== undefined;
      const legatoStart = attack && !i!.restart?.gateOff && s.sounding;
      let entry: Entry;
      const sounds = (): number => (s.pitch ?? 48) + trans;
      const slideOf = (x: Extract<Command, { kind: "slide" }>): number => {
        const units = x.rate ? unitsOf(x.rate, Math.min(93, sounds())) * (x.direction === "up" ? 1 : -1) : 0;
        // A player that leaves out one call of each row moves (row - 1) / row as fast.
        const mean = resting ? units * (calls - 1) / calls : units;
        if (units) l.lost(place, resting ? "slide without the rest of each row" : "slide that starts one call late", calls);
        return Math.round(mean) || Math.sign(mean);
      };
      const waveAt = (x: Command): number | null => (x as { ref: { position: number } | null }).ref?.position ?? null;

      if (attack) {
        s.pitch = inRange((r.note as { pitch: number }).pitch, trans);
        const before = { adsr: s.adsr, slide: s.effect?.kind === "slide" || s.effect?.kind === "glide", vibrato: s.vibrates };
        const over: Override = {};
        s.adsr = i!.envelope;
        s.effect = undefined;
        switch (c?.kind) {
          case "envelope": s.adsr = over.adsr = [c.attack ?? i!.envelope[0], c.decay ?? i!.envelope[1], c.sustain ?? i!.envelope[2], c.release ?? i!.envelope[3]]; break;
          case "waveform": over.control = c.value; break;
          case "table": if (c.table === "wave" || c.table === "pulse" || c.table === "filter") over[c.table] = waveAt(c); break;
          case "slide": { const add = slideOf(c); over.vibrato = false; if (add) { over.slide = add; s.effect = { kind: "slide", value: add }; } break; }
          case "vibrato": {
            const v = c.shape ? l.vibrato(c.shape, 1, sounds(), row, place) : undefined;
            over.vibrato = v ?? false;
            s.effect = { kind: "vibrato", value: v ?? false };
            break;
          }
          // The chip changes one call after the gate opens: a held note of its own.
          case "filter": case "volume": Object.assign(later, chipChange(l, c, place, chip, channel, play.start + at)); if (chip.shared && c.kind === "filter") s.filters = true; break;
          case undefined: case "tempo": case "raw": break;
          default: l.lost(place, `${c!.kind} command on a note`);
        }
        const lead = previousLead(l, flat, index, i!);
        // The tables of the tracker go on until the attack; those of SIDSource stand from the restart on.
        if (s.sounding && !legatoStart && lead) for (const kind of ["wave", "pulse"] as const) {
          if (s.attack + s.settle[kind] > play.start + at - lead) l.lost(place, `${kind} table that stands in the hard restart`, lead);
        }
        const name = l.sound(s.instrument, over, row, highest(sounds(), index), lead, s.control);
        s.control = l.lastControl(i!, over, over.control ?? l.firstControl(i!, s.control));
        s.attack = play.start + at;
        s.settle = l.settles(i!, over);
        s.fixed = l.pitchEnd(i!, over).fixed;
        if (chip.shared && (over.filter || (over.filter === undefined && i!.tables.filter))) s.filters = true;
        if (legatoStart) {
          const sound = l.sounds.get(name)!;
          entry = { kind: "legato", length: 0, pitch: s.pitch + MIDI_C0, change: {
            ...(same(before.adsr, s.adsr) ? {} : { adsr: s.adsr as never }), wavetable: sound.wavetable as never,
            // A table that the instrument does not name goes on.
            ...(over.pulse || (over.pulse === undefined && i!.tables.pulse) ? { pulsetable: sound.pulsetable as never } : {}), ...(sound.filtertable ? { filtertable: sound.filtertable as never } : {}),
            ...(before.slide && !sound.slide ? { slide: false as const } : {}), ...(sound.slide ? { slide: sound.slide as never } : {}),
            ...(sound.vibrato ? { vibrato: sound.vibrato as never } : before.vibrato ? { vibrato: false as const } : {}),
          } };
          if (!over.pulse && Number.isFinite(s.settle.pulse) === false && !i!.tables.pulse) l.lost(place, "pulse table that rests in the first call of a note without attack");
          l.unused(name);
        } else { entry = { kind: "attack", length: 0, pitch: s.pitch + MIDI_C0, sound: name }; l.attacked.add(name); }
        s.vibrates = over.vibrato === undefined ? i!.vibrato.shape !== null && i!.vibrato.delay !== null : over.vibrato !== false;
        s.sounding = true;
        s.rested = false;
        s.slid = over.slide !== undefined;
        const settled = l.pitchEnd(i!, over).calls;
        s.wait = (i!.vibrato.delay ?? 0) + (Number.isFinite(settled) ? Math.max(1, settled) : 1) - (runs(c) ? 0 : calls - (resting ? 1 : 0));
      } else {
        const own = ((): Vibrato | false => {
          const shape = i?.vibrato.shape;
          const left = Math.max(0, s.wait);
          return shape && i!.vibrato.delay !== null && !s.fixed ? l.vibrato(shape, resting ? left + Math.floor(left / (calls - 1)) : left, sounds(), row, place) ?? false : false;
        })();
        // the slide or vibrato of the rows before ends, unless the row goes on with it
        let next: VoiceState["effect"] = passive(c) ? s.effect : undefined;
        if (c?.kind === "slide") { const add = slideOf(c); next = { kind: "slide", value: add || false }; }
        else if (c?.kind === "vibrato") next = { kind: "vibrato", value: c.shape ? l.vibrato(c.shape, 0, sounds(), row, place) ?? false : false };
        else if (c?.kind === "portamento") {
          next = { kind: "glide", value: c.rate === "immediate" ? 0 : c.rate };
          if (s.slid && r.note.kind !== "on") l.lost(place, "glide or legato note after a slide");
        }
        if (!same(next, s.effect)) {
          if (s.effect?.kind === "slide" && next?.kind !== "slide") set.slide = false;
          if (next?.kind === "slide") set.slide = next.value === false ? false : { add: next.value as number, wrap: true };
          if (next?.kind === "vibrato") set.vibrato = next.value as never;
          else if (next && own) set.vibrato = false;
          else if (!next && (own || s.effect?.kind === "vibrato")) set.vibrato = own as never;
          if (s.effect?.kind === "glide" && next?.kind !== "glide" && next?.kind !== "slide") set.slide = false;
          s.effect = next;
        }
        if (next?.kind === "slide" && next.value) s.slid = true;
        if (!runs(c)) s.wait -= calls - (resting ? 1 : 0);
        if (!resting && c?.kind === "vibrato") l.lost(place, "vibrato that starts one call late", calls);
        if (c) switch (c.kind) {
          case "envelope": {
            const now = s.adsr ?? i?.envelope ?? [0, 0, 0, 0];
            set.adsr = s.adsr = [c.attack ?? now[0], c.decay ?? now[1], c.sustain ?? now[2], c.release ?? now[3]];
            break;
          }
          case "waveform": {
            if (i && Number.isFinite(s.settle.wave) === false) l.lost(place, "waveform under a running wavetable");
            const x = controlStep(s.control = c.value) as Record<string, never>;
            if (String(x.wave).startsWith("noise+")) { x.wave = "noise" as never; l.lost(place, "noise with a second waveform"); } Object.assign(set, { wave: x.wave, test: !!x.test, ring: !!x.ring, sync: !!x.sync }); break; }
          case "table":
            if (c.table !== "wave" && c.table !== "pulse" && c.table !== "filter") { l.lost(place, `${c.table} table command`); break; }
            set[`${c.table}table` as "wavetable"] = { use: l.rowTable(c.table, waveAt(c), s.control, highest(sounds(), index), row, row - (i?.gateLead ?? 0), place)!, step: 0 };
            if (c.table !== "filter") s.settle[c.table] = Infinity;
            break;
          case "filter": case "volume": Object.assign(set, chipChange(l, c, place, chip, channel, play.start + at)); if (chip.shared && c.kind === "filter") s.filters = true; break;
          case "slide": case "vibrato": case "portamento": case "tempo": case "raw": break;
          default: l.lost(place, `${c.kind} command`);
        }
        if (r.note.kind === "on") {
          // a new pitch without an attack
          const to = inRange(r.note.pitch, trans), from = s.pitch ?? to, distance = Math.abs(register(to + trans) - register(from + trans));
          s.pitch = to;
          if (s.fixed) { set.wavetable = { use: l.noteWave(s.control), step: 0 }; s.fixed = false; }
          if (s.slid) l.lost(place, "glide or legato note after a slide");
          entry = { kind: "legato", length: 0, pitch: s.pitch + MIDI_C0 };
          if (c?.kind === "portamento") {
            if (c.rate === "immediate") { if (l.rules.rests.pitch === "first") entry.portamento = l.p.callsPerFrame === 1 ? 1 : { add: Math.max(1, distance) }; }
            else {
              const units = Math.max(1, unitsOf(c.rate, Math.min(93, from + trans)));
              // With a rest in each later row the pitch arrives later.
              if (!resting) l.lost(place, "glide that starts one call late");
              const moves = Math.ceil(distance / units), arrive = resting ? glide(index, moves) : moves;
              const add = Math.max(1, arrive > moves ? Math.ceil(distance / arrive) : units);
              if (arrive > moves) l.lost(place, "portamento without the rest of each row", arrive);
              if (distance / add <= 255) entry.portamento = { add }; else { entry.portamento = 255; l.lost(place, "portamento of more than 255 calls"); }
            }
          }
        } else if (r.note.kind === "off") {
          const now = play.start + at, until = nextAttack(index);
          const moving = (until > 0) && (s.attack + Math.max(s.settle.wave, s.settle.pulse) > now) && s.sounding;
          if (s.sounding && ((moving && !l.rules.say?.tablesEnd) || s.filters || changesLater(index + 1) || (l.rules.pulse?.pause && l.pulseMoves(s.pulse) && pausesLater(index)) || Object.keys(set).length)) { set.gate = false; entry = { kind: "tie", length: 0 }; }
          else { entry = { kind: "rest", length: 0 }; s.rested = true; }
        } else {
          if (r.note.kind === "gate-on") { if (s.sounding && !s.rested) set.gate = true; else l.lost(place, "gate on without a note"); }
          entry = { kind: s.rested || !s.sounding ? "rest" : "tie", length: 0 };
        }
        if (Object.keys(set).length) {
          if (entry.kind === "rest") l.lost(place, s.sounding ? "command after a rest" : "command before the first note");
          else if (entry.kind === "legato" && !s.sounding) l.lost(place, "command before the first note");
          else entry.change = set;
        }
        if (entry.kind === "legato" && !s.sounding) { entry.kind = "attack"; entry.sound = l.sound(s.instrument, {}, row, sounds(), i?.gateLead ?? 0, s.control); delete entry.change; s.sounding = true; }
      }

      // A release that leaves the tables running comes `gateLead` calls before its row.
      const lead = entry.change?.gate === false && l.rules.release === "lead" ? i?.gateLead ?? 0 : 0;
      const before = last(entries);
      if (lead && before && before.calls > lead) { before.calls -= lead; entries.push({ ...entry, at: at - lead, calls: calls + lead }); }
      else {
        if (lead) l.lost(place, "release in its row and not before it", lead);
        const split = Object.keys(later).length && calls > 1 ? l.rules.starts.filter : 0;
        entries.push({ ...entry, at, calls: split || calls });
        if (split) entries.push({ kind: "tie", length: 0, change: later, at: at + split, calls: calls - split });
      }
      if (l.rules.pulse) {
        const own = c?.kind === "table" && c.table === "pulse" ? waveAt(c) : attack ? i!.tables.pulse?.position : undefined;
        if (own !== undefined) s.pulse = l.pulsePlace(own, i?.gateLead ?? 0);
        const pauses = l.rules.pulse.pause !== undefined && !attack && k === play.rows.length - 1 && calls > (i?.gateLead ?? 0) && (i?.gateLead ?? 0) > 0, moves = pauses && l.pulseMoves(s.pulse), key = `${channel}:${play.pattern}`;
        if (moves) l.rules.paused?.add(key);
        if (pauses && (byEvent ? l.rules.paused?.has(key) : moves)) {
          let e = last(entries)!;
          // The release came before its row: the pause has an entry of its own.
          if (e.at < at) { const calls_ = e.at + e.calls - at; e.calls -= calls_; e = { kind: "tie", length: 0, at, calls: calls_ }; entries.push(e); }
          if (e.kind === "rest") { if (moves) l.lost(place, "pulse table that pauses after a rest"); }
          else e.change = { ...e.change, pulsetable: byEvent ? "pause" : { use: l.pulseTail(s.pulse!, place), step: 0 } } as never;
        }
        for (let call = attack ? 1 : 0; call < calls; call++) if (!(call === 0 && pauses) && (!l.rules.pulse.rowPause || call !== calls - (s.pulse?.lead ?? 0))) s.pulse = l.pulseMove(s.pulse);
      }
      at += calls;
      index++;
    });
    // Beats: rows of a quarter beat under an alternating grid, else calls of the row that most of the song has.
    const starts = play.calls.reduce((list, x) => [...list, last(list)! + x], [0]);
    const beat = (call: number): number => {
      if (!cycle) return call / base / 4;
      let k = 0;
      while (k < play.calls.length - 1 && starts[k + 1]! <= call) k++;
      return (k + (call - starts[k]!) / play.calls[k]!) / 4;
    };
    const list = entries.map(({ at: from, calls, ...e }): Entry => ({ ...e, length: beat(from + calls) - beat(from) }));
    const key = stable(list);
    let name = names.get(key);
    if (!name) {
      const stem = `p${play.pattern}`;
      name = stem;
      for (let x = 2; patterns.has(name); x++) name = `${stem}_${String.fromCharCode(96 + Math.min(x, 26))}${x > 26 ? x : ""}`;
      names.set(key, name);
      patterns.set(name, { entries: list });
    }
    order.push({ pattern: name, transpose: play.transpose, count: 1 });
  });
  return {
    id: channel, name: `Voice${channel}`, waveform: "pulse", adsr: [2, 2, 10, 3], order, patterns,
    ...(loopPlay === undefined ? { once: true } : loopTo ? { loopTo } : {}),
  } as unknown as VoicePart;
}

/** The gate timer that counts before a note is that of the instrument which sounds then. */
function previousLead(l: Lift, flat: { r: Row }[], index: number, own: TrackerInstrument): number {
  if (l.p.rules.gateLeadFrom === "next") return own.gateLead;
  for (let k = index - 1; k >= 0; k--) { const id = flat[k]!.r.instrument; if (id !== undefined) return l.instrument(id)?.gateLead ?? own.gateLead; }
  return own.gateLead;
}

/** The tuning of a player with a pitch table of its own, in whole cents. */
function tuned(pitches?: { first: number; values: readonly number[] }): Pick<Meaning, "tuning"> {
  const cents = (pitches?.values ?? []).map((value, k) => [value, k + pitches!.first] as const).filter(([value, note]) => value > 0 && note >= 24 && note < 84)
    .map(([value, note]) => 1200 * Math.log2(value / register(note))).sort((a, b) => a - b);
  const middle = Math.round(cents[cents.length >> 1] ?? 0);
  return middle ? { tuning: { cents: middle, registers: [] } } : {};
}

/** PROTOTYPE (audit/lang): the distance of the row reading from the row that most notes of the song use. */
function commonLead(p: TrackerProject): number {
  const count = new Map<number, number>(), leads = new Map(p.instruments.map((i) => [i.id, i.gateLead]));
  for (const x of p.patterns) { let now = 1; for (const row of x.rows) { now = row.instrument ?? now; if (row.note.kind === "on") { const lead = leads.get(now) ?? 2; count.set(lead, (count.get(lead) ?? 0) + 1); } } }
  return [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 2;
}

/** A tracker song in SIDSource's terms. The first subtune; further ones are a loss. */
export function lift(p: TrackerProject, given: TimingRules, pitches?: { first: number; values: readonly number[] }): Meaning {
  // PROTOTYPE (audit/lang): with `tempo.rest` in the text, tables, vibrato, slides and glides count only the calls that move.
  const rest = given.say?.rest && (given.rests.pulse !== "none" || given.rests.pitch !== "none")
    ? { ...(given.rests.pitch === "none" ? {} : { pitch: given.say.rest.pitch ?? 0 }), ...(given.rests.pulse === "none" || given.say.pitchOnly ? {} : { pulse: given.say.rest.pulse ?? commonLead(p) }) } : undefined;
  const rules: TimingRules = rest ? { ...given, rests: { pulse: given.say?.pitchOnly ? given.rests.pulse : "none", pitch: "none" } } : { ...given };
  // PROTOTYPE (audit/pulse-pause): an event stands in every play of a pattern, also where no table runs; the first pass finds the patterns.
  if (given.rests.pulse !== "none" && given.pulse) {
    if (given.pulse.rowPause) rules.rests = { ...rules.rests, pulse: "none" };
    if (given.pulse.pause === "event" && !given.paused) { const paused = new Set<string>(); lift(p, { ...given, paused }, pitches); return lift(p, { ...given, paused }, pitches); }
  } else if (given.pulse) rules.pulse = undefined;
  const l = new Lift(p, rules);
  const subtune = p.subtunes[0]!;
  if (p.subtunes.length > 1) addLoss(l.losses, "songs", "further subtunes", p.subtunes.length - 1);
  if (p.sids > 1) addLoss(l.losses, "sids", "second SID", 1);
  const channels = subtune.channels.slice(0, 3);
  const { voices, drift } = playRows(subtune, new Map(p.patterns.map((x) => [x.id, x])), channels.length);
  if (drift) addLoss(l.losses, "tempo", "tempo of the second pass differs");
  // tempo: one length for all rows, two that alternate, or the most frequent length with lengths of their own for the others
  const all = voices.flatMap((v) => v.plays.flatMap((x) => x.calls));
  const count = new Map<number, number>();
  for (const calls of all) count.set(calls, (count.get(calls) ?? 0) + 1);
  const pair = voices[0]!.plays.flatMap((x) => x.calls).slice(0, 2);
  const cycle = count.size === 2 && pair[0] !== pair[1] && voices.every((v) => v.plays.every((x) => x.calls.length % 2 === 0 && x.calls.every((d, k) => d === pair[k % 2])));
  const base = cycle ? Math.round((pair[0]! + pair[1]!) / 2) : [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
  const speed = p.callsPerFrame;
  const grid = (cycle ? pair : [base]).map((calls) => calls / speed);
  if (grid.some((x) => !Number.isInteger(x))) addLoss(l.losses, "tempo", "rows that are no whole number of frames");
  const chip = chipFilter(l, voices.map((v) => v.plays));
  const parts = voices.map((v, n) => voicePart(l, v.plays, chip, n + 1, base, cycle, v.loop));
  for (const name of l.onlyChanges) if (!l.attacked.has(name)) l.sounds.delete(name);
  return {
    title: p.texts.title.text.trim() || "Untitled",
    ...(p.texts.author.text.trim() ? { author: p.texts.author.text.trim() } : {}),
    ...(p.texts.copyright.text.trim() ? { copyright: p.texts.copyright.text.trim() } : {}),
    ...tuned(pitches), mode: p.clock ?? "PAL", speed, tempo: { frames: grid.map((x) => Math.max(1, Math.round(x))), row: 0.25, ...(rest && Math.min(...grid) >= 2 ? { rest: { ...rest, ...(rest.pulse === undefined ? {} : { pulse: Math.min(rest.pulse, Math.min(...grid) * speed - 1) }) } } : {}) },
    sids: [{ id: "sid1", address: 0xd400, volume: 15 }] as Meaning["sids"],
    player: { softStart: false, idleWrites: true } as NonNullable<Meaning["player"]>,
    globalFx: {}, instruments: l.sounds, tables: l.tables, voices: parts, songs: [{}], losses: l.losses,
  };
}

