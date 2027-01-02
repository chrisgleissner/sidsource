// The inverse of the table players: the shortest GoatTracker table program that gives a run of register values.
import { filterCall, frequencyOf, JUMP, KEEP, pulseCall, waveCall, type FilterState, type Program, type PulseState, type Row, type WaveState } from "./gtPlayer.js";
import { NEAR, sameFreq, type VoiceTarget } from "./target.js";

// ---- Wave table ----

/** What a run of calls of a voice has to give. `restart` is the call from which the player holds the gate closed. */
export interface WaveRun { target: VoiceTarget; from: number; to: number; restart: number; envelope: boolean; ties?: ReadonlyMap<number, Tie> }
/** A note that a row with tone portamento 0 changes without an attack; until `until` the row's command is in force. */
export interface Tie { note: number; until: number }

/** The differences of a program over a run; `limit` ends the comparison early. The state is advanced to the end of the run. */
export function waveErrors(s: WaveState, run: WaveRun, limit = Infinity, where?: (call: number, kind: "control" | "freq" | "envelope") => void): number {
  let errors = 0;
  const { target: t, ties } = run;
  let tied = -1, until = -1;
  for (let c = run.from; c < run.to && errors <= limit; c++) {
    const tie = ties?.get(c);
    if (tie) { s.note = tie.note; tied = c; until = tie.until; }
    waveCall(s, c < until && c > tied);
    const closed = c >= run.restart, control = closed ? s.wave & 0xfe : s.wave;
    if (control !== t.control[c]) { errors++; where?.(c, "control"); }
    if (t.control[c]! & 0xf0 && !sameFreq(t.freq[c]!, s.freq)) { errors++; where?.(c, "freq"); }
    if (run.envelope && !closed) { if (s.ad !== t.ad[c]) { errors++; where?.(c, "envelope"); } if (s.sr !== t.sr[c]) { errors++; where?.(c, "envelope"); } }
  }
  return errors;
}

interface Op { left?: number; right?: number }
const empty = (op: Op): boolean => op.left === undefined && op.right === undefined;
const keyOf = (op: Op): string => `${op.left ?? ""}/${op.right ?? ""}`;

let nearestCache: Map<number, number> | undefined;
/** The note of the player's table that sounds like a frequency, or -1. */
export function noteOf(freq: number): number {
  nearestCache ??= new Map();
  let note = nearestCache.get(freq);
  if (note === undefined) {
    note = -1;
    for (let n = 1; n < 96; n++) if (sameFreq(freq, frequencyOf(n)) && (note < 0 || Math.abs(frequencyOf(n) - freq) < Math.abs(frequencyOf(note) - freq))) note = n;
    nearestCache.set(freq, note);
  }
  return note;
}

const relative = (note: number, base: number): number | undefined => { const d = note - base; return d >= 0 && d < 0x60 ? d : d < 0 && d >= -0x20 ? d & 0x7f : undefined; };

/** One operation for each call of a run. `absolute` tells for a call whether its note is the same for every pitch. */
function operations(start: WaveState, run: WaveRun, glide: boolean, hold: boolean, absolute: (call: number) => boolean): Op[] {
  const { target: t } = run, out: Op[] = [];
  let { wave, freq, ad, sr } = start;
  let last: number | undefined, note0 = start.note;
  for (let c = run.from; c < run.to; c++) {
    note0 = run.ties?.get(c)?.note ?? note0;
    const control = t.control[c]!, op: Op = {}, closed = c >= run.restart;
    const newWave = closed ? (control & 0xfe) !== (wave & 0xfe) : control !== wave;
    if (newWave) {
      wave = control;
      // The relocated table takes $D0 to $DF for commands, and a silent $00 for no change when no row of the song is a delay.
      op.left = control >= 0xd0 || control === 0 ? 0xf7 : control < 0x10 ? 0xe0 | control : control;
      if (op.left === 0xf7) { op.right = control; out.push(op); continue; }
    }
    const heard = (control & 0xf0) !== 0, wanted = t.freq[c]!;
    if (heard && (hold || !sameFreq(wanted, freq) || (glide && Math.abs(wanted - freq) > 0))) {
      const slide = (): boolean => {
        if (newWave) return false;
        const exact = ((wanted - freq + 0x8000) & 0xffff) - 0x8000;
        const d = last !== undefined && sameFreq(wanted, (freq + last) & 0xffff) ? last : exact;
        if (d === 0 || Math.abs(d) > 0x7fff) return false;
        op.left = d > 0 ? 0xf1 : 0xf2; op.right = Math.abs(d); freq = (freq + d) & 0xffff; last = d;
        return true;
      };
      const pitch = (): boolean => {
        const note = noteOf(wanted);
        if (note < 0) return false;
        const rel = relative(note, note0);
        op.right = absolute(c) || rel === undefined ? 0x80 | note : rel;
        freq = frequencyOf(note); last = undefined;
        return true;
      };
      if (glide && !sameFreq(wanted, freq) ? !slide() && !pitch() : !pitch() && !sameFreq(wanted, freq)) { if (!glide) slide(); }
    }
    if (run.envelope && !closed && empty(op)) {
      if (t.ad[c] !== ad) { ad = t.ad[c]!; op.left = 0xf5; op.right = ad; } else if (t.sr[c] !== sr) { sr = t.sr[c]!; op.left = 0xf6; op.right = sr; }
    }
    out.push(op);
  }
  return out;
}

/** The rows of a run of operations; calls without one become delays. A run of `tail` idle calls at the end is kept. */
function rowsOf(ops: readonly Op[], tail: boolean): Row[] {
  const rows: Row[] = [];
  let idle = 0;
  const wait = (calls: number) => { while (calls > 0) { const n = Math.min(16, calls); rows.push([n - 1, KEEP]); calls -= n; } };
  for (const op of ops) {
    if (empty(op)) { idle++; continue; }
    if (op.left === undefined) {
      // A delay row sets its note in the call after the delay.
      const merged = Math.min(15, idle);
      wait(idle - merged);
      rows.push([merged, op.right!]);
    } else { wait(idle); rows.push([op.left, op.right ?? KEEP]); }
    idle = 0;
  }
  if (tail) wait(idle);
  return rows;
}

const MAX_PERIOD = 128;
/** The shortest form of a run of operations: a start, and a loop or a stop. */
function folded(ops: readonly Op[]): Row[] {
  const keys = ops.map(keyOf), n = keys.length;
  const stop = rowsOf(ops, false);
  let best: Row[] = [...stop, [JUMP, 0]];
  for (let q = 1; q <= Math.min(MAX_PERIOD, n - 1); q++) {
    let p = n - q;
    while (p > 0 && keys[p - 1] === keys[p - 1 + q]) p--;
    if (n - p <= q || p + q > n) continue;
    if (ops.slice(p, p + q).every(empty)) continue;
    const head = rowsOf(ops.slice(0, p), true), loop = rowsOf(ops.slice(p, p + q), true);
    if (head.length + loop.length + 1 < best.length) best = [...head, ...loop, [JUMP, head.length + 1]];
  }
  return best;
}

export const copyWave = (s: WaveState): WaveState => ({ ...s });
export const startWave = (s: WaveState, program: Program): WaveState => ({ ...s, program, row: 0, waited: 0 });

/** Weighs the differences of a program, in all notes that it serves, against the rows that it takes. */
export interface Weight { notes: number; row: number }
const costOf = (errors: number, rows: number, w: Weight): number => errors * w.notes + rows * w.row;

/**
 * The best program for a run. It is also tried without the calls of the hard restart, in which a loop may go on, and with a shorter
 * start of the run, so that a note that changes near its end keeps its loop. `follow`: the pitch follows later tied notes.
 */
export function planWave(start: WaveState, run: WaveRun, follow: boolean, absolute: (call: number) => boolean, weight: Weight): { program: Row[]; errors: number } {
  let best: { program: Row[]; errors: number } | undefined;
  for (const glide of [false, true]) for (const hold of follow ? [true, false] : [false, true]) {
    const ops = operations(start, run, glide, hold, absolute), open = Math.min(run.to, run.restart) - run.from;
    for (const length of new Set([ops.length, open, open - 1, open >> 1, open >> 2, 12, 6])) {
      if (length < 1 || length > ops.length) continue;
      const program = folded(ops.slice(0, length));
      if (program.length > 120) continue;
      const room = best ? (costOf(best.errors, best.program.length, weight) - program.length * weight.row) / weight.notes : Infinity;
      if (room < 0) continue;
      const errors = waveErrors(startWave(start, program), run, room);
      if (!best || costOf(errors, program.length, weight) < costOf(best.errors, best.program.length, weight) - (follow && !hold ? 1 : 0)) best = { program, errors };
    }
  }
  return best ?? { program: [[JUMP, 0]], errors: Infinity };
}

// ---- Pulse table ----

/** What a run of calls has to give; the player leaves out the calls for which `skipped` is true. */
export interface PulseRun { target: VoiceTarget; from: number; to: number; skipped: (call: number) => boolean }
const heardWidth = (t: VoiceTarget, c: number): boolean => (t.control[c]! & 0x40) !== 0;

export function pulseErrors(s: PulseState, run: PulseRun, limit = Infinity, tolerance = NEAR): number {
  let errors = 0;
  for (let c = run.from; c < run.to && errors <= limit; c++) {
    if (!run.skipped(c)) pulseCall(s);
    if (heardWidth(run.target, c) && Math.abs(s.width - run.target.width[c]!) > tolerance) errors++;
  }
  return errors;
}

/** Entries that follow the widths within a tolerance, each as long as possible. `strict` also judges the calls that the player skips. */
function pulseEntries(run: PulseRun, tolerance: number, strict: boolean, start?: number): Row[] {
  const { target: t, skipped } = run, rows: Row[] = [];
  let c = run.from, width = start;
  const cared = (at: number) => heardWidth(t, at) && (strict || !skipped(at));
  while (c < run.to) {
    while (c < run.to && skipped(c)) c++;
    if (c >= run.to) break;
    let ahead = c;
    while (ahead < run.to && !heardWidth(t, ahead)) ahead++;
    if (ahead >= run.to) break;
    if (width === undefined) { width = t.width[ahead]!; rows.push([0x80 | (width >> 8), width & 0xff]); c++; continue; }
    let run1 = { calls: 0, end: c, speed: 0, width, miss: Infinity };
    for (let speed = -128; speed < 128; speed++) {
      let w = width, calls = 0, at = c, last = { calls: 0, end: c, width: w }, miss = 0, seen = 0;
      for (; at < run.to && calls < 127; at++) {
        if (!skipped(at)) { calls++; w = (w + speed) & 0xfff; }
        if (cared(at)) { const d = Math.abs(w - t.width[at]!); if (d > tolerance) break; miss += d; seen++; }
        if (!skipped(at)) last = { calls, end: at + 1, width: w };
        else last.end = at + 1;
      }
      const mean = seen ? miss / seen : 0;
      if (last.calls && (last.end > run1.end || (last.end === run1.end && (mean < run1.miss || (mean === run1.miss && Math.abs(speed) < Math.abs(run1.speed)))))) run1 = { ...last, speed, miss: mean };
    }
    if (run1.calls > 1 || (run1.calls === 1 && run1.end >= run.to)) { rows.push([run1.calls, run1.speed & 0xff]); width = run1.width; c = run1.end; } else {
      width = t.width[c]!; rows.push([0x80 | (width >> 8), width & 0xff]); c++;
    }
    if (rows.length > 120) break;
  }
  return rows;
}

const startPulse = (program: Program, width = 0): PulseState => ({ program, row: 0, left: 0, width });

/** The pulse program with the fewest differences and the fewest rows; a loop replaces entries that repeat. */
export function planPulse(run: PulseRun, maxRows: number, weight: Weight): { program: Row[]; errors: number } {
  let best: { program: Row[]; errors: number } | undefined;
  const offer = (program: Row[]) => {
    if (program.length > maxRows) return;
    const room = best ? (costOf(best.errors, best.program.length, weight) - program.length * weight.row) / weight.notes : Infinity;
    if (room < 0) return;
    const errors = pulseErrors(startPulse(program), run, room);
    if (!best || costOf(errors, program.length, weight) < costOf(best.errors, best.program.length, weight)) best = { program, errors };
  };
  offer([[JUMP, 0]]);
  for (const tolerance of [2, 6, 12, NEAR]) for (const strict of [true, false]) {
    const rows = pulseEntries(run, tolerance, strict);
    if (!rows.length) continue;
    const trailing = rows.slice(-1)[0]!;
    offer([...(trailing[0] < 0x80 && trailing[1] === 0 ? rows.slice(0, -1) : rows), [JUMP, 0]]);
    for (let end = 2; end <= Math.min(rows.length, 24); end++) for (let to = 0; to < end; to++) offer([...rows.slice(0, end), [JUMP, to + 1]]);
  }
  return best!;
}

// ---- Filter table ----

/** The filter values of a run of calls: the high cutoff register, resonance with routes, and the mode bits. */
export interface FilterTarget { cutoff: number[]; control: number[]; type: number[] }
export interface FilterRun { target: FilterTarget; from: number; to: number }

export function filterErrors(s: FilterState, run: FilterRun, limit = Infinity): number {
  let errors = 0;
  for (let c = run.from; c < run.to && errors <= limit; c++) {
    filterCall(s);
    const routed = ((run.target.control[c]! | s.control) & 7) !== 0;
    if (routed && Math.abs(s.cutoff * 8 - run.target.cutoff[c]!) > NEAR) errors++;
    if (routed && s.control !== run.target.control[c]) errors++;
    if (s.type !== run.target.type[c]) errors++;
  }
  return errors;
}

/** The filter program with the fewest differences and the fewest rows, from a known state. */
export function planFilter(start: FilterState, run: FilterRun, maxRows: number): { program: Row[]; errors: number } {
  const { target: t } = run;
  const entries = (tolerance: number, reset: boolean): Row[] => {
    const rows: Row[] = [];
    let { cutoff, control, type } = start, c = run.from, first = reset;
    while (c < run.to && rows.length <= maxRows) {
      const routed = (at: number) => (t.control[at]! & 7) !== 0;
      const value = (at: number) => Math.min(255, Math.round(t.cutoff[at]! / 8));
      if (first || control !== t.control[c] || type !== t.type[c]) {
        control = t.control[c]!; type = t.type[c]!; rows.push([0x80 | type, control]);
        if (routed(c) && (first || Math.abs(cutoff * 8 - t.cutoff[c]!) > tolerance)) { cutoff = value(c); rows.push([0, cutoff]); }
        first = false; c++; continue;
      }
      let best = { end: c, speed: 0, cutoff, miss: Infinity };
      for (let speed = -128; speed < 128; speed++) {
        let v = cutoff, at = c, miss = 0;
        for (; at < run.to && at - c < 127; at++) {
          if (control !== t.control[at] || type !== t.type[at]) break;
          const next = (v + speed) & 0xff;
          if (routed(at)) { const d = Math.abs(next * 8 - t.cutoff[at]!); if (d > tolerance) break; miss += d; }
          v = next;
        }
        miss /= Math.max(1, at - c);
        if (at > best.end || (at === best.end && at > c && miss < best.miss)) best = { end: at, speed, cutoff: v, miss };
      }
      if (best.end - c > 1 || (best.end > c && best.end >= run.to)) { rows.push([best.end - c, best.speed & 0xff]); cutoff = best.cutoff; c = best.end; } else { cutoff = value(c); rows.push([0, cutoff]); c++; }
    }
    return rows;
  };
  let best: { program: Row[]; errors: number } | undefined;
  const offer = (program: Row[]) => {
    if (program.length > maxRows) return;
    const errors = filterErrors({ ...start, program, row: 0, left: 0 }, run, best?.errors);
    if (!best || errors < best.errors || (errors === best.errors && program.length < best.program.length)) best = { program, errors };
  };
  offer([[JUMP, 0]]);
  for (const reset of [true, false]) for (const tolerance of [4, 8, NEAR]) {
    const rows = entries(tolerance, reset);
    const trailing = rows.slice(-1)[0];
    offer([...(trailing && trailing[0] > 0 && trailing[0] < 0x80 && trailing[1] === 0 ? rows.slice(0, -1) : rows), [JUMP, 0]]);
    for (let end = 2; end <= Math.min(rows.length, 24); end++) for (let to = 0; to < end; to++) if (rows[end]?.[0] !== 0 || end === rows.length) offer([...rows.slice(0, end), [JUMP, to + 1]]);
  }
  return best!;
}
