// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// lift: a tracker project as a Meaning. What the tracker's player does is said in the terms of "When things happen"
// (data/sound/sidsource.md); what these terms cannot say is a loss with its place and number.

import type { SidSourceSetFields } from "../../sidsource.js";
import type { Adsr } from "../program/model.js";
import type { Command, FilterEntry, Instrument as TrackerInstrument, PulseEntry, Rate, Row, TrackerProject, TypedEntry, VibratoShape } from "../project/model.js";
import { playRows, type PlayedPattern, type PlayedVoice } from "./rows.js";
import { addLoss, emptyTables, type Entry, type Loss, type Meaning, type OrderItem, type Pattern, type Sound, type TableKind, type Vibrato, type VoicePart } from "./meaning.js";
import { stable } from "./canonical.js";
import { controlStep, differs, TextVoice, TrackerVoice, type Call, type PulseTable, type RowMove, type WaveSource } from "./pitch.js";
import type { TimingRules } from "./rules.js";

const FRAME_RATE = { PAL: 985248 / 19656, NTSC: 1022727 / 17095 };
/** Semitones above C-0 of the highest note whose frequency fits the register on PAL. */
const TOP = 94;
const MIDI_C0 = 12;
/** More steps than this spell a sweep out; then it gets its mean speed. */
const SPELLED_STEPS = 8;
/** Or so many for a note that ends within a sweep which would take more. */
const CUT_STEPS = 128;
/** Steps of a loop of sweeps that is written out until its cycle fits the rows. */
const LOOP_STEPS = 16;

export const register = (note: number, clock = 985248): number => Math.min(65535, Math.round(440 * 2 ** ((note - 57) / 12) * 2 ** 24 / clock));
const typed = (entry: TypedEntry | { kind: "raw"; meaning: TypedEntry }): TypedEntry => entry.kind === "raw" ? entry.meaning : entry;
const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b);
const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;

type WaveStep = Record<string, unknown> & { frames: number };
type RegisterStep = { value: number; add: boolean; frames: number; resonance?: number; type?: number; route?: number[] };
/** What a row does to the pitch in each call, in register units. */
type Movement = { kind: "hold"; /** A vibrato command without a shape: the counter of the vibrato goes on. */ counts?: boolean } | { kind: "slide"; add: number } | { kind: "glide"; add: number; moves: number } | { kind: "way"; /** A portamento in a table that ends at its note. */ } | { kind: "vibrato"; add: number; calls: number; /** It waits for the delay of the instrument. */ own?: boolean };
/** Where the vibrato of the player stands: its counter, whose lowest bit is the direction, and the calls that it still waits. */
interface Phase { time: number; delay: number }
const MOVE_STEPS = 48;
const WOVEN_STEPS = 64;
const WRAP_STEPS = 250;
const MAX_RETURNS = 24;
/** The movement of one call. */
function stepOf(fx: Movement, p: Phase): number {
  if (fx.kind === "hold" && !fx.counts) return 0;
  if (fx.kind === "slide" || fx.kind === "glide") return fx.add;
  if (fx.kind === "vibrato" && fx.own && p.delay) { p.delay--; return 0; }
  const turn = p.time < 128 && p.time > (fx.kind === "vibrato" ? fx.calls - 2 : 0);
  p.time = ((turn ? 255 - p.time : p.time) + 2) & 255;
  return fx.kind !== "vibrato" ? 0 : p.time & 1 ? -fx.add : fx.add;
}

const PULSE_REST = "pulse sweep without the rest of each row";
/** The loss of a pitch beside a wave table that the text does not play as the tracker does. */
const WAIT = "movement in the wait of a wavetable";
interface PulsePart { set?: number; add: number; calls: number }
interface PulsePlace { at: number; left: number; }
/** What a pulse table has done while that of SIDSource stood still: the width that it has set, and what it has added then. */
interface PulseMoved { set?: number; add: number }
interface Steps<S> { steps: S[]; loop?: number }

/** What a row changes about the instrument of its note. */
interface Override { /** The calls of the row of the note, whose rests stand in the table of the note. */ calls?: number; adsr?: Adsr; control?: number; wave?: number | null; pulse?: number | null; filter?: number | null; vibrato?: Vibrato | false; /** Where the pulse table of the note before goes on. */ pulseOn?: PulsePlace; /** What that table has done while the one of SIDSource stood still. */ width?: PulseMoved; /** Calls of the first wait of the wave table that the note before has already counted. */ waited?: number; /** The note is so long that its vibrato needs the exact period. */ long?: boolean; /** How far a note follows a pulse table that stands still in each row. */ reach?: PulseReach; chip?: FilterStart }

/** The call in which the last sweep of a pulse table that a note hears would end, and the call of an extra rest before it. */
interface PulseReach { until: number; extra?: number; /** The length of its rows, when that of most rows is another. */ row?: number; /** Its rests, when its rows have several lengths. */ rests?: number[] }

const restsIn = (call: number, row: number, rest: number, { extra, rests }: Omit<PulseReach, "until"> = {}): boolean => rests ? rests.includes(call) : call % row === rest % row || call === extra;

class Lift {
  readonly losses: Loss[] = [];
  readonly tables = emptyTables();
  readonly sounds = new Map<string, Sound>();
  private readonly soundKeys = new Map<string, string>();
  private readonly tableKeys = new Map<string, string>();
  private readonly instruments: Map<number, TrackerInstrument>;
  private readonly entries: Record<"wave" | "pulse" | "filter", TypedEntry[]>;
  private readonly fps: number;
  /** Every width of the song is a multiple of 16, and the player writes the high byte of the width to both registers. */
  private readonly widthByte: boolean;

  constructor(readonly p: TrackerProject, readonly rules: TimingRules, private readonly pitches: { first: number; values: readonly number[] } | undefined, readonly perFrame: number) {
    this.instruments = new Map(p.instruments.map((i) => [i.id, i]));
    const table = (kind: string): TypedEntry[] => p.tables.find((t) => t.kind === kind)?.entries.map(typed) ?? [];
    this.entries = { wave: table("wave"), pulse: table("pulse"), filter: table("filter") };
    this.fps = FRAME_RATE[p.clock ?? "PAL"] * p.callsPerFrame;
    this.widthByte = rules.widthByte && (this.entries.pulse as PulseEntry[]).every((e) => !((e.set ?? 0) & 15) && !((e.add ?? 0) & 15));
    this.widthsGoOn = this.entries.pulse.length > 0 && p.instruments.some((i) => !this.setsWidth(i.tables.pulse?.position) && this.hearsPulse(i, {}, 0, []));
  }

  /** The frequency register of a note in the tracker. */
  pitch(note: number): number { return this.pitches?.values[note - this.pitches.first] ?? register(note, this.rules.clock); }
  /** The score uses the clock of its SID when it turns a note into a register. */
  textPitch(note: number): number {
    const clock = this.p.clock === "NTSC" ? 1022727 : 985248;
    const tuned = note >= 24 && note < 84 ? this.pitches?.values[note - this.pitches.first] : undefined;
    return tuned || register(note, clock);
  }
  /** Register units for each call at a note. */
  unitsOf(rate: Rate, note: number): number { return rate.unit === "register" ? rate.value : rate.unit === "semitone" ? (this.pitch(note + 1) - this.pitch(note)) >> rate.shift : 0; }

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
  private waveSteps(from: number, control: number, high: number, place: string, open = true, note?: number, waited = 0, tracker = false): Steps<WaveStep> & { /** The pitch of the last step, which that step does not name. */ ending?: string } {
    let sounds = note;
    const shapeOf = (c: number): Record<string, unknown> => controlStep(open ? c : c & 0xfe);
    const steps: WaveStep[] = [], seen = new Map<string, number>();
    const push = (step: WaveStep): void => { steps.push(step); };
    let at = this.follow("wave", from), loop: number | undefined;
    while (at !== null && steps.length < 250) {
      const key = `${at}:${control}:${waited}`;
      if (seen.has(key)) { loop = seen.get(key); break; }
      seen.set(key, steps.length);
      const entry = this.entries.wave[at]!;
      if (entry.kind === "wave") {
        if (entry.control !== null) control = entry.control;
        const wait = Math.max(0, entry.wait - waited);
        waited = 0;
        const shape = entry.control === null ? { ...shapeOf(control), kept: true } : shapeOf(control);
        if (entry.pitch === "hold" || entry.pitch === "chord") push({ ...shape, note: "hold", frames: wait + 1 });
        else {
          if (wait) push({ ...shape, note: "hold", frames: wait });
          let pitch: Record<string, unknown>;
          if ("rel" in entry.pitch) {
            let by = entry.pitch.rel;
            // A table can lift a note above the highest pitch; the player's pitch table ends there.
            const own = note !== undefined && high + by > TOP && note + by <= TOP;
            while (!own && high + by > TOP) by -= 12;
            if (own || by !== entry.pitch.rel) this.lost(place, "wavetable pitch above the highest note");
            // A note that goes on to a higher one names the register, which the higher one does not move out of the range.
            pitch = own ? { reg: this.pitch(note + by) } : note !== undefined && note + by === TOP ? { reg: this.pitch(TOP) } : { note: `${by < 0 ? "-" : "+"}${Math.abs(by)}` };
            if (note !== undefined) sounds = note + by;
          } else {
            const note = sounds = "abs" in entry.pitch ? entry.pitch.abs : 0;
            pitch = note > TOP ? { reg: register(note) } : { note: noteText(note) };
          }
          push({ ...shape, ...pitch, frames: 1 });
        }
      } else if (entry.kind === "command") {
        const c = entry.command, shape = c.kind === "waveform" ? shapeOf(control = c.value) : { ...shapeOf(control), kept: true };
        // A slide without a speed moves nothing, and no movement of the row acts in its call either.
        if (c.kind === "slide" && (!c.rate || c.rate.unit === "register" || sounds !== undefined)) push({ ...shape, add: c.rate ? (c.direction === "up" ? 1 : -1) * this.unitsOf(c.rate, Math.min(93, sounds ?? 0)) : 0, frames: 1 });
        else { if (c.kind !== "waveform") this.lost(place, `${c.kind} command in a wavetable`); push({ ...shape, note: "hold", frames: 1 }); }
      }
      at = this.follow("wave", at + 1);
    }
    // The tracker model needs to see every explicit write, even if adjacent entries write the same value.
    if (tracker) return { steps, ...(loop === undefined ? {} : { loop }) };
    // Equal neighbours are one step, except where the loop begins.
    for (let k = steps.length - 1; k > 0; k--) {
      const step = steps[k]!, before = steps[k - 1]!;
      if (k === loop || before.frames + step.frames > 255 || !same({ ...before, frames: 0 }, { ...step, frames: 0 })) continue;
      steps.splice(k - 1, 2, { ...before, frames: before.frames + step.frames });
      if (loop !== undefined && loop >= k) loop--;
    }
    // A loop over one unchanging step is a held step.
    let ending: string | undefined;
    if (loop !== undefined && loop === steps.length - 1 && steps[loop]!.add === undefined) loop = undefined;
    if (loop === undefined && last(steps)?.add !== undefined) { const { add: _add, ...shape } = last(steps)!; steps.push({ ...shape, note: "hold", frames: 1 }); }
    const held = last(steps);
    if (loop === undefined && held) {
      held.frames = 1;
      // The last step holds: without a pitch of its own, slides and vibrato act on it.
      if (held.note === "+0" || (held.note === "hold" && steps.slice(0, -1).every((s) => s.note === "hold" || s.note === "+0"))) { ending = String(held.note); delete held.note; }
    }
    return { ...(ending === undefined ? {} : { ending }), steps, ...(loop === undefined ? {} : { loop }) };
  }

  /** The entries of a pulse table from a position on; the first one can have some calls left. */
  private pulseParts(from: number, part: number): { parts: PulsePart[]; loop?: number } {
    const parts: PulsePart[] = [], seen = new Map<number, number>();
    let at = this.follow("pulse", from), loop: number | undefined;
    const exact = (width: number): number => this.widthByte ? width + width / 256 : width;
    if (part && at !== null) { parts.push({ add: exact((this.entries.pulse[at] as PulseEntry).add ?? 0), calls: part }); at = this.follow("pulse", at + 1); }
    while (at !== null) {
      if (seen.has(at)) { loop = seen.get(at); break; }
      seen.set(at, parts.length);
      const e = this.entries.pulse[at] as PulseEntry;
      // A sweep of 0 calls counts through the whole byte.
      if (e.set !== undefined) parts.push({ set: Math.min(4094, Math.floor(exact(e.set))), add: 0, calls: 1 });
      else parts.push({ add: exact(e.add ?? 0), calls: e.calls || 256 });
      at = this.follow("pulse", at + 1);
    }
    return { parts, ...(loop === undefined ? {} : { loop }) };
  }

  /** How far a note of so many calls follows a pulse table whose rests take too many steps to be said to the end. Its rows last `row` calls, most rows of the song `base`. */
  pulseReach(at: PulsePlace, base: number, row: number, lead: number, calls: number, extra: number | undefined, rests: number[] | undefined): PulseReach | undefined {
    const { parts, loop } = this.pulseParts(at.at, at.left), rest = row - lead;
    if (!parts.some((x) => x.add)) return undefined;
    const more: Omit<PulseReach, "until"> = rests ? { rests } : { ...(extra !== undefined && extra > 0 && extra < calls ? { extra } : {}), ...(row === base ? {} : { row }) };
    if (!Object.keys(more).length && this.spelledSweep(parts, loop, row, rest)) return undefined;
    for (let call = 1, k = 0, left = parts[0]!.calls; ; call++) {
      if (restsIn(call, row, rest, more) || --left) continue;
      if (call >= calls) return { until: call, ...more };
      if (++k === parts.length) { if (loop === undefined) return { until: Infinity, ...more }; k = loop; }
      left = parts[k]!.calls;
    }
  }

  /**
   * A pulse table from a position on, in calls after the attack. With rests, `row` is the length of a row and `rest` the
   * call of the row that stands still: the ends of the sweeps keep their calls and their values, and the speed between them is even.
   */
  private pulseSteps(from: number, row: number, rest: number, place: string, late = this.rules.starts.pulse, part = 0, reach?: PulseReach): Steps<RegisterStep> & { wrap?: boolean; sets: boolean } {
    if (reach?.row) { rest += reach.row - row; row = reach.row; }
    const { parts, loop: round } = this.pulseParts(from, part);
    let loop = round;
    // A loop that does not return to its first width passes the end of the range some time.
    const drifts = loop !== undefined && !parts.slice(loop).some((x) => x.set !== undefined) && parts.slice(loop).reduce((n, x) => n + x.add * x.calls, 0) !== 0;
    const still = loop !== undefined && parts.slice(loop).every((x) => x.set === undefined && !x.add);
    if (still) loop = undefined;
    const sets = parts[0]?.set !== undefined;
    const resting = this.rules.rests.pulse !== "none" && parts.some((x) => x.add);
    const cycle = loop === undefined ? [] : parts.slice(loop);
    const length = cycle.reduce((n, x) => n + x.calls, 0);
    // The cycle repeats with the rows after `rounds` rounds.
    let rounds = 1, unfit = false;
    if (resting && loop !== undefined && cycle.some((x) => x.add)) {
      rounds = (row - 1) / gcd(length, row - 1);
      if (rounds * cycle.length > LOOP_STEPS) { unfit = true; rounds = 1; }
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
      // A movement that goes on from the width of the note before can pass the end of the range at any place.
      else if (add) wrap = true;
      for (let left = frames; left > 0; left -= 255) steps.push({ value: Math.round(add / frames * 256) / 256, add: true, frames: Math.min(255, left) });
    }
    // A short sweep can say its rests: some calls of movement, one call without.
    if (resting) {
      const spelled = this.spelledSweep(parts, loop, row, rest, reach);
      if (spelled) return { ...this.late(spelled.steps, late, spelled.loop), ...(wrap ? { wrap } : {}), sets };
      if (unfit) this.lost(place, "pulse loop whose cycle does not fit the rows");
      this.lost(place, PULSE_REST);
    }
    const start = loop === undefined ? undefined : begins[head.length]!;
    return { ...this.late(steps, late, start), ...(wrap ? { wrap } : {}), sets };
  }

  /** The first step acts one call after the gate; until then the width stays. */
  private late(steps: RegisterStep[], by: number, loop?: number): Steps<RegisterStep> {
    if (!steps.length || !by) return { steps, ...(loop === undefined ? {} : { loop }) };
    return { steps: [{ value: 0, add: true, frames: by }, ...steps], ...(loop === undefined ? {} : { loop: loop + 1 }) };
  }

  /** The place in a pulse table after some calls: the entry that is next or runs, and the calls that it still lasts. */
  pulseAfter(from: PulsePlace | undefined, calls: number): PulsePlace | undefined {
    let at = this.follow("pulse", from?.at ?? null), left = from?.left ?? 0;
    for (let n = 0; n < calls && at !== null; n++) {
      const e = this.entries.pulse[at] as PulseEntry;
      if (e.set === undefined && !left) left = e.calls || 256;
      if (e.set === undefined && --left) continue;
      const next = this.follow("pulse", at + 1);
      // A sweep that only repeats itself is the same at every place.
      if (next === at) return { at, left: 0 };
      at = next;
    }
    return at === null ? undefined : { at, left };
  }

  pulseWidth(width: number): number { return this.widthByte ? width + (width >> 8) : width; }

  /** What a pulse table does to the width in some calls from a place on. */
  pulseMoved(from: PulsePlace | undefined, calls: number): PulseMoved {
    const moved: PulseMoved = { add: 0 };
    for (let n = 0, place = from; n < calls && place; n++, place = this.pulseAfter(place, 1)) {
      const at = this.follow("pulse", place.at);
      if (at === null) break;
      const e = this.entries.pulse[at] as PulseEntry;
      if (e.set !== undefined) { moved.set = e.set; moved.add = 0; } else moved.add += e.add ?? 0;
    }
    return moved;
  }

  /** The first step of a pulse table with what the table before has done in the meantime. */
  private caughtUp<T extends Steps<RegisterStep>>(table: T, moved: PulseMoved | undefined): T & { wrap?: boolean } {
    const head = table.steps[0]!, exact = (width: number): number => this.widthByte ? width * 257 / 256 : width;
    if (!moved || !head.add || head.value) return table;
    const rest = [...(head.frames! > 1 ? [{ ...head, frames: head.frames! - 1 }] : []), ...table.steps.slice(1)];
    if (moved.set !== undefined) return { ...table, steps: [{ value: Math.min(4094, Math.floor(exact(moved.set + moved.add & 4095))), add: false, frames: 1 }, ...rest] };
    const add = ((moved.add + 2048) % 4096 + 4096) % 4096 - 2048;
    return add ? { ...table, steps: [{ value: Math.round(exact(add) * 256) / 256, add: true, frames: 1 }, ...rest], ...(add === moved.add ? {} : { wrap: true }) } : table;
  }

  /** Does an instrument play a pulse with the width of the note before? */
  readonly widthsGoOn: boolean;
  readonly meanPulses = new Set<string>();
  get hasPulseTables(): boolean { return this.entries.pulse.length > 0; }

  /** Does a pulse table begin with a width? */
  setsWidth(from: number | null | undefined): boolean {
    const at = this.follow("pulse", from ?? null);
    return at !== null && (this.entries.pulse[at] as PulseEntry).set !== undefined;
  }

  /** Is a pulse heard in a note: in its own waveforms, or in those that `later` rows give it? */
  hearsPulse(i: TrackerInstrument, over: Override, before: number, later: readonly Row[]): boolean {
    const played = (from: number | null): boolean => {
      const seen = new Set<number>();
      for (let at = this.follow("wave", from); at !== null && !seen.has(at); at = this.follow("wave", at + 1)) {
        seen.add(at);
        const e = this.entries.wave[at]!;
        if ((e.kind === "wave" && e.control !== null && e.control & 64) || (e.kind === "command" && e.command.kind === "waveform" && e.command.value & 64)) return true;
      }
      return false;
    };
    return !!((over.control ?? this.firstControl(i, before)) & 64) || played(over.wave === undefined ? i.tables.wave?.position ?? null : over.wave)
      || later.some(({ commands: [c] }) => c?.kind === "waveform" ? c.value & 64 : c?.kind === "table" && c.table === "wave" && played(c.ref?.position ?? null));
  }

  /** The sweeps with every rest, when that takes few steps. */
  private spelledSweep(parts: PulsePart[], loopPart: number | undefined, row: number, rest: number, reach?: PulseReach): Steps<RegisterStep> | undefined {
    const steps: RegisterStep[] = [], seen = new Map<string, number>();
    const endless = loopPart !== undefined && loopPart === parts.length - 1 && parts[loopPart]!.set === undefined;
    const limit = reach ? CUT_STEPS : SPELLED_STEPS;
    const rests = (call: number): boolean => restsIn(call, row, rest, reach);
    const uneven = Math.max(reach?.extra ?? 0, last(reach?.rests ?? []) ?? 0);
    // The sweep in which the note ends goes on for ever.
    const lasts = (from: number): boolean => {
      if (!reach || parts[i]!.set !== undefined) return false;
      let call = from;
      for (let moves = left; ; call++) if (!rests(call) && !--moves) return call >= reach.until;
    };
    let i = 0, left = parts[0]!.calls, loop: number | undefined, open = lasts(1);
    for (let call = 1; i < parts.length; call++) {
      const part = parts[i]!, stands = rests(call), before = last(steps);
      const value = stands ? 0 : part.set ?? part.add, add = stands || part.set === undefined;
      const extends_ = before !== undefined && before.add && add && before.value === value && before.frames < 255;
      if (!extends_) {
        const state = `${i}:${(endless && i === loopPart) || open ? "" : left}:${call <= uneven ? `at ${call}` : reach?.rests ? "" : call % row}`;
        if (seen.has(state)) { loop = seen.get(state)!; break; }
        seen.set(state, steps.length);
        if (steps.length === limit) return undefined;
        steps.push({ value, add, frames: 1 });
      } else before.frames++;
      if (stands || open || --left) continue;
      if (reach && call >= reach.until) break;
      if (++i === parts.length && loopPart !== undefined) i = loopPart;
      if (i === parts.length) break;
      left = parts[i]!.calls;
      open = lasts(call + 1);
    }
    return { steps, ...(loop === undefined ? {} : { loop }) };
  }

  /** Instruments that only a change of a held note has asked for. */
  readonly onlyChanges = new Set<string>();
  readonly attacked = new Set<string>();
  unused(name: string): void { this.onlyChanges.add(name); }

  /**
   * The filter of the chip played once: what it writes in the call of each start and change, before that one acts. The
   * filter moves before the voices, so that everything a row does to it is heard one call later.
   */
  filterAt(events: readonly FilterEvent[]): FilterState[] {
    const out: FilterState[] = [], state: FilterState = { cutoff: 0, resonance: 0, type: 0, route: [], moves: false };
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
    for (const event of events) {
      for (; time < event.time; time++) call();
      out.push({ ...state, route: [...state.route], moves: at !== null, ...(at === null ? {} : { at, left }) });
      if (event.start !== undefined) { at = event.start === null ? null : this.follow("filter", event.start); left = 0; continue; }
      if (event.returns) continue;
      const c = event.command!;
      if (c.cutoff !== undefined) state.cutoff = c.cutoff / 2;
      else { state.resonance = c.resonance!; state.route = routed(c.route as number); if (!c.route && !c.resonance) { at = null; left = 0; } }
    }
    return out;
  }

  /** The steps of a filter table. With `before` the table begins with one call of what the filter did until then. */
  filterSteps(from: number | null, place: string, state?: FilterState, before = false, running?: RegisterStep): Steps<RegisterStep> | undefined {
    const raw = this.rawFilterSteps(from, place, running);
    if (!raw.steps.length) return undefined;
    let { steps, loop } = this.wrapCutoff(raw.steps, raw.loop, place, state?.cutoff, state?.drifts);
    if (loop !== undefined && steps.slice(loop).every((s) => s.add && !s.value)) loop = undefined;
    if (before && state) { steps = [stateStep(state), ...steps]; if (loop !== undefined) loop++; }
    return { steps, ...(loop === undefined ? {} : { loop }) };
  }

  /** Names what a route of the tracker has and the text has not. */
  lostRoute(route: number, mode: number | undefined, place: string): void {
    if (route & 8) this.lost(place, "external input through the filter");
    if (!mode && routed(route).length) this.lost(place, "filter without a mode");
  }

  /** The entries of a filter table as steps, behind what is left of the sweep that runs. */
  private rawFilterSteps(from: number | null, place: string, running?: RegisterStep): Steps<RegisterStep> {
    const steps: RegisterStep[] = running ? [running] : [], seen = new Map<number, number>();
    let at = running ? this.follow("filter", from! + 1) : this.follow("filter", from), loop: number | undefined;
    while (at !== null && steps.length < 250) {
      if (seen.has(at)) { loop = seen.get(at); break; }
      seen.set(at, steps.length);
      const e = this.entries.filter[at] as FilterEntry, next = this.entries.filter[at + 1];
      if (e.mode !== undefined || e.resonance !== undefined || e.route !== undefined) {
        this.lostRoute(e.route as number, e.mode, place);
        const both = next?.kind === "filter" && next.set !== undefined;
        if (both) at++;
        steps.push({ value: both ? (next as FilterEntry).set! / 2 : 0, add: !both, frames: 1, resonance: e.resonance ?? 0, ...(e.mode ? { type: e.mode } : {}), route: routed(e.route as number) });
      } else if (e.set !== undefined) steps.push({ value: e.set / 2, add: false, frames: 1 });
      else steps.push({ value: (e.add ?? 0) / 2, add: true, frames: e.calls });
      at = this.follow("filter", at + 1);
    }
    return { steps, ...(loop === undefined ? {} : { loop }) };
  }

  /** The calls in which the cutoff of a table leaves the range in later rounds of its loop, and whether the table can say them itself. */
  driftsOut(from: number, state: FilterState, calls: number, place: string): { at: number[]; said: boolean } {
    const { steps, loop } = this.rawFilterSteps(from, place), at: number[] = [];
    if (loop === undefined || loop === steps.length - 1) return { at, said: true };
    let value = state.cutoff, later = false;
    for (let k = 0, n = 0, round = 0; n < calls; k++) {
      if (k === steps.length) { k = loop; round++; }
      const step = steps[k]!;
      for (let f = 0; f < step.frames && n < calls; f++, n++) {
        const next: number = step.add ? value + step.value : step.value;
        value = (next + 2048) % 2048;
        if (next !== value) { at.push(n); later ||= round > 0; }
      }
    }
    return { at: later ? at : [], said: this.wrapCutoff(steps, loop, place, state.cutoff, true).steps.length !== steps.length };
  }

  /** What is left of a running table after a command has set the cutoff, when a sweep of it passes the end of the range. */
  filterOn(state: FilterState, cutoff: number, place: string, returns = false): string | undefined {
    if (state.at === undefined) return undefined;
    const entry = this.entries.filter[state.at] as FilterEntry, sweep = state.left ? { value: (entry.add ?? 0) / 2, add: true, frames: state.left } : undefined;
    const raw = this.rawFilterSteps(state.at, place, sweep), wraps = (from: number): boolean => !same(this.wrapCutoff(raw.steps, raw.loop, place, from).steps, raw.steps);
    if (!returns && !wraps(cutoff) && !wraps(state.cutoff)) return undefined;
    // A table that only says one return leaves the next one to another table.
    const steps = returns ? raw : this.filterSteps(state.at, place, { ...state, cutoff }, false, sweep)!, first = steps.steps[0]!;
    // The table begins with the cutoff of the command and its own first move.
    const head = { ...stateStep({ ...state, cutoff: first.add ? (cutoff + first.value + 2048) % 2048 : first.value }), ...(first.route === undefined ? {} : { resonance: first.resonance, type: first.type, route: first.route }) };
    const more = first.add && first.frames > 1 ? [{ ...first, frames: first.frames - 1 }] : [], rest = steps.steps.slice(1);
    // A loop to the first step takes the move and not the cutoff of the command.
    const again = steps.loop === 0 && first.add ? [first] : [], loop = steps.loop === undefined ? undefined : steps.loop + more.length + again.length;
    return this.named("filtertable", { steps: [head, ...more, ...rest, ...again], ...(loop === undefined ? {} : { loop }) }, "row");
  }

  /** A filter table that starts on a held note, and one that holds what the filter does. */
  filterTable(from: number | null, place: string, state: FilterState, cutoff?: number): string {
    const t = this.filterSteps(from, place, state) ?? { steps: [{ value: 0, add: true, frames: 1 }] }, first = t.steps[0]!;
    // A command of another voice in the same call has set the cutoff from which the table goes on.
    if (cutoff !== undefined && first.add && first.frames === 1 && t.loop !== 0) t.steps = [{ ...first, value: (cutoff + first.value + 2048) % 2048, add: false }, ...t.steps.slice(1)];
    return this.named("filtertable", t as never, "row");
  }
  filterHold(state: FilterState): string { return this.named("filtertable", { steps: [stateStep(state)] } as never, "row"); }

  /**
   * The cutoff of the tracker starts again at the other end of its range, where that of SIDSource stops. The call that
   * passes the end sets the value.
   */
  private wrapCutoff(steps: RegisterStep[], loop: number | undefined, place: string, from?: number, drifts = false): Steps<RegisterStep> {
    // A sweep that goes on for ever comes back to its first cutoff after this number of calls.
    const endless = loop !== undefined && loop === steps.length - 1 ? steps[loop] : undefined;
    if (endless?.add && endless.value && from !== undefined) steps = [...steps.slice(0, -1), { ...endless, frames: 4096 / gcd(Math.abs(endless.value) * 2, 4096) }];
    const out: RegisterStep[] = [], begins: number[] = [];
    let value = from, drift = 0;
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
    const cycles = !sets && drift % 2048 ? 2048 / gcd(Math.abs(drift) % 2048, 2048) : 1;
    // A loop that ends at another cutoff than it began comes back to the first one after some rounds.
    if ((drifts || out.length > steps.length) && loop !== undefined && cycles > 1 && Number.isInteger(cycles) && cycles <= 256) {
      const rounds = [...steps, ...Array.from({ length: cycles - 1 }, () => steps.slice(loop)).flat()], unrolled = this.wrapCutoff(rounds.map((x) => ({ ...x })), undefined, place, from);
      // The first round begins where the loop does. Without a longer table the rounds were too many.
      return unrolled.steps.length > WRAP_STEPS || unrolled.steps.length === rounds.length ? { steps, loop } : { steps: unrolled.steps, loop: begins[loop]! };
    }
    if (out.length > WRAP_STEPS) { this.lost(place, "filter sweep that runs through the end of its range"); return { steps, ...(loop === undefined ? {} : { loop }) }; }
    return { steps: out, ...(loop === undefined ? {} : { loop: begins[loop]! }) };
  }

  /** The name of a table with this content; `owner` names a new one. */
  named(kind: TableKind, table: object, owner: string): string {
    // With more than one call for each frame the steps count calls.
    if (this.perFrame > 1) table = { ...table, steps: (table as Steps<RegisterStep>).steps.map(({ frames, ...step }) => frames === undefined ? step : { ...step, calls: frames }) };
    const key = `${kind}:${stable(table)}`, found = this.tableKeys.get(key);
    if (found) return found;
    const base = `${owner}_${kind.replace("table", "")}`;
    let name = base;
    for (let n = 2; (this.tables[kind] as Map<string, unknown>).has(name); n++) name = `${base}${n}`;
    (this.tables[kind] as Map<string, unknown>).set(name, table);
    this.tableKeys.set(key, name);
    return name;
  }

  /** What a row does to the pitch, as the steps of a wave table. `phase` is the call of the row in which it begins. */
  moveSteps(fx: Movement, from: Phase, row: number, phase: number): Steps<WaveStep> | undefined {
    const rests = this.rules.rests.pitch !== "none", p = { ...from }, moves: (number | "note")[] = [], seen = new Map<string, number>();
    let begin: number | undefined, left = fx.kind === "glide" ? fx.moves : 0;
    for (let call = phase; ; call++) {
      const at = rests && row ? call % row : 0;
      const key = `${p.time}:${p.delay}:${left}:${at}`, rest = rests && row !== 0 && at === 0;
      begin = seen.get(key);
      if (begin !== undefined) break;
      seen.set(key, moves.length);
      if (rest) { moves.push(0); continue; }
      if (fx.kind === "glide" && !--left) { moves.push("note"); break; }
      moves.push(stepOf(fx, p));
    }
    // The loop begins where the movement turns: the calls before that are said once more behind its end.
    const cycle = begin === undefined ? [] : moves.slice(begin);
    if (begin !== undefined && cycle.every((x) => x === cycle[0])) { moves.splice(begin + 1); begin = undefined; }
    else if (begin !== undefined) while (moves[begin] === last(moves)) moves.push(moves[begin++]!);
    const steps: WaveStep[] = [];
    let loop: number | undefined;
    moves.forEach((x, k) => {
      const step: WaveStep = x === "note" ? { note: "+0", frames: 1 } : x ? { add: x, frames: 1 } : { note: "hold", frames: 1 }, before = last(steps);
      if (k === begin) loop = steps.length;
      else if (before && before.frames < 255 && same({ ...before, frames: 0 }, { ...step, frames: 0 })) { before.frames++; return; }
      steps.push(step);
    });
    return steps.length > MOVE_STEPS ? undefined : { steps, ...(loop === undefined ? {} : { loop }) };
  }

  /** The name of such a table. */
  moveTable(fx: Movement, from: Phase, row: number, phase: number): string | undefined {
    const table = this.moveSteps(fx, from, row, phase);
    if (!table) return undefined;
    const name = fx.kind === "hold" ? "hold" : fx.kind === "glide" ? `glide_${fx.add < 0 ? "down" : "up"}` : fx.kind === "slide" ? `slide_${fx.add < 0 ? "down" : "up"}` : "vibrato";
    return this.named("wavetable", table, name);
  }

  /** The vibrato of an instrument as a movement. */
  ownMove(i: TrackerInstrument | undefined, note: number): Movement {
    const shape = i?.vibrato.shape;
    // The vibrato of an instrument with speed 0 is left out, so that its counter stands; the command of a row counts.
    if (!shape || i!.vibrato.delay === null || !shape.callsPerDirection || (shape.depth.unit === "register" && !shape.depth.value)) return { kind: "hold" };
    return { kind: "vibrato", add: this.unitsOf(shape.depth, Math.min(93, note)), calls: shape.callsPerDirection, own: true };
  }

  /** The same table for a held note of another instrument: every step names its waveform. */
  spelled(use: string, sound: Sound): string {
    const table = this.tables.wavetable.get(use) as Steps<WaveStep>;
    if (table.steps.every((x) => x.wave !== undefined)) return use;
    return this.named("wavetable", { ...table, steps: table.steps.map((x) => x.wave === undefined ? { wave: sound.waveform, gate: true, ...x } : x) }, "row");
  }

  /** The waveform at the pitch of the note. */
  noteWave(control: number): string { return this.named("wavetable", { steps: [{ ...controlStep(control), frames: 1 }] }, "row"); }

  /** A table for a command on a row without a note: it starts at once. */
  rowTable(kind: "wave" | "pulse", position: number | null, control: number, high: number, row: number, rest: number, place: string, note?: number, move?: { fx: Movement; phase: Phase; done?: boolean }): string | undefined {
    if (kind === "wave") {
      const t = position === null ? { steps: [] } : this.waveSteps(position, control, high, place, true, note);
      const woven = move && t.steps.length ? this.woven(t, move.fx, move.phase, row) : undefined;
      if (woven) { move!.done = true; for (const step of woven.steps) delete step.kept; return this.named("wavetable", woven, "row"); }
      for (const step of t.steps) delete step.kept;
      delete t.ending;
      return this.named("wavetable", t.steps.length ? t : { steps: [{ ...controlStep(control), note: "hold", frames: 1 }] }, "row");
    }
    if (position === null) return this.named("pulsetable", { steps: [{ value: 0, add: true, frames: 1 }] }, "row");
    const { sets: _sets, ...t } = this.pulseSteps(position, row, rest, place, 0);
    return this.named("pulsetable", t, "row");
  }

  // ---------------------------------------------------------------- instruments

  vibrato(shape: VibratoShape, delay: number, note: number, row: number, place: string, long = false): Vibrato | undefined {
    const calls = shape.callsPerDirection;
    if (!calls) { this.lost(place, "vibrato that never turns"); return undefined; }
    // With a rest in each row a swing takes longer.
    const slower = this.rules.rests.pitch === "none" ? 1 : row / (row - 1);
    const depth = Math.round(this.unitsOf(shape.depth, note) * calls / 2);
    if (!depth) return undefined;
    const rate = Math.round(this.fps / (2 * calls * slower) * 1000) / 1000;
    // The period of a vibrato in register units is a multiple of four calls.
    if (shape.depth.unit === "register" && calls % 2) this.lost(place, "vibrato whose period is no multiple of four calls");
    if (slower !== 1) this.lost(place, "vibrato without the rest of each row");
    return {
      ...(shape.depth.unit === "semitone" && !long ? { depth: Math.round(calls / 2 / 2 ** shape.depth.shift * 1000) / 1000 } : { depth_reg: depth }),
      rate, ...(delay > 0 ? { delay: Math.round(delay / this.perFrame) } : {}),
    };
  }

  /**
   * Does a vibrato in semitones leave the one of the player by more than 4 cents in so many calls? SIDSource counts 256 steps
   * in a period and a whole number of them in a call; a vibrato in register units counts calls, for periods of four of them.
   */
  leaves({ vibrato: { shape, delay } }: TrackerInstrument, calls: number): boolean {
    if (!shape || delay === null || shape.depth.unit !== "semitone" || !shape.callsPerDirection || shape.callsPerDirection % 2) return false;
    const period = 2 * shape.callsPerDirection, late = Math.abs(1 - period * Math.round(256 / period) / 256);
    return (calls - delay) * late * 100 / 2 ** shape.depth.shift > 4;
  }

  /** Does a note of the instrument open the gate? A hard restart has closed it. */
  opens(i: TrackerInstrument): boolean { return i.start.control !== null || (i.start.gate ?? !i.restart?.gateOff); }

  /** The control byte that a note of the instrument starts with. Without one of its own it keeps the waveform `before`. */
  firstControl(i: TrackerInstrument, before: number): number { return i.start.control ?? (this.opens(i) ? before : before & 0xfe); }

  /** The control byte after the wave table of an instrument has run. */
  lastControl(i: TrackerInstrument, over: Override, first: number): number {
    let at = this.follow("wave", over.wave === undefined ? i.tables.wave?.position ?? null : over.wave), control = first;
    for (let n = 0; at !== null && n < 256; n++, at = this.follow("wave", at + 1)) {
      const e = this.entries.wave[at]!;
      if (e.kind === "wave" && e.control !== null) control = e.control;
      else if (e.kind === "command" && e.command.kind === "waveform") control = e.command.value;
    }
    return control;
  }

  /** The calls that a wave table has waited in the entry where it stands after some calls. The player does not clear the count for a new note. */
  waited(from: number | null | undefined, calls: number): number {
    let at = this.follow("wave", from ?? null);
    for (let left = calls; at !== null; at = this.follow("wave", at + 1)) {
      const e = this.entries.wave[at]!, takes = e.kind === "wave" ? e.wait + 1 : 1;
      if (left < takes) return left;
      left -= takes;
    }
    return 0;
  }

  /** Does a wave table begin with a wait? */
  waits(from: number | null | undefined): boolean { const at = this.follow("wave", from ?? null), e = at === null ? undefined : this.entries.wave[at]; return e?.kind === "wave" && e.wait > 0; }

  /** Calls until a table of the instrument stands still; Infinity when it goes on. */
  settles(i: TrackerInstrument, over: Override): { wave: number; pulse: number } {
    const run = (kind: "wave" | "pulse", from: number | null | undefined): number => {
      let at = this.follow(kind, from ?? null), calls = 0, moved = 0;
      const seen = new Map<number, number>();
      while (at !== null) {
        if (seen.has(at)) return moved > seen.get(at)! && (kind === "pulse" || seen.size > 1) ? Infinity : moved;
        seen.set(at, calls);
        const e = this.entries[kind][at]!;
        if (e.kind === "wave") { calls += Math.max(0, e.wait - (calls ? 0 : over.waited ?? 0)) + 1; moved = calls; }
        else if (e.kind === "pulse") { calls += e.calls || 256; if (e.set !== undefined || e.add) moved = calls; }
        else { calls++; moved = calls; }
        at = this.follow(kind, at + 1);
      }
      return moved;
    };
    const pick = (kind: "wave" | "pulse", own: number | null | undefined): number | null | undefined => own === undefined ? i.tables[kind]?.position : own;
    return { wave: run("wave", pick("wave", over.wave)), pulse: run("pulse", pick("pulse", over.pulse)) };
  }

  /** The note that the wave table of an instrument leaves in the frequency register. */
  lastPitch(i: TrackerInstrument, over: Override, note: number): number {
    let at = this.follow("wave", over.wave === undefined ? i.tables.wave?.position ?? null : over.wave), out = note;
    for (let n = 0; at !== null && n < 256; n++, at = this.follow("wave", at + 1)) {
      const e = this.entries.wave[at]!;
      if (e.kind === "wave" && typeof e.pitch === "object") out = "rel" in e.pitch ? note + e.pitch.rel : "abs" in e.pitch ? e.pitch.abs : out;
    }
    return out;
  }

  /**
   * What the wave table does to the pitch: the calls until it leaves the pitch alone (Infinity: it sets it again and
   * again; `rests` then says that some calls do not), and whether the pitch it leaves is another than that of the note.
   */
  pitchEnd(i: TrackerInstrument, over: Override): { calls: number; rests: boolean; fixed: boolean; /** Calls before that in which the table leaves the pitch alone. */ idle: number } {
    let at = this.follow("wave", over.wave === undefined ? i.tables.wave?.position ?? null : over.wave), calls = 0, last_ = 0, fixed = false, idle = 0, free = 0;
    const seen = new Map<number, number>();
    const pitched = (e: TypedEntry): boolean => e.kind === "wave" && e.pitch !== "hold" && e.pitch !== "chord";
    while (at !== null) {
      if (seen.has(at)) {
        const loop = [...seen.keys()].slice([...seen.keys()].indexOf(at)).map((k) => this.entries.wave[k]!);
        if (loop.some(pitched)) return { calls: Infinity, rests: !loop.every((e) => pitched(e) && (e as { wait: number }).wait === 0), fixed, idle };
        break;
      }
      const e = this.entries.wave[at]!, wait = e.kind === "wave" ? Math.max(0, e.wait - (seen.size ? 0 : over.waited ?? 0)) : 0;
      seen.set(at, calls);
      calls += wait + 1;
      if (e.kind === "wave" && pitched(e)) { idle = free + wait; free = idle; } else free += wait + 1;
      if (e.kind === "wave" && pitched(e)) { last_ = calls; fixed = !(typeof e.pitch === "object" && "rel" in e.pitch && e.pitch.rel === 0); }
      at = this.follow("wave", at + 1);
    }
    return { calls: last_, rests: false, fixed, idle };
  }

  /** Does the instrument have a speed that depends on the note, in a place where only register units can say it? */
  private perNote(i: TrackerInstrument, over: Override, high: number): boolean {
    if (this.weaves(i, over) && i.vibrato.shape!.depth.unit === "semitone") return true;
    let at = this.follow("wave", over.wave === undefined ? i.tables.wave?.position ?? null : over.wave);
    for (let n = 0; at !== null && n < 256; n++, at = this.follow("wave", at + 1)) {
      const e = this.entries.wave[at]!;
      if (e.kind === "command" && e.command.kind === "slide" && e.command.rate?.unit === "semitone") return true;
      // The highest note of the tracker is above the range of the register, and a note above it must not lower the others.
      if (e.kind === "wave" && typeof e.pitch === "object" && "rel" in e.pitch && high + e.pitch.rel >= TOP) return true;
    }
    return false;
  }
  /** A vibrato with an odd number of calls in each direction is not even around the note, and one that rests in each row has no even speed: the wave table says them. */
  turns(i: TrackerInstrument): boolean { return !!i.vibrato.shape && i.vibrato.delay !== null && (i.vibrato.shape.callsPerDirection % 2 === 1 || this.rules.rests.pitch !== "none"); }

  /** Does the vibrato of the instrument act where `vibrato` of SIDSource does not: between the steps of the wave table or at another pitch than that of the note? */
  weaves(i: TrackerInstrument, over: Override): boolean {
    if (over.vibrato !== undefined || !i.vibrato.shape?.callsPerDirection || i.vibrato.delay === null) return false;
    const end = this.pitchEnd(i, over);
    return end.calls === Infinity ? end.rests : this.turns(i) || end.fixed || end.idle > i.vibrato.delay || this.settles(i, over).wave > end.calls;
  }

  /** A wave table for the voice in the tracker. Its losses are those of the table that the text gets. */
  source(from: number | null | undefined, control: number, high: number, open: boolean, note: number, waited = 0): WaveSource | undefined {
    if (from === null || from === undefined) return undefined;
    const before = this.losses.map((x) => ({ ...x })), source = this.waveSteps(from, control, high, "", open, note, waited, true);
    this.losses.splice(0, this.losses.length, ...before);
    return source;
  }

  /** The name of a table that says what the voice does from call `from` of a row on. */
  weave(voice: TrackerVoice, row: number, from: number, closed = false): { use: string; cut: boolean } {
    const { table, cut } = voice.weave(row, from, WOVEN_STEPS), m = voice.move;
    if (closed) for (const step of table.steps) step.gate = false;
    const way = m.kind === "slide" ? m.up : m.kind === "portamento" && this.pitch(voice.note) > voice.freq;
    return { use: this.named("wavetable", table, m.kind === "none" ? "hold" : m.kind === "vibrato" ? "vibrato" : `${m.kind === "slide" ? "slide" : "glide"}_${way ? "up" : "down"}`), cut };
  }

  /** A wave table, or what is left of it after `skip` calls, with a movement in the calls in which the table leaves the pitch alone. */
  private woven(wave: ReturnType<Lift["waveSteps"]>, fx: Movement, from: Phase, row: number, restUntil = Infinity): Steps<WaveStep> | undefined {
    let left = fx.kind === "glide" ? fx.moves : 0;
    const rests = this.rules.rests.pitch !== "none", p: Phase = { ...from }, calls: WaveStep[] = [], seen = new Map<string, number>();
    const source = wave.steps.map((x, k) => (wave.ending && k === wave.steps.length - 1 ? { ...x, note: wave.ending } : x) as WaveStep);
    let at = 0, frame = 0, ended = false, begin: number | undefined;
    for (let call = 1; ; call++) {
      const beforeLastRest = rests && call <= restUntil;
      const restKey = beforeLastRest ? (restUntil === Infinity ? call % row : call) : 0;
      const key = `${at}:${frame}:${ended}:${p.time}:${p.delay}:${left}:${fx.kind === "glide" && call <= row ? call : 0}:${restKey}`, { note, add, reg, frames, ...shape } = source[at]!;
      begin = seen.get(key);
      if (begin !== undefined) break;
      if (calls.length > 2000) return undefined;
      seen.set(key, calls.length);
      if (!ended && (reg !== undefined || (note !== undefined && note !== "hold"))) {
        p.time = 0;
        // A portamento at once goes to the note again in each call of its row.
        if (fx.kind === "glide" && !fx.add) left = call < row ? 1 : 0;
        calls.push({ ...shape, ...(reg === undefined ? { note } : { reg }), frames: 1 } as WaveStep);
      }
      else if (!ended && add !== undefined) calls.push({ ...shape, add, frames: 1 } as WaveStep);
      else {
        const stands = beforeLastRest && call % row === 0, arrives = !stands && left === 1, by = stands || (fx.kind === "glide" && left < 2) ? 0 : stepOf(fx, p);
        if (!stands && left) left--;
        calls.push({ ...shape, ...(ended ? { kept: true } : {}), ...(arrives ? { note: "+0" } : by ? { add: by } : { note: "hold" }), frames: 1 } as WaveStep);
      }
      if (ended || ++frame < frames) continue;
      frame = 0;
      if (++at < source.length) continue;
      if (wave.loop === undefined) { at = source.length - 1; ended = true; } else at = wave.loop;
    }
    if (calls.slice(begin).every((x) => same(x, calls[begin!]))) { calls.splice(begin + 1); begin = undefined; }
    else while (same(calls[begin], last(calls))) calls.push(calls[begin++]!);
    const steps: WaveStep[] = [];
    let loop: number | undefined;
    calls.forEach((step, k) => {
      const before = last(steps);
      if (k === begin) loop = steps.length;
      else if (before && before.frames < 255 && same({ ...before, frames: 0 }, { ...step, frames: 0 })) { before.frames++; return; }
      steps.push({ ...step });
    });
    return steps.length > WOVEN_STEPS ? undefined : { steps, ...(loop === undefined ? {} : { loop }) };
  }

  sound(id: number, over: Override, row: number, high: number, lead: number, before: number, note: number): string {
    const i = this.instrument(id)!, own = this.perNote(i, over, high);
    const clean = i.name.text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const base = /^[a-z]/.test(clean) ? clean : `sound${id}${clean ? `_${clean}` : ""}`;
    const key = stable([id, over, row, high, lead, i.start.control === null ? before : 0, own ? note : -1]);
    const found = this.soundKeys.get(key);
    if (found) return found;
    const place = `instruments.${base}`;
    const control = over.control ?? this.firstControl(i, before), start = this.rules.starts.wave;
    const sound: Sound = { adsr: over.adsr ?? i.envelope };
    // wavetable: the first waveform at the pitch before, then the table
    const waveAt = over.wave === undefined ? i.tables.wave?.position : over.wave;
    let wave: ReturnType<Lift["waveSteps"]> = waveAt === undefined || waveAt === null ? { steps: [] as WaveStep[] } : this.waveSteps(waveAt, control, high, place, this.opens(i), own ? note : undefined, over.waited);
    if (wave.steps.length && this.weaves(i, over)) {
      const movement = this.ownMove(i, this.lastPitch(i, over, note)), phase = { time: 0, delay: i.vibrato.delay! }, calls = over.calls ?? row;
      let woven = this.woven(wave, movement, phase, calls);
      // Keep the first rests when a row is longer than the vibrato cycle and their whole cycle will not fit.
      if (!woven && this.rules.rests.pitch !== "none" && movement.kind === "vibrato" && calls >= 2 * movement.calls) {
        for (let rows = 4; !woven && rows >= 0; rows--) woven = this.woven(wave, movement, phase, calls, rows * calls);
        if (woven) this.lost(place, "vibrato without the rest of each row");
      }
      if (woven) { wave = woven; over = { ...over, vibrato: false }; }
    }
    const first: WaveStep = { ...controlStep(control), note: "hold", frames: start };
    const shapes = [...wave.steps.filter((s) => s.kept), ...wave.steps, first].map((s) => String(s.wave)).filter((w) => w !== "none");
    const plain = shapes.find((w) => !w.startsWith("noise+"));
    sound.waveform = plain ?? "pulse";
    // A step that only moves the pitch names no waveform, so that a command on a later row can change it.
    wave.steps = wave.steps.map(({ kept, ...step }) => { if (kept && step.wave === sound.waveform && step.gate && !step.test && !step.ring && !step.sync && first.gate) delete step.wave; return step as WaveStep; });
    const steps = start ? [first, ...wave.steps] : wave.steps;
    if (!wave.steps.length) first.frames = 1;
    const pulses = [first, ...wave.steps].some((s) => String(s.wave).includes("pulse"));
    // restart and release
    // A hard restart begins when the note before says so, a release when this one does.
    const atLead = this.rules.release === "lead" ? i.gateLead : 0;
    const frames = (calls: number): number => Math.max(0, Math.round(calls / this.perFrame));
    const r = i.restart;
    if (r?.gateOff && r.envelope && frames(lead)) sound.hard_restart = { frames: frames(lead), adsr: r.envelope === "player" ? [...this.rules.restart] : [...r.envelope] };
    else sound.hard_restart = { frames: 0 };
    sound.gate_off = frames(atLead);
    // pulse
    const pulseAt = over.pulse === undefined ? i.tables.pulse?.position : over.pulse;
    const on = pulseAt === undefined ? over.pulseOn : undefined;
    const previousLosses = this.losses.find((loss) => loss.place === place && loss.code === PULSE_REST)?.items ?? 0;
    const pulse = on ? this.pulseSteps(on.at, row, row - i.gateLead, place, undefined, on.left, over.reach) : pulseAt === undefined || pulseAt === null ? undefined : this.pulseSteps(pulseAt, row, row - i.gateLead, place, undefined, undefined, over.reach);
    // vibrato and slide
    if (over.vibrato) sound.vibrato = over.vibrato;
    else if (over.vibrato === undefined && i.vibrato.shape && i.vibrato.delay !== null) {
      const end = this.pitchEnd(i, over);
      if (end.calls === Infinity && end.rests) this.lost(place, "vibrato between the pitch steps of a wavetable loop");
      if (end.calls < Infinity && end.fixed) this.lost(place, "vibrato around a fixed pitch of the wavetable");
      // The first move comes `delay` moves after the first call behind the table; the calls that stand still do not count.
      const moves = Math.max(0, i.vibrato.delay - end.idle) + end.calls;
      const wait = this.rules.rests.pitch === "none" ? moves : moves + Math.floor(moves / (row - 1));
      const v = end.calls === Infinity || end.fixed ? undefined : this.vibrato(i.vibrato.shape, wait, over.long ? note : Math.min(high, 60), row, place, over.long);
      if (v) sound.vibrato = v;
    }
    let name = base;
    for (let n = 2; this.sounds.has(name); n++) name = `${base}_${n}`;
    sound.wavetable = { use: this.named("wavetable", { steps, ...("loop" in wave && wave.loop !== undefined ? { loop: wave.loop + (start ? 1 : 0) } : {}) }, name), step: 0 };
    if (pulse?.steps.length) {
      const { sets: _sets, ...table } = pulse;
      const use = this.named("pulsetable", { ...this.caughtUp(table, over.width), continue: true }, name);
      sound.pulsetable = { use, step: 0 };
      if (this.losses.some((loss) => loss.place === place && loss.code === PULSE_REST && loss.items > previousLosses)) this.meanPulses.add(use);
    } else if (pulses || this.widthsGoOn || !this.hasPulseTables) sound.pulsetable = { use: this.named("pulsetable", { ...this.caughtUp({ steps: [{ value: 0, add: true, frames: 1 }], ...(!this.hasPulseTables ? { wrap: true } : {}) }, over.width), continue: true }, name), step: 0 };
    const filterAt = over.filter === undefined ? i.tables.filter?.position : over.filter;
    const started = over.chip === "later" ? undefined : over.chip, filter = started && this.filterSteps(started.from ?? filterAt ?? null, place, started.state, true);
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

interface VoiceState {
  instrument: number;
  /** Semitones above C-0 without the transposition of the order list. */
  pitch?: number;
  /** A note is held or released with its gate open to changes. */
  sounding: boolean;
  /** The gate was closed with a rest, so that no change reaches the voice. */
  rested: boolean;
  /** A release has closed the gate. */
  closed: boolean;
  adsr?: Adsr;
  /** Register units that slides have moved the voice away from `pitch`. */
  off: number;
  /** The note of a glide that has not arrived. */
  target?: number;
  /** The note of the last row with one, with the transposition of that row. */
  note?: number;
  /** The note has a vibrato of its own; `wait` is the number of moves until it starts, which rows with a command of their own do not count. */
  vibrates?: boolean;
  wait: number;
  control: number;
  /** Call of the last attack, and when its tables stand still. */
  attack: number;
  settle: { wave: number; pulse: number };
  /** The wave table sets the pitch again and again. */
  pitched?: boolean;
  /** It does so in every call. */
  steady?: boolean;
  /** The wave table has left another pitch than that of the note: the pitch of a later row does not reach the voice. */
  fixed: boolean;
  /** The note that the frequency register was last set to: the speeds in semitones refer to it. */
  last?: number;
  pulse?: PulsePlace;
  /** The start of the running wave table. */
  waves?: number | null;
  /** Calls of its first wait that were counted before. */
  waited: number;
  /** Call in which the pulse table stands at that place. */
  pulsed: number;
  /** The running table says a movement of a row together with the steps of the tracker's wave table. */
  woven: boolean;
  /** The last calls of the tracker before the row. */
  calls: readonly Call[];
  /** Does the table of SIDSource run, and what has that of the tracker done while it did not? */
  pulseRuns: boolean;
  width: PulseMoved;
  /** Call in which a rest began. */
  restedAt: number;
  /** What the rows do to the pitch, where its vibrato stands, and the length of the row that said so. */
  fx: Movement;
  phase: Phase;
  rowCalls: number;
  /** A wave table of a held note moves the pitch. */
  tabled: boolean;
  /** The running wave table names no waveform: the voice keeps the one that it was given. */
  held: boolean;
  /** Call in which the wave table sets the last pitch. */
  pitchEnd: number;
  /** `slide` or `vibrato` on a held note has moved the pitch. */
  slid: boolean;
  /** The vibrato of the instrument runs in the player. */
  native: boolean;
  sound?: string;
  /** The slide or vibrato that a row has started. */
  effect?: { kind: "slide" | "vibrato" | "glide"; value: unknown };
}

const runs = (c: Command | undefined): boolean => c?.kind === "slide" || c?.kind === "vibrato" || c?.kind === "portamento";
/** Does a movement leave the pitch where it is? */
const still = (x: Movement): boolean => x.kind === "hold" || ((x.kind === "slide" || x.kind === "vibrato") && !x.add);
/** A command that leaves the running slide or vibrato alone. */
const passive = (c: Command | undefined): boolean => c !== undefined && !runs(c) && !(c.kind === "raw" && c.code === 0);

interface FilterState { cutoff: number; resonance: number; type: number; route: number[]; /** A table runs. */ moves: boolean; /** Its next entry, or the one that runs and the calls that it still lasts. */ at?: number; left?: number; /** The loop of the table that starts here drifts out of the range while it runs. */ drifts?: true }
interface FilterEvent { time: number; voice: number; /** The cutoff that another voice sets in the same call before the table starts. */ cutoff?: number; /** The start of a table, or null for its end. */ start?: number | null; /** A note starts it, in this row of a pattern. */ note?: string; row?: string; command?: Extract<Command, { kind: "filter" }>; /** The cutoff of the running table comes back at the other end. */ returns?: true }
/** What the filter does when a note starts a table, and the table when another voice asks for it; `later`: it starts on a held note. */
type FilterStart = { state: FilterState; from?: number } | "later";
/** A change that begins in a call of the song, whatever row that call belongs to. */
interface Change { at: number; set: SidSourceSetFields }
/** Who says what about the filter of the chip: the notes that start a table (by voice and call), and the changes on held notes. */
interface FilterPlan { notes: Map<string, FilterStart>; changes: Map<number, Change[]>; voices: Set<number> }
const routed = (bits: number): number[] => [1, 2, 3].filter((n) => bits & (1 << (n - 1)));
const stateStep = (s: FilterState): RegisterStep => ({ value: s.cutoff, add: false, frames: 1, resonance: s.resonance, ...(s.type ? { type: s.type } : {}), route: s.route });
/** A note can begin with what the filter did before when that is nearly always the same. */
const STATES_BEFORE = 2;
/** Or in so many rows that an instrument of its own takes fewer lines than a table on each held note. */
const ROWS_OF_A_STATE = 5;

/**
 * The tracker has one filter that any voice can start and change; in SIDSource a table belongs to the voice that started
 * it. Every change goes to the voice whose table drives the filter, and the tables name their route, so that they outlast their notes.
 */
function planFilter(l: Lift, plays: PlayedPattern[][]): FilterPlan {
  let events: FilterEvent[] = [];
  const volumes: { at: number; voice: number; value: number }[] = [];
  plays.forEach((list, n) => {
    let instrument = 1;
    for (const play of list) {
      let time = play.start;
      play.rows.forEach((row, k) => {
        instrument = row.instrument ?? instrument;
        const c = row.commands[0], own = l.instrument(instrument)?.tables.filter, attack = row.note.kind === "on" && row.note.restart;
        if (c?.kind === "table" && c.table === "filter") events.push({ time, voice: n + 1, start: c.ref?.position ?? null, ...(attack ? { note: `${instrument}`, row: `${play.pattern}:${k}` } : {}) });
        else if (attack && own) events.push({ time, voice: n + 1, start: own.position, note: `${instrument}`, row: `${play.pattern}:${k}` });
        if (c?.kind === "volume") volumes.push({ at: time + 1, voice: n + 1, value: c.value });
        if (c?.kind === "filter") events.push({ time, voice: n + 1, command: c });
        time += play.calls[k]!;
      });
    }
  });
  events.sort((a, b) => a.time - b.time || a.voice - b.voice);
  // A change needs a voice that sounds: its own one, or another one while that has not played a note yet.
  const first = plays.map((list) => { for (const play of list) { let time = play.start; for (const [k, row] of play.rows.entries()) { if (row.note.kind === "on") return time; time += play.calls[k]!; } } return Infinity; });
  const carrier = (voice: number, time: number): number => first[voice - 1]! <= time ? voice : first.findIndex((t) => t <= time) + 1 || voice;
  // Of the starts in one call only the last one acts.
  events = events.filter((e, k) => e.start === undefined || !events.slice(k + 1, k + 6).some((x) => x.time === e.time && x.start !== undefined));
  const firstFilter = events.find((e) => typeof e.start === "number" || e.command?.cutoff || e.command?.route || e.command?.resonance);
  const firstAttack = Math.min(...first);
  if (firstFilter && firstFilter.time > firstAttack)
    l.lost("filter", "initial cutoff and resonance before the first filter command", firstFilter.time + 1 - firstAttack);
  let states = l.filterAt(events);
  const plan: FilterPlan = { notes: new Map(), changes: new Map(), voices: new Set() }, before = new Map<string, Set<string>>();
  const kindOf = (e: FilterEvent): string => `${e.note}:${e.start}`, plain = ({ at: _at, left: _left, ...s }: FilterState): FilterState => ({ ...s, moves: false }), text = (s: FilterState): string => stable(plain(s));
  const returns: FilterEvent[] = [];
  events.forEach((e, k) => {
    if (typeof e.start === "number") {
      const until = events.slice(k + 1).find((x) => x.start !== undefined || (x.command && x.command.cutoff === undefined && !x.command.route && !x.command.resonance))?.time ?? plays.reduce((n, list) => { const p = last(list); return p ? Math.max(n, p.calls.reduce((a, b) => a + b, p.start)) : n; }, 0);
      const out = l.driftsOut(e.start, states[k]!, until - e.time, `voice ${e.voice}`);
      if (out.at.length && out.said) states[k]!.drifts = true;
      // Too many rounds for a table: another one begins in each call in which the cutoff comes back at the other end.
      else for (const n of out.at.length > MAX_RETURNS ? [] : out.at) returns.push({ time: e.time + n, voice: e.voice, returns: true });
    }
  });
  if (returns.length) {
    const drifts = new Map(events.map((e, k) => [e, states[k]!.drifts]));
    events = [...events, ...returns].sort((a, b) => a.time - b.time || a.voice - b.voice);
    states = l.filterAt(events);
    events.forEach((e, k) => { if (drifts.get(e)) states[k]!.drifts = true; });
  }
  // The states before each kind of start, and the rows of the patterns in which each of them comes.
  const rowStates = new Map<string, Set<string>>(), stateRows = new Map<string, Set<string>>();
  const note = (map: Map<string, Set<string>>, key: string, value: string): unknown => map.set(key, (map.get(key) ?? new Set()).add(value));
  events.forEach((e, k) => {
    if (!e.note || e.start === null) return;
    const was = text(states[k]!);
    note(before, kindOf(e), was); note(rowStates, `${kindOf(e)}:${e.row}`, was); note(stateRows, `${kindOf(e)}:${was}`, e.row!);
  });
  const known = (e: FilterEvent, state: FilterState): boolean => before.get(kindOf(e))!.size <= STATES_BEFORE
    || (rowStates.get(`${kindOf(e)}:${e.row}`)!.size === 1 && stateRows.get(`${kindOf(e)}:${text(state)}`)!.size >= ROWS_OF_A_STATE);
  for (const { at, voice, value } of volumes) { const by = carrier(voice, at - 1); plan.changes.set(by, [...plan.changes.get(by) ?? [], { at, set: { volume: value } }]); }
  const tables = events.findIndex((e) => typeof e.start === "number"), firstTable = tables < 0 ? Infinity : tables;
  let driver = 0;
  const active = new Set<number>();
  const change = (voice: number, at: number, set: SidSourceSetFields): void => {
    plan.changes.set(voice, [...plan.changes.get(voice) ?? [], { at, set }]);
    plan.voices.add(voice); active.add(voice); driver = voice;
  };
  events.forEach((e, k) => {
    const state = states[k]!, place = `voice ${e.voice}`, whole = (use: string): SidSourceSetFields => ({ filtertable: { use, step: 0 } });
    if (e.returns) {
      const on = driver ? l.filterOn(state, state.cutoff, place, true) : undefined;
      if (on) change(driver, e.time + 1, whole(on));
      return;
    }
    if (e.command) {
      const c = e.command, voice = driver || carrier(e.voice, e.time), next = events[k + 1]?.time === e.time || events[k - 1]?.time === e.time ? [events[k - 1], events[k + 1]].find((x) => x && x.time === e.time && typeof x.start === "number") : undefined;
      // The table of a note that starts in the same call on a later voice begins with the cutoff of the command.
      if (c.cutoff !== undefined && next?.note && next === events[k + 1]) { next.cutoff = c.cutoff / 2; return; }
      // A table that starts in the same call writes over the change when its first step sets the same.
      // The command that stops the filter also stops a table that a voice before it has started in the same call.
      const stops = c.cutoff === undefined && !c.route && !c.resonance;
      if (next && !(stops && next === events[k - 1])) { const first = l.filterSteps(next.start!, place)?.steps[0]; if (first && (c.cutoff === undefined ? first.route !== undefined : !first.add)) return; }
      if (c.cutoff !== undefined) {
        const on = driver ? l.filterOn(state, c.cutoff / 2, place) : undefined;
        if (on) change(voice, e.time + 1, whole(on)); else if (driver || state.cutoff !== c.cutoff / 2) change(voice, e.time + 1, { cutoff: c.cutoff / 2, ...(driver ? {} : { route: state.route }) }); }
      else if (c.route || c.resonance) {
        // Before the first table the change switches the mode off, as in the tracker.
        l.lostRoute(c.route as number, k > firstTable ? state.type : 1, place);
        change(voice, e.time + 1, { ...(driver ? {} : { cutoff: state.cutoff }), resonance: c.resonance!, route: routed(c.route as number) });
      }
      // A table that has named a route outlasts its note, and one that only names none would not.
      else if (driver) change(voice, e.time + 1, state.moves || next ? whole(l.filterHold({ ...state, resonance: 0, route: [] })) : { resonance: 0, route: [] });
      return;
    }
    if (e.start === null) { if (driver) change(driver, e.time + 1, whole(l.filterHold(state))); return; }
    const steps = l.filterSteps(e.start!, place, state);
    if (!steps) return;
    const whole_ = steps.steps[0]!.route !== undefined && !steps.steps[0]!.add, idle = !active.has(e.voice);
    if (e.note) {
      const key = `${e.voice}:${e.time}`;
      if (known(e, state) || (idle ? !whole_ : driver !== e.voice)) plan.notes.set(key, { state: plain(state) });
      else { plan.notes.set(key, "later"); change(e.voice, e.time + 1, whole(l.filterTable(e.start!, place, state, e.cutoff))); }
      plan.voices.add(e.voice); active.add(e.voice); driver = e.voice;
      return;
    }
    const voice = driver || carrier(e.voice, e.time);
    // A note that starts in the same call takes the table with it.
    const note = driver ? 0 : first.indexOf(e.time) + 1;
    if (note) { plan.notes.set(`${note}:${e.time}`, { state: plain(state), from: e.start! }); plan.voices.add(note); active.add(note); driver = note; }
    else if (driver || whole_) change(voice, e.time + 1, whole(l.filterTable(e.start!, place, state)));
    else change(voice, e.time, whole(l.named("filtertable", l.filterSteps(e.start!, place, state, true) as never, "row")));
  });
  return plan;
}

function voicePart(l: Lift, played: PlayedPattern[], chip: FilterPlan, channel: number, base: number, cycle: boolean, loopPlay: number | undefined): VoicePart {
  const place = `voice ${channel}`;
  const s: VoiceState = { instrument: 1, woven: false, calls: [], sounding: false, rested: false, closed: false, control: 0, fixed: false, off: 0, wait: 0, pulsed: 0, pulseRuns: false, width: { add: 0 }, restedAt: 0, fx: { kind: "hold" }, phase: { time: 0, delay: 0 }, rowCalls: base, tabled: false, held: false, waited: 0, pitchEnd: 0, slid: false, native: false, attack: 0, settle: { wave: 0, pulse: 0 } };
  const patterns = new Map<string, Pattern>(), names = new Map<string, string>(), order: OrderItem[] = [];
  const row = base, resting = l.rules.rests.pitch !== "none";
  /** The voice in the tracker and in the text, call by call, and the calls of an attack before the wave table begins. */
  const heard = new TrackerVoice(l, resting), said = new TextVoice({ pitch: (note) => l.textPitch(note), unitsOf: (rate, note) => l.unitsOf(rate, note) }, l), begins = l.rules.starts.wave;
  const flat = played.flatMap((play, n) => play.rows.map((r, k) => ({ r, n, k })));
  let index = 0, loopTo: number | undefined;
  let trackerPulse: PulsePlace | undefined, trackerWidth = 0, textPulse: unknown;
  const pulseTable = (ref: unknown): PulseTable | undefined =>
    ref ? l.tables.pulsetable.get((ref as { use: string }).use) as PulseTable : undefined;
  const callsOf = (k: number): number => played[flat[k]!.n]!.calls[flat[k]!.k]!;
  /** The rests of the pulse table before each call: in the call that reads the next row and in the first one of the last row of a pattern. */
  const pulseRests: number[] = [0];
  if (l.rules.rests.pulse !== "none") {
    let instrument = 1;
    flat.forEach(({ r, n, k }, at) => {
      instrument = r.instrument ?? instrument;
      const length = callsOf(at), reads = length - (l.instrument(instrument)?.gateLead ?? 0);
      for (let call = 0; call < length; call++) pulseRests.push(last(pulseRests)! + (call === reads || (!call && k === played[n]!.rows.length - 1) ? 1 : 0));
    });
  }
  const opening = played[0]?.start ?? 0;
  const pulseMoves = (from: number, to: number): number => to <= from ? 0 : to - from - (pulseRests[to - opening] ?? last(pulseRests)!) + (pulseRests[from - opening] ?? last(pulseRests)!);
  /** Does a row change the voice before its next note? Then it has to stay open after a release. */
  const changesLater = (from: number): boolean => {
    for (let k = from; k < flat.length; k++) {
      const { r } = flat[k]!, c = r.commands[0];
      if (r.note.kind === "on" && r.note.restart) return false;
      if (r.note.kind === "on" || r.note.kind === "gate-on" || (c && c.kind !== "tempo" && c.kind !== "raw")) return true;
    }
    return false;
  };
  /** The steps of a movement name no waveform: the voice keeps the one that it has. */
  const keepWave = (into: SidSourceSetFields, base: Record<string, unknown>, shape: Record<string, unknown>): void => {
    if (["wave", "test", "ring", "sync"].some((key) => (shape[key] || false) !== (base[key] || false))) Object.assign(into, { wave: shape.wave, test: !!shape.test, ring: !!shape.ring, sync: !!shape.sync });
    if (!s.held && !(s.control & 1)) into.gate = false;
    s.tabled = s.held = true;
  };
  /** How far the movement of a row goes from one of its calls on. */
  const travel = (calls: number, from: number): number => {
    let sum = 0;
    for (let call = from; call < calls; call++) if (!resting || call) sum += stepOf(s.fx, s.phase);
    return sum;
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
  /** The calls in which a glide that begins in a row can move: it ends at the next row with another movement or note. */
  const movesFrom = (from: number): number => {
    let moves = 0;
    for (let k = from; k < flat.length; k++) {
      const { r, n, k: q } = flat[k]!, c = r.commands[0];
      if (k > from && (r.note.kind === "on" || !(passive(c) || (c?.kind === "portamento" && same(c.rate, (flat[from]!.r.commands[0] as { rate: unknown }).rate))))) break;
      moves += played[n]!.calls[q]! - (resting ? 1 : 0);
    }
    return moves;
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
  const nextAttack = (from: number): number => { let calls = 0; for (let k = from; k < flat.length; k++) { const { r, n, k: q } = flat[k]!; if (r.note.kind === "on" && r.note.restart) return calls; calls += played[n]!.calls[q]!; } return calls; };

  // What the voice does row by row, and what begins in another call than the first one of its row.
  const entries: Placed[] = [], changes: Change[] = [...chip.changes.get(channel) ?? []];
  // A filter that another voice has started would come back at a rest, and a change needs a voice that holds.
  const holds = chip.changes.has(channel) || (chip.voices.has(channel) && chip.voices.size > 1);
  /** Calls by which a movement is said early: it begins in the call behind its entry, and in the tracker in the first call of the row. */
  const early = resting ? 0 : 1;
  played.forEach((play, n) => {
    let at = play.start;
    play.rows.forEach((r: Row, k) => {
      const calls = play.calls[k]!, c = r.commands[0], trans = play.transpose, now = at;
      if (r.instrument !== undefined) s.instrument = r.instrument;
      const i = l.instrument(s.instrument);
      const set: SidSourceSetFields = {}, move: SidSourceSetFields = {};
      const attack = r.note.kind === "on" && r.note.restart && i !== undefined;
      const legatoStart = attack && !i!.restart?.gateOff && s.sounding && !s.rested;
      let entry: Entry;
      const sounds = (): number => (s.pitch ?? 48) + trans;
      /** The table of the row says the waveform of its command. */
      let named = false;
      const slideOf = (x: Extract<Command, { kind: "slide" }>): number => {
        const units = x.rate ? l.unitsOf(x.rate, Math.min(93, s.last ?? sounds())) * (x.direction === "up" ? 1 : -1) : 0;
        // A player that leaves out one call of each row moves (row - 1) / row as fast.
        if (units && resting) l.lost(place, "slide without the rest of each row", calls);
        return mean(units);
      };
      /** The even speed of a movement that rests in the first call of each row. */
      const mean = (units: number): number => resting ? Math.round(units * (calls - 1) / calls) || Math.sign(units) : units;
      const waveAt = (x: Command): number | null => (x as { ref: { position: number } | null }).ref?.position ?? null;
      if (r.note.kind === "on") s.note = inRange(r.note.pitch, trans) + trans;
      // The same row for the voice in the tracker.
      const shape = i?.vibrato.shape, own: RowMove = shape && i!.vibrato.delay !== null && shape.callsPerDirection && !(shape.depth.unit === "register" && !shape.depth.value) ? { kind: "vibrato", rate: shape.depth, calls: shape.callsPerDirection, own: true } : { kind: "none" };
      if (r.note.kind === "on" && !attack) Object.assign(heard, { note: s.note, delay: i?.vibrato.delay ?? 0 });
      if (c?.kind === "slide") Object.assign(heard, { move: { kind: "slide", up: c.direction === "up", ...(c.rate ? { rate: c.rate } : {}) }, time: 0 });
      else if (c?.kind === "vibrato") heard.move = c.shape?.callsPerDirection ? { kind: "vibrato", rate: c.shape.depth, calls: c.shape.callsPerDirection } : { kind: "none", counts: true };
      else if (c?.kind === "portamento") heard.move = { kind: "portamento", rate: c.rate };
      else if (attack || !passive(c)) heard.move = own;
      /** A table says the movement of the row from now on; one that is `cut` ends with the row. */
      const wovenOn = (cut: boolean): void => {
        const at = Math.min(93, heard.last), m = heard.move;
        const fx: Movement = cut || m.kind === "none" ? { kind: "hold" } : m.kind === "slide" ? { kind: "slide", add: m.rate ? l.unitsOf(m.rate, at) * (m.up ? 1 : -1) : 0 } : m.kind === "vibrato" ? { kind: "vibrato", add: l.unitsOf(m.rate, at), calls: m.calls, ...(m.own ? { own: true } : {}) } : { kind: "way" };
        Object.assign(s, { fx, woven: true, tabled: true, held: false, rowCalls: calls });
      };
      const earlier = changes.length, silent = s.rested || !s.sounding;
      let truth: Call[] = [];
      if (attack) {
        s.pitch = inRange((r.note as { pitch: number }).pitch, trans);
        s.off = 0;
        s.target = undefined;
        const before = { adsr: s.adsr, slide: s.effect?.kind === "slide" || s.effect?.kind === "glide", vibrato: s.vibrates };
        const over: Override = {};
        const state = chip.notes.get(`${channel}:${now}`);
        if (state) over.chip = state;
        s.adsr = i!.envelope;
        s.effect = undefined;
        if (c?.kind === "table" && (c.table === "wave" || c.table === "pulse" || c.table === "filter")) over[c.table] = waveAt(c);
        const waited = l.waited(s.waves, now - s.attack - 1 + s.waited);
        s.waves = over.wave === undefined ? i!.tables.wave?.position : over.wave;
        s.waited = waited && l.waits(s.waves) ? waited : 0;
        if (s.waited) over.waited = s.waited;
        // Slides and vibrato begin behind the last pitch of the wave table.
        const pitchEnd = l.pitchEnd(i!, over), settled = pitchEnd.calls;
        Object.assign(s, { phase: { time: 0, delay: Math.max(0, (i!.vibrato.delay ?? 0) - (runs(c) ? 0 : pitchEnd.idle)) }, fx: l.ownMove(i, l.lastPitch(i!, over, sounds())), rowCalls: calls, tabled: false, held: false, slid: false, pitchEnd: now + settled });
        let starting: SidSourceSetFields | undefined;
        if (c?.kind === "waveform") over.control = c.value;
        Object.assign(heard, { note: sounds(), delay: i!.vibrato.delay ?? 0 });
        heard.start(l.source(s.waves, over.control ?? l.firstControl(i!, s.control), highest(sounds(), index), l.opens(i!), sounds(), over.waited), controlStep(over.control ?? l.firstControl(i!, s.control)) as WaveStep);
        if (l.opens(i!)) heard.closed = false;
        s.woven = false;
        /** The voice in the tracker when it has played `done` calls of the row: the note itself and the steps of its table. */
        const behind = (done: number): TrackerVoice => { const voice = heard.clone(); voice.play(done - begins); return voice; };
        /** Does the row move the pitch while the table of the note still runs? Then the movement is said in a table from the second call on. */
        const waits = (o: Override): boolean => {
          if (still(s.fx) || !heard.clone().play(calls, begins).some((x) => x.moved && x.running)) return false;
          const { use, cut } = l.weave(behind(Math.max(1, begins)), calls, Math.max(1, begins));
          changes.push({ at: now + Math.max(1, begins), set: { wavetable: { use, step: 0 } } });
          o.vibrato = false;
          s.tabled = s.woven = true;
          if (cut) s.fx = { kind: "hold" };
          return true;
        };
        const startsTable = (from: number, o: Override): boolean => {
          if (from + 1 >= calls) { s.fx = { kind: "hold" }; return true; }
          const runs = l.settles(i!, o).wave > from, woven = runs ? l.weave(behind(from + 1), calls, from + 1) : undefined, use = woven?.use ?? l.moveTable(s.fx, s.phase, calls, from + 1);
          if (!use) return false;
          s.woven = runs;
          if (woven?.cut) s.fx = { kind: "hold" };
          const into: SidSourceSetFields = { wavetable: { use, step: 0 } };
          changes.push({ at: now + from + 1, set: into });
          // The rest of a wave table names its waveforms.
          if (!runs) starting = into;
          return true;
        };
        switch (c?.kind) {
          case "envelope": s.adsr = over.adsr = [c.attack ?? i!.envelope[0], c.decay ?? i!.envelope[1], c.sustain ?? i!.envelope[2], c.release ?? i!.envelope[3]]; break;
          case "waveform": over.control = c.value; break;
          case "slide": {
            over.vibrato = false;
            s.fx = { kind: "slide", add: c.rate ? l.unitsOf(c.rate, Math.min(93, l.lastPitch(i!, over, sounds()))) * (c.direction === "up" ? 1 : -1) : 0 };
            if (waits(over)) break;
            if (still(s.fx) || (settled < Infinity && startsTable(settled, over))) break;
            if (settled < calls) {
              const add = slideOf(c);
              s.effect = { kind: "slide", value: add };
              s.off += add * (calls - 1 - settled);
              s.slid = true;
              changes.push({ at: now + Math.max(1, settled), set: { slide: { add, wrap: true } } });
              if (!settled) l.lost(place, "slide that starts one call late");
            }
            break;
          }
          case "vibrato": {
            s.fx = c.shape?.callsPerDirection ? { kind: "vibrato", add: l.unitsOf(c.shape.depth, Math.min(93, l.lastPitch(i!, over, sounds()))), calls: c.shape.callsPerDirection } : { kind: "hold", counts: true };
            if (waits(over)) break;
            if (c.shape && (resting || c.shape.callsPerDirection % 2) && settled < Infinity && startsTable(settled, over)) { over.vibrato = false; break; }
            const v = c.shape && settled < Infinity ? l.vibrato(c.shape, settled, sounds(), row, place) : undefined;
            over.vibrato = v ?? false;
            s.effect = { kind: "vibrato", value: v ?? false };
            break;
          }
          case "table": case "filter": case "volume": case undefined: case "tempo": case "raw": break;
          default: l.lost(place, `${c!.kind} command on a note`);
        }
        // The pulse table of the note before goes on, after one call without a step.
        {
          const calls = now - s.pulsed, own = over.pulse === undefined ? i!.tables.pulse?.position : over.pulse;
          // The table of SIDSource stands still in the restart, in which the gate is closed for one call at least, and in a rest.
          const stands = s.rested ? now - s.restedAt : s.sounding && !legatoStart ? Math.max(1, previousLead(l, flat, index, i!)) : 0;
          const ran = s.pulseRuns ? Math.min(calls, Math.max(0, calls - stands)) : 0, runs = pulseMoves(s.pulsed, s.pulsed + ran);
          const moved = l.pulseMoved(l.pulseAfter(s.pulse, runs), pulseMoves(s.pulsed + ran, now));
          s.width = moved.set === undefined ? { ...s.width, add: s.width.add + moved.add } : moved;
          s.pulse = own === undefined ? l.pulseAfter(s.pulse, pulseMoves(s.pulsed, now)) : own === null ? undefined : { at: own, left: 0 };
          let next = index + 1;
          while (flat[next] && !(flat[next]!.r.note.kind === "on")) next++;
          if (l.leaves(i!, flat.slice(index, next).reduce((sum, at) => sum + played[at.n]!.calls[at.k]!, 0))) over.long = true;
          // A note without a pulse keeps the width; the next pulse gets what the table has done by then.
          s.pulseRuns = (own !== undefined && own !== null) || l.hearsPulse(i!, over, s.control, flat.slice(index + 1, next).map(({ r }) => r));
          if (s.pulseRuns) {
            if (s.pulse && own === undefined) over.pulseOn = s.pulse;
            if ((s.width.add || s.width.set !== undefined) && !l.setsWidth(own)) over.width = s.width;
            s.width = { add: 0 };
            if (s.pulse && l.rules.rests.pulse !== "none") {
              let end = index + 1, length = callsOf(index);
              for (; flat[end]; end++) { const { note } = flat[end]!.r; if (note.kind === "on" && note.restart) break; length += callsOf(end); }
              const even = flat.slice(index, end).every((_, k) => callsOf(index + k) === callsOf(index));
              const rests: number[] = [], extra: number[] = [];
              for (let k = index, at = 0; k < end; at += callsOf(k++)) {
                if (k > index && flat[k]!.k === played[flat[k]!.n]!.rows.length - 1) { rests.push(at); extra.push(at); }
                rests.push(at + callsOf(k) - i!.gateLead);
              }
              const reach = l.pulseReach(s.pulse, row, even ? callsOf(index) : row, i!.gateLead, length, extra[0], even ? undefined : rests.filter((call) => call < length));
              if (reach) over.reach = reach;
            }
          }
        }
        s.pulsed = now + 1;
        const lead = previousLead(l, flat, index, i!);
        // The tables of the tracker go on until the attack; those of SIDSource stand from the restart on.
        if (s.sounding && !legatoStart && lead) for (const kind of ["wave", "pulse"] as const) {
          const stood = s.calls[s.calls.length - lead - 1] ?? s.calls[0];
          if (kind === "wave" ? stood && s.calls.slice(-lead).some((x) => differs(x, stood) || x.control !== stood.control) : s.attack + s.settle.pulse > now - lead) l.lost(place, `${kind} table that stands in the hard restart`, lead);
        }
        if (calls !== row && l.weaves(i!, over)) over.calls = calls;
        const name = l.sound(s.instrument, over, row, highest(sounds(), index), lead, s.control, sounds());
        if (!legatoStart) s.sound = name;
        if (settled < Infinity) s.off = s.slid ? s.off : travel(calls, Math.min(calls, settled + 1));
        {
          const sound = l.sounds.get(name)!, table = l.tables.wavetable.get((sound.wavetable as { use: string }).use) as Steps<WaveStep> | undefined, tail = last(table?.steps ?? []);
          s.native = sound.vibrato !== undefined;
          s.tabled ||= table?.loop !== undefined || tail?.add !== undefined || (tail?.note !== undefined && tail.note !== "+0");
        }
        s.control = l.lastControl(i!, over, over.control ?? l.firstControl(i!, s.control));
        if (starting) keepWave(starting, { wave: l.sounds.get(name)!.waveform }, behind(Math.min(calls, settled + 1)).shape);
        s.attack = now;
        s.settle = l.settles(i!, over);
        s.fixed = l.pitchEnd(i!, over).fixed;
        s.pitched = settled === Infinity;
        s.steady = s.pitched && !pitchEnd.rests;
        s.last = l.lastPitch(i!, over, sounds());
        if (legatoStart) {
          const sound = l.sounds.get(name)!;
          entry = { kind: "legato", length: 0, pitch: s.pitch + MIDI_C0, change: {
            ...(same(before.adsr, s.adsr) ? {} : { adsr: s.adsr as never }), wavetable: { use: l.spelled((sound.wavetable as { use: string }).use, sound), step: 0 } as never,
            ...(s.closed && l.opens(i!) ? { gate: true as const } : {}),
            // A table that the instrument does not name goes on.
            ...(over.pulse || over.pulseOn || (over.pulse === undefined && i!.tables.pulse) ? { pulsetable: sound.pulsetable as never } : {}), ...(sound.filtertable ? { filtertable: sound.filtertable as never } : {}),
            ...(before.slide ? { slide: false as const } : {}),
            ...(sound.vibrato ? { vibrato: sound.vibrato as never } : before.vibrato ? { vibrato: false as const } : {}),
          } };
          l.unused(name);
        } else { entry = { kind: "attack", length: 0, pitch: s.pitch + MIDI_C0, sound: name }; l.attacked.add(name); }
        s.vibrates = over.vibrato === undefined ? i!.vibrato.shape !== null && i!.vibrato.delay !== null : over.vibrato !== false;
        s.sounding = true;
        s.rested = false;
        if (l.opens(i!)) s.closed = false;
        s.wait = (i!.vibrato.delay ?? 0) + (runs(c) ? 0 : (Number.isFinite(settled) ? settled : 0) - (calls - 1));
      } else {
        entry = { kind: "tie", length: 0 };
        /** Says the movement of the row in the calls and steps of the tracker, when no other table moves the pitch. */
        const moved = (): boolean => {
          if (!s.sounding || s.rested || s.slid || now + calls <= s.attack) return false;
          if (s.pitched) return s.steady === true;
          // The calls of the row in which the wave table of the tracker still runs.
          const from = heard.clone().play(calls).filter((x) => x.running).length, then = heard.clone();
          then.play(from);
          const base = s.last ?? sounds();
          const phase = from ? { time: then.time, delay: then.delay } : { ...s.phase }, units = (x: Rate): number => l.unitsOf(x, Math.min(93, base));
          let fx: Movement = l.ownMove(i, base), glides: Movement | undefined, target = s.target;
          if (passive(c)) fx = s.fx.kind === "way" ? { kind: "hold" } : s.fx;
          else if (c?.kind === "slide") { fx = { kind: "slide", add: c.rate ? units(c.rate) * (c.direction === "up" ? 1 : -1) : 0 }; phase.time = 0; }
          else if (c?.kind === "vibrato") fx = c.shape?.callsPerDirection ? { kind: "vibrato", add: units(c.shape.depth), calls: c.shape.callsPerDirection } : { kind: "hold", counts: true };
          else if (c?.kind === "portamento") {
            fx = { kind: "hold" };
            if (r.note.kind === "on") { target = inRange(r.note.pitch, trans); phase.delay = i?.vibrato.delay ?? 0; }
            else target ??= s.note === undefined ? undefined : s.note - trans;
            if (target !== undefined) {
              const way = l.pitch(target + trans) - l.pitch(base) - s.off, speed = c.rate === "immediate" ? 0 : Math.max(1, units(c.rate)) * Math.sign(way);
              const moves = speed ? Math.ceil(way / speed) : 1;
              if (!way && r.note.kind !== "on") { /* It stands at its note. */ } else if (moves <= movesFrom(index)) glides = { kind: "glide", add: speed, moves }; else fx = { kind: "slide", add: speed };
            }
          }
          if (from && (glides || c?.kind === "waveform" || c?.kind === "table")) return false;
          const again = (still(fx) && still(s.fx)) || (same(fx, s.fx) && (!resting || calls === s.rowCalls));
          // A note without a way to go needs no table while the instrument plays the pitch of the note.
          const plain = glides?.kind === "glide" && glides.moves === 1 && !resting && !s.tabled && !s.fixed;
          if (from >= calls) { if (!still(fx) && !same(fx, s.fx)) Object.assign(s, { fx: { kind: "hold" } }); return true; }
          if (glides ? !plain : !again || (c?.kind === "waveform" && !s.held)) {
            let use = l.moveTable(glides ?? fx, phase, calls, from);
            const into: SidSourceSetFields = from ? {} : set;
            // If the row rests do not fit, end the old movement with a continuous vibrato.
            if (!use && !glides && resting && fx.kind === "vibrato" && fx.own && calls >= 2 * fx.calls) {
              use = l.moveTable(fx, phase, 0, from);
              if (use) l.lost(place, "vibrato without the rest of each row", calls);
            }
            if (!use) {
              // The movement has too many steps for a table. The player's own movement does not sound while a table holds the pitch.
              if (from || !s.tabled || said.lost || said.swings) return false;
              set.wavetable = { use: l.weave(heard, calls, 0, s.closed).use, step: 0 };
              wovenOn(true);
              named = c?.kind === "waveform";
              return true;
            }
            into.wavetable = { use, step: 0 };
            if (from) changes.push({ at: now + from, set: into });
            const until = said.clone();
            if (c?.kind === "waveform") until.shape(controlStep(c.value) as WaveStep);
            for (let k = 0; k < from; k++) until.call();
            keepWave(into, until.base, then.shape);
          }
          if (glides) {
            entry = { kind: "legato", length: 0, pitch: target! + MIDI_C0 };
            if (s.native) { set.vibrato = false; s.native = false; }
            Object.assign(s, { pitch: target, last: target! + trans, off: 0, target: undefined, fixed: false, phase: { ...phase, time: 0 }, fx: { kind: "hold" } });
          } else {
            Object.assign(s, { target, phase, fx, rowCalls: calls });
            s.off += travel(calls, from);
            if (s.pitched) s.off = 0;
          }
          return true;
        };
        const starts = c?.kind === "table" && c.table === "wave";
        if (starts) heard.start(l.source(waveAt(c), s.control, highest(sounds(), index), true, heard.note));
        else if (c?.kind === "waveform") {
          const prior = heard.clone().call(true).call.control;
          heard.shape = controlStep(c.value);
          named = heard.running && prior === heard.clone().call(true).call.control;
        }
        /** Says the row together with a wave table of the tracker that still runs: the calls that the text would play wrongly become a table of their own. */
        const beside = (): boolean => {
          if (silent || said.lost || (!heard.running && !starts && !(s.woven && passive(c) && heard.move.kind === "portamento"))) return false;
          const now_ = heard.clone().play(calls), moves = now_.some((x) => x.moved && (x.running || starts)), renamed = heard.note !== said.note;
          /** Does the text play the row as it is, when the note changes or not? */
          const right = (note: number): boolean => {
            if (said.swings && moves) return false;
            const voice = said.clone();
            voice.note = note;
            if (c?.kind === "waveform" && !named) voice.shape(controlStep(c.value) as WaveStep);
            return now_.every((x) => { const y = voice.call(); return x.freq === y.referenceFreq && x.control === y.control; });
          };
          // Nothing but the table, or a movement behind its end.
          if (!moves && !renamed && !s.woven && c?.kind !== "portamento" && (starts || right(said.note) || now_.some((x) => x.moved))) return false;
          const renames = (): void => { entry = { kind: "legato", length: 0, pitch: heard.note - trans + MIDI_C0 }; Object.assign(s, { pitch: heard.note - trans, target: undefined }); };
          if (!starts && right(said.note)) return true;
          if (!starts && renamed && right(heard.note)) { renames(); return true; }
          const { use, cut } = l.weave(heard, calls, 0, s.closed && !starts);
          set.wavetable = { use, step: 0 };
          if (said.swings) { set.vibrato = false; s.native = false; s.effect = undefined; }
          if (renamed) renames();
          wovenOn(cut);
          named = c?.kind === "waveform";
          return true;
        };
        const phaseBefore = { ...s.phase }, follows = beside();
        if (!follows && !moved()) {
        Object.assign(s, { fx: { kind: "hold" }, woven: false });
        s.slid ||= runs(c) || s.effect !== undefined;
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
          if (r.note.kind === "on") s.target = inRange(r.note.pitch, trans);
          next = { kind: "glide", value: c.rate === "immediate" ? 0 : c.rate };
          const from = s.pitch ?? s.target, to = s.target;
          // A new pitch without an attack, or the rest of the way to the one before.
          if (to !== undefined && from !== undefined) {
            const way = l.pitch(to + trans) - l.pitch(from + trans) - s.off, arrived = (glideTo: boolean): void => {
              entry = { kind: "legato", length: 0, pitch: to + MIDI_C0 };
              if (glideTo && s.effect?.kind === "slide") move.slide = false;
              s.pitch = to; s.last = to + trans; s.off = 0; s.target = undefined;
              if (s.fixed && !s.pitched && now > s.attack + s.settle.wave) { set.wavetable = { use: l.noteWave(s.control), step: 0 }; s.fixed = false; }
            };
            if (c.rate === "immediate" || s.pitched || !way) {
              if (s.pitched && c.rate !== "immediate" && way) l.lost(place, "portamento between the pitches of a wavetable", calls);
              const slid = s.off !== 0 || s.effect?.kind === "slide";
              // Without a glide the distance of a slide would stay.
              arrived(slid || (resting && !s.pitched));
              if (slid || (resting && !s.pitched)) entry.portamento = l.perFrame === 1 ? 1 : { add: Math.max(1, Math.abs(way)) };
            } else {
              const units = Math.max(1, l.unitsOf(c.rate, Math.min(93, s.last ?? from + trans))), moves = Math.ceil(Math.abs(way) / units);
              if (moves <= movesFrom(index)) {
                arrived(true);
                // With a rest in each later row the pitch arrives later.
                const arrive = resting ? glide(index, moves) : moves, add = Math.max(1, arrive > moves ? Math.ceil(Math.abs(way) / arrive) : units);
                if (arrive > moves) l.lost(place, "portamento without the rest of each row", arrive);
                if (Math.abs(way) / add <= 255) entry.portamento = { add }; else { entry.portamento = 255; l.lost(place, "portamento of more than 255 calls"); }
              } else {
                // It ends before the note: the part of the way is a slide.
                const add = mean(units * Math.sign(way));
                next = { kind: "slide", value: add };
                if (resting) l.lost(place, "slide without the rest of each row", calls);
              }
            }
          }
        }
        if (!same(next, s.effect)) {
          if (s.effect?.kind === "slide" && next?.kind !== "slide") move.slide = false;
          if (next?.kind === "slide") move.slide = next.value === false ? false : { add: next.value as number, wrap: true };
          if (next?.kind === "vibrato") move.vibrato = next.value as never;
          else if (next && (own || s.effect?.kind === "vibrato")) move.vibrato = false;
          else if (!next && (own || s.effect?.kind === "vibrato")) move.vibrato = own as never;
          s.effect = next;
        }
        if (next?.kind === "slide" && next.value) s.off += (next.value as number) * calls;
        if (!runs(c)) s.wait -= calls - (resting ? 1 : 0);
        }
        if (c) switch (c.kind) {
          case "envelope": {
            const now = s.adsr ?? i?.envelope ?? [0, 0, 0, 0];
            set.adsr = s.adsr = [c.attack ?? now[0], c.decay ?? now[1], c.sustain ?? now[2], c.release ?? now[3]];
            break;
          }
          case "waveform": {
            if (named) { s.control = c.value; break; }
            const was = s.control & 1, x = controlStep(s.control = c.value) as Record<string, never>;
            // The gate of the voice is open only while the waveform has the gate bit too.
            if (!x.gate) set.gate = false; else if (!was && !s.closed) set.gate = true;
            if (String(x.wave).startsWith("noise+")) { x.wave = "noise" as never; l.lost(place, "noise with a second waveform"); } Object.assign(set, { wave: x.wave, test: !!x.test, ring: !!x.ring, sync: !!x.sync }); break; }
          case "table":
            if (c.table === "filter") break;
            if (c.table !== "wave" && c.table !== "pulse") { l.lost(place, `${c.table} table command`); break; }
            // The vibrato of the instrument goes on where the table leaves the pitch alone.
            const own = c.table === "wave" && !follows && !resting && i ? l.ownMove(i, l.lastPitch(i, { wave: waveAt(c) }, s.last ?? sounds())) : undefined, swing = own?.kind === "vibrato" ? { fx: own, phase: { ...phaseBefore }, done: false } : undefined;
            if (c.table === "pulse" || !follows) set[`${c.table}table` as "wavetable"] = { use: l.rowTable(c.table, waveAt(c), s.control, highest(sounds(), index), row, row - (i?.gateLead ?? 0) + 1, place, s.last, swing)!, step: 0 };
            if (c.table === "wave") {
              const over: Override = { wave: waveAt(c) }, end = l.settles(i!, over).wave;
              s.settle.wave = now - s.attack + end - 1;
              s.control = l.lastControl(i!, over, s.control);
              s.last = l.lastPitch(i!, over, s.last ?? sounds());
              s.fixed = s.last !== sounds();
              const pitchEnd = l.pitchEnd(i!, over);
              s.pitched = pitchEnd.calls === Infinity;
              s.steady = s.pitched && !pitchEnd.rests;
              if (!follows) s.woven = false;
              s.pitchEnd = now + pitchEnd.calls - 1;
              s.tabled = true;
              s.held = false;
              if (swing?.done && pitchEnd.calls < Infinity) {
                if (s.native) { set.vibrato = false; s.native = false; }
                // A call in which the table sets a pitch moves nothing and starts the counter of the vibrato anew.
                Object.assign(s, { fx: swing.fx, phase: { time: pitchEnd.calls ? 0 : phaseBefore.time, delay: Math.max(0, phaseBefore.delay - pitchEnd.idle) }, off: pitchEnd.calls ? 0 : s.off, rowCalls: calls });
                s.off += travel(calls, pitchEnd.calls);
              } else if (!follows && s.fx.kind !== "hold") { s.fx = { kind: "hold" }; }
            } else s.settle.pulse = Infinity;
            if (c.table === "pulse") { const at = waveAt(c); s.pulse = at === null ? undefined : { at, left: 0 }; s.pulsed = now; s.pulseRuns = true; }
            break;
          case "filter": case "volume": case "slide": case "vibrato": case "portamento": case "tempo": case "raw": break;
          default: l.lost(place, `${c.kind} command`);
        }
        if (r.note.kind === "off") {
          s.closed = true;
          const until = nextAttack(index);
          const moving = (until > 0) && (s.attack + Math.max(s.settle.wave, s.settle.pulse) > now) && s.sounding;
          if (s.sounding && !s.rested && (moving || holds || changesLater(index + 1) || Object.keys(set).length || Object.keys(move).length)) changes.push({ at: now - (l.rules.release === "lead" ? i?.gateLead ?? 0 : 0), set: { gate: false } });
          else { if (!s.rested) s.restedAt = now - (l.rules.release === "lead" ? i?.gateLead ?? 0 : 0); entry = { kind: "rest", length: 0 }; s.rested = true; }
        } else if (r.note.kind === "gate-on") {
          s.closed = false;
          if (s.sounding && !s.rested) changes.push({ at: now - (l.rules.release === "lead" ? i?.gateLead ?? 0 : 0), set: { gate: true } }); else l.lost(place, "gate on without a note");
        }
        if (entry.kind === "tie" && (s.rested || !s.sounding)) entry.kind = "rest";
        if (entry.kind === "rest" && (Object.keys(set).length || Object.keys(move).length)) l.lost(place, s.sounding ? "command after a rest" : "command before the first note");
        else {
          if (Object.keys(set).length) changes.push({ at: now, set });
          if (Object.keys(move).length) changes.push({ at: now - early, set: move });
        }
        // Without an attack the gate of the voice has never been opened.
        if (entry.kind === "legato" && !s.sounding) entry = { kind: "rest", length: 0 };
      }
      const ownPulse = c?.kind === "table" && c.table === "pulse" ? waveAt(c) : attack ? i?.tables.pulse?.position : undefined;
      if (ownPulse !== undefined) trackerPulse = ownPulse === null ? undefined : { at: ownPulse, left: 0 };
      const widths = Array.from({ length: calls }, (_, k) => {
        const call = now + k;
        if (trackerPulse && !(ownPulse !== undefined && k < l.rules.starts.pulse)
          && pulseMoves(call, call + 1)) {
          const moved = l.pulseMoved(trackerPulse, 1);
          trackerWidth = ((moved.set ?? trackerWidth) + moved.add) & 4095;
          trackerPulse = l.pulseAfter(trackerPulse, 1);
        }
        return l.pulseWidth(trackerWidth);
      }).slice(attack ? begins : 0);
      if (r.note.kind === "off") heard.closed = true;
      if (r.note.kind === "gate-on") heard.closed = false;
      const before = heard.clone(), skip = attack ? begins : 0;
      truth = heard.play(calls, skip);
      s.calls = [...s.calls.slice(-8), ...truth];
      // What the text plays in the row, whatever path has written it.
      if (attack) {
        const sound = l.sounds.get(s.sound ?? "")!, first = entry.change?.wavetable as { use: string } | undefined;
        if (silent) said.freq = said.referenceFreq = truth[0]?.freq ?? 0;
        Object.assign(said, { note: sounds(), lost: false, swings: s.native, adrift: false });
        said.start(l.tables.wavetable.get((first ?? sound.wavetable as { use: string }).use) as Steps<WaveStep>);
        if (legatoStart) {
          if (entry.change?.pulsetable) said.startPulse(pulseTable(textPulse = entry.change.pulsetable));
        } else {
          said.instrument(sound.waveform);
          said.startPulse(pulseTable(textPulse = sound.pulsetable), sound.pulse_width ?? 2048);
        }
      } else if (entry.kind === "legato") { said.note = entry.pitch! - MIDI_C0 + trans; said.lost ||= entry.portamento !== undefined; }
      const text = said.clone(), playText = (): ReturnType<TextVoice["call"]>[] => {
        Object.assign(said, text.clone());
        if (entry.kind === "rest") said.startPulse(undefined);
        if (r.note.kind === "off" || r.note.kind === "gate-on") said.gate = r.note.kind === "gate-on";
        const sets = [{ at: now, set: { ...set, ...move } as SidSourceSetFields }, ...changes.slice(earlier)];
        return Array.from({ length: calls }, (_, k) => {
          for (const x of sets) if (x.at === now + k) {
            const { wavetable, pulsetable, pulse_width, slide, vibrato, wave, test, ring, sync, gate } = x.set as Record<string, unknown>;
            if (wave !== undefined) said.shape({ wave, test, ring, sync });
            if (typeof gate === "boolean") said.gate = gate;
            if (wavetable) said.start(l.tables.wavetable.get((wavetable as { use: string }).use) as Steps<WaveStep>);
            if (pulsetable) said.startPulse(pulseTable(textPulse = pulsetable));
            if (typeof pulse_width === "number") said.width = pulse_width;
            if (slide) said.lost = true;
            if (vibrato !== undefined) said.swing(vibrato !== false);
          }
          return said.call();
        }).slice(skip);
      };
      let played_ = playText();
      if (s.sounding && !s.rested) {
        // The restart before the next note, in which the tables stand, has a loss of its own.
        const next = flat[index + 1]?.r, heardCalls = calls - skip - (next?.note.kind === "on" && next.note.restart ? previousLead(l, flat, index + 1, l.instrument(next.instrument ?? s.instrument) ?? i!) : 0);
        // From the first call that differs on the row gets a table of its own.
        const looks = (x: Call, k: number): boolean => ((x.control ^ played_[k]!.control) & 0xfe) !== 0 && (x.control >> 4) <= 8;
        const first = truth.findIndex((x, k) => k < heardCalls && (!played_[k]!.known || differs(x, { freq: played_[k]!.referenceFreq }) || looks(x, k)));
        if (first >= 0 && played_[first]!.known && !changes.slice(earlier).some((x) => x.at > now + skip + first && x.set.wavetable)) {
          before.play(skip + first, skip);
          const { use, cut } = l.weave(before, calls, skip + first, s.closed);
          changes.push({ at: now + skip + first, set: { wavetable: { use, step: 0 }, ...(said.swings ? { vibrato: false } : {}) } });
          if (said.swings) Object.assign(s, { native: false, effect: undefined });
          wovenOn(cut);
          played_ = playText();
        } else if (first >= 0 && said.swings && c?.kind === "waveform" && !set.wavetable && truth.some(looks)) {
          // The last step of the table names its waveform in each call.
          set.wavetable = { use: l.noteWave(c.value), step: 0 };
          played_ = playText();
        }
        const wrong = truth.filter((x, k) => k < heardCalls && (played_[k]!.known ? differs(x, played_[k]!) : x.running && (x.moved || played_[k]!.adrift || (said.lost && x.set)))).length;
        if (wrong) {
          const wrap = truth.filter((x, k) => k < heardCalls && played_[k]!.known
            && Math.abs(x.freq - played_[k]!.freq) >= 65533).length;
          if (wrap) l.lost(place, "pitch differs at the end of the register range", wrap);
          if (wrong > wrap) l.lost(place, WAIT, wrong - wrap);
        }
        // Noise with a second waveform has a loss of its own.
        if (truth.some((x, k) => k < heardCalls && looks(x, k))) l.lost(place, "waveform under a running wavetable", calls);
        const gates = truth.filter((x, k) => k < heardCalls && ((x.control ^ played_[k]!.control) & 1)).length;
        if (gates) l.lost(place, "gate differs from the tracker", gates);
        const wrongWidth = widths.filter((width, k) => k < heardCalls && width !== played_[k]!.width).length;
        if (wrongWidth && !l.meanPulses.has((textPulse as { use?: string } | undefined)?.use ?? "")) l.lost(place, "pulse width differs from the tracker", wrongWidth);
        if (!heard.running && last(played_)!.known) Object.assign(s, { last: heard.last, off: heard.freq - l.pitch(heard.last), phase: { time: heard.time, delay: heard.delay } });
      }
      entries.push({ at: now, calls: 0, entry });
      at += calls;
      index++;
    });
  });
  const end = last(played) ? last(played)!.start + last(played)!.calls.reduce((a, b) => a + b, 0) : 0;
  placeChanges(l, entries, changes, end, loopPlay === undefined ? undefined : played[loopPlay]!.start, place);
  for (const [n, play] of played.entries()) {
    if (n === loopPlay) loopTo = order.length;
    // Beats: rows of a quarter beat under an alternating grid, else calls of the row that most of the song has.
    const starts = play.calls.reduce((list, x) => [...list, last(list)! + x], [0]);
    const beat = (call: number): number => {
      if (!cycle) return call / base / 4;
      let k = 0;
      while (k < play.calls.length - 1 && starts[k + 1]! <= call) k++;
      return (k + (call - starts[k]!) / play.calls[k]!) / 4;
    };
    const until = play.start + last(starts)!;
    const list = entries.filter((e) => e.at < until && e.at + e.calls > play.start).map(({ at, calls, entry }): Entry => {
      const from = Math.max(at, play.start), to = Math.min(at + calls, until);
      // An entry that begins in the pattern before goes on here.
      return { ...(from === at ? entry : { kind: entry.kind === "rest" ? "rest" as const : "tie" as const }), length: beat(to - play.start) - beat(from - play.start) };
    });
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
  }
  return {
    id: channel, name: `Voice${channel}`, waveform: "pulse", adsr: [2, 2, 10, 3], order, patterns,
    ...(loopPlay === undefined ? { once: true } : loopTo ? { loopTo } : {}),
  } as unknown as VoicePart;
}

interface Placed { at: number; calls: number; entry: Entry }

/**
 * Puts the changes into the entries of a voice, in order of time. A change inside an entry holds the note on from there.
 * One that comes before the first row of the song belongs to the end of the part that is repeated.
 */
function placeChanges(l: Lift, entries: Placed[], changes: Change[], end: number, loopStart: number | undefined, place: string): void {
  const join = (into: SidSourceSetFields, set: SidSourceSetFields): SidSourceSetFields => Object.assign(into, set);
  // The calls before the loop target are also the last ones of the song.
  if (loopStart !== undefined) for (const c of [...changes]) if (c.at < loopStart && c.at >= loopStart - 8 && !entries.some((e) => e.at <= c.at && e.at >= loopStart - 8 && e.entry.kind === "attack" && e.at > c.at)) {
    const first = entries.find((e) => e.at >= loopStart);
    if (first && first.entry.kind !== "attack") changes.push({ at: end - (loopStart - c.at), set: c.set });
  }
  entries.sort((a, b) => a.at - b.at);
  entries.forEach((e, k) => { e.calls = (entries[k + 1]?.at ?? end) - e.at; });
  // SIDSource starts a note anew at the loop target: the movement begins on the held note, and the new pitch one call later.
  const target = loopStart ? entries.find((e) => e.at === loopStart) : undefined;
  if (target?.entry.kind === "legato" && target.calls > 1) {
    entries.splice(entries.indexOf(target) + 1, 0, { ...target, at: target.at + 1, calls: target.calls - 1, entry: { ...target.entry, change: undefined } as Entry });
    target.entry = { kind: "tie", length: 0, ...(target.entry.change ? { change: target.entry.change } : {}) };
    target.calls = 1;
  }
  for (const { at, set } of changes.sort((a, b) => a.at - b.at)) {
    if (at < 0 || at >= end) continue;
    const k = entries.findIndex((e) => e.at <= at && at < e.at + e.calls), e = entries[k];
    if (!e || e.entry.kind === "rest") { l.lost(place, "command after a rest"); continue; }
    if (e.at === at && e.entry.kind !== "attack") { e.entry = { ...e.entry, change: join({ ...e.entry.change }, set) }; continue; }
    const from = e.at === at ? at + 1 : at;
    if (from !== at) l.lost(place, "change in the first call of a note");
    if (from >= e.at + e.calls) continue;
    entries.splice(k + 1, 0, { at: from, calls: e.at + e.calls - from, entry: { kind: "tie", length: 0, change: { ...set } } });
    e.calls = from - e.at;
  }
  // In the last calls before the next note the gate is closed and the envelope is that of the restart.
  // Behind the end comes the loop target, which can hold the note on.
  const after = entries.find((e) => e.at >= (loopStart ?? 0))?.entry.kind;
  let limit = after === "attack" || after === "rest" ? end : Infinity;
  for (let k = entries.length - 1; k >= 0; k--) {
    const { at, entry } = entries[k]!;
    if (entry.change && (entry.change.adsr || entry.change.gate !== undefined)) {
      const sound = l.sounds.get(entries.slice(0, k + 1).reverse().find((e) => e.entry.kind === "attack")?.entry.sound ?? "") as { gate_off?: number; hard_restart?: { frames?: number } } | undefined;
      const closed = Math.max(sound?.gate_off ?? 0, sound?.hard_restart?.frames ?? 0);
      if (at >= limit - closed) {
        const { adsr: _adsr, gate: _gate, ...rest } = entry.change;
        if (Object.keys(rest).length) entry.change = rest; else delete entry.change;
        l.lost(place, "envelope in the hard restart");
      }
    }
    if (entry.kind === "attack" || entry.kind === "rest") limit = at;
  }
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

/**
 * The round of a song begins with what its end has left: another filter, a movement, a voice that sounds. Its first patterns
 * are played once more behind the end, until every voice has attacked and the filter has started anew, and the loop goes there.
 * Returns how many patterns each voice has got; none when the voices do not loop together.
 */
function settleLoop(l: Lift, voices: PlayedVoice[]): number[] {
  const none = voices.map(() => 0), end = (x: PlayedPattern): number => x.calls.reduce((a, b) => a + b, x.start), looping = voices.filter((v) => v.loop !== undefined && v.plays.length);
  if (!looping.length || looping.length !== voices.filter((v) => v.plays.length).length) return none;
  const from = looping[0]!.plays[looping[0]!.loop!]!.start, to = end(last(looping[0]!.plays)!);
  if (looping.some((v) => v.plays[v.loop!]!.start !== from || end(last(v.plays)!) !== to)) return none;
  const round = looping.map((v) => v.plays.slice(v.loop)), attacks = (x: PlayedPattern): boolean => x.rows.some((r) => r.note.kind === "on" && r.note.restart && r.instrument !== undefined);
  const filters = (x: PlayedPattern): boolean => x.rows.some((r) => (r.commands[0]?.kind === "table" && r.commands[0].table === "filter") || (r.note.kind === "on" && r.note.restart && r.instrument !== undefined && !!l.instrument(r.instrument)?.tables.filter));
  const filtered = round.some((list) => list.some(filters));
  // Instruments that go on with the width of the note before need one that sets it.
  const sets = (x: PlayedPattern): boolean => l.widthsGoOn && x.rows.some((r) => r.note.kind === "on" && r.note.restart && r.instrument !== undefined && l.setsWidth(l.instrument(r.instrument)?.tables.pulse?.position));
  const settled = (time: number): boolean => round.every((list) => (!list.some(attacks) || list.some((x) => end(x) <= time && attacks(x))) && (!list.some(sets) || list.some((x) => end(x) <= time && sets(x))) && list.some((x) => end(x) === time))
    && (!filtered || round.some((list) => list.some((x) => end(x) <= time && filters(x))));
  const until = round[0]!.map(end).find(settled) ?? to;
  return voices.map((v) => {
    if (v.loop === undefined || !v.plays.length) return 0;
    const again = v.plays.slice(v.loop).filter((x) => end(x) <= until).map((x) => ({ ...x, start: x.start + to - from }));
    v.plays.push(...again);
    v.loop += again.length;
    return again.length;
  });
}

/** A tracker song in SIDSource's terms. The first subtune; further ones are a loss. */
export function lift(p: TrackerProject, rules: TimingRules, pitches?: { first: number; values: readonly number[] }): Meaning {
  const subtune = p.subtunes[0]!;
  const channels = subtune.channels.slice(0, 3);
  const { voices, drift } = playRows(subtune, new Map(p.patterns.map((x) => [x.id, x])), channels.length);
  // tempo: one length for all rows, two that alternate, or the most frequent length with lengths of their own for the others
  const all = voices.flatMap((v) => v.plays.flatMap((x) => x.calls));
  const count = new Map<number, number>();
  for (const calls of all) count.set(calls, (count.get(calls) ?? 0) + 1);
  const pair = voices[0]!.plays.flatMap((x) => x.calls).slice(0, 2);
  const cycle = count.size === 2 && pair[0] !== pair[1] && voices.every((v) => v.plays.every((x) => x.calls.length % 2 === 0 && x.calls.every((d, k) => d === pair[k % 2])));
  const base = cycle ? Math.round((pair[0]! + pair[1]!) / 2) : [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
  // Use calls as the text's frame unit when a row cannot be written in whole video frames.
  const whole = all.every((calls) => calls % p.callsPerFrame === 0), speed = whole ? p.callsPerFrame : 1;
  const grid = (cycle ? pair : [base]).map((calls) => calls / speed);
  const l = new Lift(p, rules, pitches, speed);
  if (p.subtunes.length > 1) addLoss(l.losses, "songs", "further subtunes", p.subtunes.length - 1);
  if (p.sids > 1) addLoss(l.losses, "sids", "second SID", 1);
  if (drift) addLoss(l.losses, "tempo", "tempo of the second pass differs");
  const again = settleLoop(l, voices), chip = planFilter(l, voices.map((v) => v.plays));
  const parts = voices.map((v, n) => voicePart(l, v.plays, chip, n + 1, base, cycle, v.loop));
  // Patterns that are the same in the second round do not have to be said again, when every voice begins them anew.
  const anew = (part: VoicePart, n: number): boolean => {
    const at = part.order.length - again[n]!, first = voices[n]!.loop! - again[n]!;
    return part.order.slice(at).every((x, k) => same(x, part.order[first + k])) && ["attack", "rest"].includes(part.patterns.get(part.order[first]!.pattern!)!.entries[0]!.kind);
  };
  if (again.some(Boolean) && parts.every((part, n) => !again[n] || anew(part, n))) parts.forEach((part, n) => {
    if (!again[n]) return;
    part.order.length -= again[n]!;
    const loop = voices[n]!.loop! - again[n]!;
    if (loop) part.loopTo = loop; else delete part.loopTo;
  });
  for (const name of l.onlyChanges) if (!l.attacked.has(name)) l.sounds.delete(name);
  return {
    title: p.texts.title.text.trim() || "Untitled",
    ...(p.texts.author.text.trim() ? { author: p.texts.author.text.trim() } : {}),
    ...(p.texts.copyright.text.trim() ? { copyright: p.texts.copyright.text.trim() } : {}),
    ...tuned(pitches), mode: p.clock ?? "PAL", speed, ...(whole ? {} : { callRate: FRAME_RATE[p.clock ?? "PAL"] * p.callsPerFrame }), tempo: { frames: grid.map((x) => Math.max(1, x)), row: 0.25 },
    sids: [{ id: "sid1", address: 0xd400, volume: 15 }] as Meaning["sids"],
    player: { softStart: false, idleWrites: true, steadyWrites: true, gateLast: true, ...(rules.releaseFirst ? { gateFirst: "release" as const } : {}), ...(rules.voiceGap ? { writeGap: rules.voiceGap } : {}) } as NonNullable<Meaning["player"]>,
    globalFx: {}, instruments: l.sounds, tables: l.tables, voices: parts, songs: [{}], losses: l.losses,
  };
}

