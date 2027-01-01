// The pitch of a voice call by call, twice: what the player of the tracker does, and what the written text says. `lift`
// compares the two in every row, so that a movement which the text leaves out or says wrongly is named as a loss.
import type { Rate } from "../project/model.js";

export type Step = Record<string, unknown> & { frames?: number; calls?: number };
/** The wave table of a tracker as steps. With `stands` its last step sets the pitch again in every call. */
export interface WaveSource { steps: readonly Step[]; loop?: number; stands?: boolean }
/** What a row does to the pitch. `own` is the vibrato of the instrument, which waits before it begins. */
export type RowMove =
  | { kind: "none"; /** The counter of the vibrato goes on. */ counts?: boolean }
  | { kind: "slide"; rate?: Rate; up: boolean }
  | { kind: "vibrato"; rate: Rate; calls: number; own?: boolean }
  | { kind: "portamento"; rate: Rate | "immediate" };
export interface Tuning { pitch(note: number): number; unitsOf(rate: Rate, note: number): number }
/** One call: the register, what sounds, whether the row has moved the pitch, and whether the wave table still has something to do. */
export interface Call { freq: number; wave: string; moved: boolean; set: boolean; running: boolean }

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const ABSOLUTE = new Map(Array.from({ length: 128 }, (_, n) => [`${NAMES[n % 12]}${Math.floor(n / 12)}`, n]));
/** The note that a step names: relative to `note`, or absolute. */
const noteOf = (text: string, note: number): number => /^[+-]\d+$/.test(text) ? note + Number(text) : ABSOLUTE.get(text) ?? note;
const waveOf = (x: Step): string => [x.wave, x.test ? "test" : "", x.ring ? "ring" : "", x.sync ? "sync" : ""].join(" ");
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
  /** The waveform of a command, until the table names one. */
  given: Step | undefined;
  private looks: Step = {};
  /** The waveform that sounds now. */
  get shape(): Step { return { ...this.looks, ...this.given }; }
  private source: WaveSource = { steps: [] };
  private at = 0;
  private frame = 0;
  private ended = true;

  constructor(private readonly tuning: Tuning, private readonly rests: boolean) {}

  clone(): TrackerVoice { return Object.assign(new TrackerVoice(this.tuning, this.rests), this); }

  /** Starts a wave table; its first step plays in the next call. Without a table the waveform stays, or is the one that a note begins with. */
  start(source: WaveSource | undefined, first?: Step): void {
    this.looks = first ?? this.shape;
    Object.assign(this, { source: source ?? { steps: [] }, at: 0, frame: 0, ended: !source?.steps.length, given: undefined });
  }

  /** Has the wave table anything left to do? */
  get running(): boolean { return !this.ended || this.source.stands === true; }

  private units(rate: Rate | undefined): number { return rate ? this.tuning.unitsOf(rate, Math.max(0, Math.min(93, this.last))) : 0; }

  /** Everything but the pitch on which the next calls depend. A portamento that arrives behind the row gets a table of its own there. */
  key(rest: number): string {
    return [this.at, this.frame, this.ended, this.time, this.delay, this.last, this.given ? 1 : 0, rest].join(":");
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
    if (!this.ended && !kept) this.given = undefined;
    if (Object.keys(shape).length) this.looks = shape;
    const looks = this.shape;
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
    return { step: { ...looks, ...does, frames: 1 }, call: { freq: this.freq, wave: waveOf(looks), moved, set, running } };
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

/** The voice in the player of SIDSource, as far as the wave tables and the notes of the text move it. */
export class TextVoice {
  freq = 0;
  note = 48;
  /** A slide or glide of the player runs or has run on this note: where the pitch is then is not followed here. */
  lost = false;
  /** So does a vibrato of the player. */
  swings = false;
  /** A vibrato of the player has ended, and nothing has set the pitch since. */
  adrift = false;
  private own: Step = {};
  private wave: Step = {};
  private looks: Step = {};
  private fresh = false;
  private table: { steps: readonly Step[]; loop?: number } = { steps: [] };
  private at = 0;
  private frame = 0;
  private held = false;

  constructor(private readonly tuning: Tuning) {}

  clone(): TextVoice { return Object.assign(new TextVoice(this.tuning), this); }

  start(table: { steps: readonly Step[]; loop?: number } | undefined): void { if (table) Object.assign(this, { table, at: 0, frame: 0, held: false }); }

  /** The waveform of the instrument, for the steps that name none. */
  instrument(wave: unknown): void { this.own = this.wave = this.looks = { wave }; }

  /** A waveform that is set on a held note: until a later step names one. */
  shape(wave: Step): void { this.looks = this.wave = { ...this.wave, ...wave }; this.fresh = true; }

  /** The waveform for steps that name none. */
  get base(): Step { return this.wave; }

  /** Begins or ends a vibrato of the player. */
  swing(on: boolean): void { this.adrift ||= this.swings && !on; this.swings = on; }

  /** Plays one call. The pitch is `known` when only tables and notes have made it. */
  call(): { freq: number; wave: string; known: boolean; adrift: boolean } {
    const step: Step = this.table.steps[this.at] ?? {}, { note, add, reg } = step;
    if (reg !== undefined || (add === undefined && note !== "hold")) this.adrift = false;
    if (reg !== undefined) this.freq = reg as number;
    else if (add !== undefined) this.freq = sixteen(this.freq + (add as number));
    else if (note !== "hold") this.freq = this.tuning.pitch(noteOf(String(note ?? "+0"), this.note));
    // The last step begins again in each call.
    if ((!this.frame || this.held) && !this.fresh) {
      if (step.wave !== undefined) this.wave = this.own;
      this.looks = step.wave === undefined ? this.wave : step;
    }
    this.fresh = false;
    const wave = waveOf(this.looks);
    if (!this.held && ++this.frame >= (step.frames ?? step.calls ?? 1)) {
      this.frame = 0;
      if (++this.at >= this.table.steps.length) { if (this.table.loop === undefined) { this.at = Math.max(0, this.table.steps.length - 1); this.held = true; } else this.at = this.table.loop; }
    }
    // A step that holds the pitch stops a vibrato of the player.
    return { freq: this.freq, wave, known: !this.lost && (!this.swings || note === "hold") && !this.adrift, adrift: this.adrift };
  }
}

/** Does the text play another pitch than the tracker? Rounding makes up to three units. */
export const differs = (a: { freq: number }, b: { freq: number }): boolean => { const by = Math.abs(a.freq - b.freq); return Math.min(by, 65536 - by) > 3; };
