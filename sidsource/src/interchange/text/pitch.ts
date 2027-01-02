// Voice registers call by call in the tracker and in the written score.
import type { Rate } from "../project/model.js";

export type Step = Record<string, unknown> & { frames?: number; calls?: number };
/** The wave table of a tracker as steps. */
export interface WaveSource { steps: readonly Step[]; loop?: number }
/** What a row does to the pitch. `own` is the vibrato of the instrument, which waits before it begins. */
export type RowMove =
  | { kind: "none"; /** The counter of the vibrato goes on. */ counts?: boolean }
  | { kind: "slide"; rate?: Rate; up: boolean }
  | { kind: "vibrato"; rate: Rate; calls: number; own?: boolean }
  | { kind: "portamento"; rate: Rate | "immediate" };
export interface Tuning { pitch(note: number): number; unitsOf(rate: Rate, note: number): number }
/** One call: the register, what sounds, whether the row has moved the pitch, and whether the wave table still has something to do. */
export interface Call { freq: number; control: number; moved: boolean; set: boolean; running: boolean }

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const ABSOLUTE = new Map(Array.from({ length: 128 }, (_, n) => [`${NAMES[n % 12]}${Math.floor(n / 12)}`, n]));
/** The note that a step names: relative to `note`, or absolute. */
const noteOf = (text: string, note: number): number => /^[+-]\d+$/.test(text) ? note + Number(text) : ABSOLUTE.get(text) ?? note;
const WAVES = ["none", "tri", "saw", "tri+saw", "pulse", "tri+pulse", "saw+pulse", "tri+saw+pulse", "noise", "noise+tri", "noise+saw", "noise+tri+saw", "noise+pulse", "noise+tri+pulse", "noise+saw+pulse", "noise+tri+saw+pulse"];
export const controlStep = (control: number): Step => ({
  wave: WAVES[control >> 4], gate: !!(control & 1),
  ...(control & 8 ? { test: true } : {}), ...(control & 4 ? { ring: true } : {}), ...(control & 2 ? { sync: true } : {}),
});
const controlOf = (x: Step): number => Math.max(0, WAVES.indexOf(String(x.wave))) << 4
  | (x.test ? 8 : 0) | (x.ring ? 4 : 0) | (x.sync ? 2 : 0) | (x.gate === false ? 0 : 1);
const sixteen = (x: number): number => x & 0xffff;

/** The voice in the player of the tracker. */
export class TrackerVoice {
  freq = 0;
  note = 48;
  /** The note that the pitch has reached last; speeds in parts of a semitone count from it. */
  last = 48;
  time = 0;
  delay = 0;
  move: RowMove = { kind: "none" };
  closed = false;
  /** The control byte changes only when a command or an explicit wave step writes it. */
  shape: Step = { wave: "none", gate: false };
  private source: WaveSource = { steps: [] };
  private at = 0;
  private frame = 0;
  private ended = true;

  constructor(private readonly tuning: Tuning, private readonly rests: boolean) {}

  clone(): TrackerVoice { return Object.assign(new TrackerVoice(this.tuning, this.rests), this); }

  /** Starts a wave table; its first step plays in the next call. Without a table the waveform stays, or is the one that a note begins with. */
  start(source: WaveSource | undefined, first?: Step): void {
    if (first) this.shape = first;
    Object.assign(this, { source: source ?? { steps: [] }, at: 0, frame: 0, ended: !source?.steps.length });
  }

  /** Has the wave table anything left to do? */
  get running(): boolean { return !this.ended; }

  private units(rate: Rate | undefined): number { return rate ? this.tuning.unitsOf(rate, Math.max(0, Math.min(93, this.last))) : 0; }

  /** Everything but the pitch on which the next calls depend. A portamento that arrives behind the row gets a table of its own there. */
  key(rest: number): string {
    return [this.at, this.frame, this.ended, this.time, this.delay, this.last, controlOf(this.shape), rest].join(":");
  }

  /** The movement of the row in one call: a number of units, or the note of a portamento that arrives. */
  private moved(): number | "note" {
    const m = this.move;
    if (m.kind === "slide") return m.up ? this.units(m.rate) : -this.units(m.rate);
    if (m.kind === "portamento") {
      const way = this.tuning.pitch(this.note) - this.freq, units = m.rate === "immediate" ? Infinity : this.units(m.rate);
      if (Math.abs(way) > units) return Math.sign(way) * units;
      this.time = 0;
      this.last = this.note;
      return way ? "note" : 0;
    }
    if (m.kind === "none" && !m.counts) return 0;
    if (m.kind === "vibrato" && m.own && this.delay) { this.delay--; return 0; }
    const turn = this.time < 128 && this.time > (m.kind === "vibrato" ? m.calls - 2 : 0);
    this.time = ((turn ? 255 - this.time : this.time) + 2) & 255;
    return m.kind !== "vibrato" ? 0 : this.time & 1 ? -this.units(m.rate) : this.units(m.rate);
  }

  /** Plays one call and says it as a step. In the `first` call of a row the movement of a player with rests stands still. */
  call(first: boolean): { step: Step; call: Call } {
    const running = this.running, { note, add, reg, frames, calls: _calls, kept, ...shape } = this.source.steps[this.at] ?? {} as Step;
    if (!this.ended && !kept && !this.frame && shape.wave !== undefined) this.shape = shape;
    const looks = this.closed ? { ...this.shape, gate: false } : this.shape;
    let does: Step = { note: "hold" }, moved = false, set = false;
    if (running && (reg !== undefined || (note !== undefined && note !== "hold"))) {
      if (reg === undefined) this.last = noteOf(String(note), this.note);
      this.freq = reg === undefined ? this.tuning.pitch(this.last) : reg as number;
      this.time = 0;
      does = reg === undefined ? { note } : { reg };
      set = true;
    } else if (!this.ended && add !== undefined) {
      this.freq = sixteen(this.freq + (add as number));
      does = { add };
    } else if (!this.rests || !first) {
      const by = this.moved();
      moved = by !== 0;
      if (by === "note") { this.freq = this.tuning.pitch(this.note); does = { note: "+0" }; }
      else if (by) { this.freq = sixteen(this.freq + by); does = { add: by }; }
    }
    if (!this.ended && ++this.frame >= (frames ?? 1)) {
      this.frame = 0;
      if (++this.at >= this.source.steps.length) { if (this.source.loop === undefined) { this.at = this.source.steps.length - 1; this.ended = true; } else this.at = this.source.loop; }
    }
    return { step: { ...looks, ...does, frames: 1 }, call: { freq: this.freq, control: controlOf(looks), moved, set, running } };
  }

  /** Plays the calls of a row from call `from` of it on. */
  play(calls: number, from = 0): Call[] { return Array.from({ length: Math.max(0, calls - from) }, (_, k) => this.call(k + from === 0).call); }

  /**
   * What the voice does from call `from` of a row with `row` calls on, as a table, when no other command follows. A table
   * with more than `most` steps is cut behind the row: the next row has to say how it goes on.
   */
  weave(row: number, from: number, most: number): { table: { steps: Step[]; loop?: number }; cut: boolean } {
    const voice = this.clone(), steps: Step[] = [], seen = new Map<string, number>();
    let begin: number | undefined;
    for (let k = from; steps.length < 2000; k++) {
      const key = voice.key(this.rests ? k % row : 0);
      begin = seen.get(key);
      if (begin !== undefined) break;
      seen.set(key, steps.length);
      steps.push(voice.call(k % row === 0).step);
    }
    const whole = begin === undefined ? undefined : joined(steps, begin);
    if (whole && whole.steps.length <= most) return { table: whole, cut: false };
    const part = steps.slice(0, row - from), { note: _note, add: _add, reg: _reg, ...shape } = part[part.length - 1]!;
    return { table: joined([...part, { ...shape, note: "hold" }], part.length), cut: true };
  }
}

const alike = (a: Step | undefined, b: Step | undefined): boolean => {
  const text = (x: Step | undefined): string => JSON.stringify(Object.entries(x ?? {}).filter(([k, v]) => k !== "frames" && v !== undefined).sort(([p], [q]) => p < q ? -1 : 1));
  return text(a) === text(b);
};
/** Calls as steps of a table that goes back to call `begin`. */
function joined(calls: Step[], begin: number | undefined): { steps: Step[]; loop?: number } {
  if (begin !== undefined && calls.slice(begin).every((x) => alike(x, calls[begin!]))) { calls.splice(begin + 1); begin = undefined; }
  else if (begin !== undefined) while (alike(calls[begin], calls[calls.length - 1])) calls.push(calls[begin++]!);
  const steps: Step[] = [];
  let loop: number | undefined;
  calls.forEach((step, k) => {
    const before = steps[steps.length - 1];
    if (k === begin) loop = steps.length;
    else if (before && before.frames! < 255 && alike(before, step)) { before.frames!++; return; }
    steps.push({ ...step });
  });
  return { steps, ...(loop === undefined ? {} : { loop }) };
}

export interface PulseTable {
  steps: readonly { value: number; add: boolean; frames: number; fraction?: number }[];
  loop?: number;
  wrap?: boolean;
  continue?: boolean;
}

/** The voice in the player of SIDSource, as far as the wave tables and the notes of the text move it. */
export class TextVoice {
  freq = 0;
  /** Pitch on the tracker's tuning, used to decide whether a different table can help. */
  referenceFreq = 0;
  note = 48;
  /** A slide or glide of the player runs or has run on this note: where the pitch is then is not followed here. */
  lost = false;
  /** So does a vibrato of the player. */
  swings = false;
  /** A vibrato of the player has ended, and nothing has set the pitch since. */
  adrift = false;
  private own: Step = {};
  private override: Step = {};
  width = 0;
  private pulse: PulseTable | undefined;
  private pulseStep = 0;
  private pulseFrame = 0;
  private fraction = 0;

  startPulse(table: PulseTable | undefined, initial?: number): void {
    if (initial !== undefined) {
      if (!table?.continue) this.width = initial;
      this.fraction = 0;
    }
    this.pulse = table;
    this.pulseStep = this.pulseFrame = 0;
  }

  private pulseCall(): void {
    const table = this.pulse, step = table?.steps[this.pulseStep];
    if (!table || !step) return;
    if (step.add) {
      const value = this.width + this.fraction + step.value + (step.fraction ?? 0) / 256;
      this.fraction = value - Math.floor(value);
      this.width = table.wrap ? Math.floor(value) & 4095 : Math.min(4094, Math.max(1, Math.floor(value)));
    } else {
      this.width = step.value;
      this.fraction = (step.fraction ?? 0) / 256;
    }
    if (++this.pulseFrame < step.frames) return;
    this.pulseFrame = 0;
    if (++this.pulseStep >= table.steps.length) this.pulseStep = table.loop ?? table.steps.length;
  }
  gate: boolean | undefined;
  private table: { steps: readonly Step[]; loop?: number } = { steps: [] };
  private at = 0;
  private frame = 0;

  constructor(private readonly tuning: Tuning, private readonly reference = tuning) {}

  clone(): TextVoice { return Object.assign(new TextVoice(this.tuning, this.reference), this); }

  start(table: { steps: readonly Step[]; loop?: number } | undefined): void {
    if (!table) return;
    Object.assign(this, { table, at: 0, frame: 0 });
    if (table.steps[0]?.wave !== undefined) this.override = {};
  }

  /** The waveform of the instrument, for the steps that name none. */
  instrument(wave: unknown): void { this.own = { wave }; this.override = {}; this.gate = undefined; }

  /** A waveform that is set on a held note: until a later step names one. */
  shape(wave: Step): void { this.override = { wave: wave.wave, test: wave.test, ring: wave.ring, sync: wave.sync }; }

  /** The waveform for steps that name none. */
  get base(): Step { return { ...this.own, ...this.override }; }

  /** Begins or ends a vibrato of the player. */
  swing(on: boolean): void { this.adrift ||= this.swings && !on; this.swings = on; }

  /** Plays one call. The pitch is `known` when only tables and notes have made it. */
  call(): { freq: number; referenceFreq: number; control: number; wave: string; width: number; known: boolean; adrift: boolean } {
    const step: Step = this.table.steps[this.at] ?? {}, { note, add, reg } = step;
    if (reg !== undefined || (add === undefined && note !== "hold")) this.adrift = false;
    if (reg !== undefined) this.freq = this.referenceFreq = reg as number;
    else if (add !== undefined) {
      this.freq = sixteen(this.freq + (add as number));
      this.referenceFreq = sixteen(this.referenceFreq + (add as number));
    } else if (note !== "hold") {
      const pitch = noteOf(String(note ?? "+0"), this.note);
      this.freq = this.tuning.pitch(pitch);
      this.referenceFreq = this.reference.pitch(pitch);
    }
    const control = controlOf({ ...this.own, ...step, ...this.override, gate: this.gate ?? step.gate });
    if (++this.frame >= (step.frames ?? step.calls ?? 1)) {
      this.frame = 0;
      if (++this.at >= this.table.steps.length) {
        this.at = this.table.loop ?? Math.max(0, this.table.steps.length - 1);
      }
      if (this.table.steps[this.at]?.wave !== undefined) this.override = {};
    }
    // A step that holds the pitch stops a vibrato of the player.
    this.pulseCall();
    return { freq: this.freq, referenceFreq: this.referenceFreq, control, wave: WAVES[control >> 4]!, width: this.width, known: !this.lost && (!this.swings || note === "hold") && !this.adrift, adrift: this.adrift };
  }
}

/** Does the text play another pitch than the tracker? Rounding makes up to three units. */
export const differs = (a: { freq: number }, b: { freq: number }): boolean => Math.abs(a.freq - b.freq) > 3;
