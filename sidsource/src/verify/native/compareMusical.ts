// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/** The musical comparison (section 4): the SID registers at the end of each player call. */

import { callEntry, callWrites, SID_REGISTERS } from "./execution.js";
import { decideHorizon } from "./horizon.js";
import { lengthDifference } from "./pairDifference.js";
import { divergence, inspectPair, isSilent, leadInGate, setsGate, sidCount, summary, type RunPair } from "./compareRegister.js";
import type {
  Divergence, Execution, Horizon, InconclusiveReason, MusicalOptions, MusicalResult, RestartWindow, SubtunePair,
} from "./types.js";

export const TOLERANCES = { cents: 5, frequencyUnits: 1, pulse: 8, cutoff: 4, restartCalls: 3 } as const;

type Call = {
  /** Sequences of changed values within the call: gate and test bit per voice, and the volume register of each SID. */
  gate: number[][];
  test: number[][];
  volume: number[][];
  gateOn: boolean[];
  /** Cycle of the last write of each register. */
  last: Map<number, number>;
};

/** Applies the writes of a call to `state` (25 registers for each SID). */
function play(run: Execution, call: number, state: Uint8Array): Call {
  const voices = (state.length / SID_REGISTERS) * 3;
  const empty = (n: number) => Array.from({ length: n }, (): number[] => []);
  const result: Call = { gate: empty(voices), test: empty(voices), volume: empty(voices / 3), gateOn: new Array<boolean>(voices).fill(false), last: new Map() };
  const { from, to, shift } = callWrites(run, call);
  for (let i = from; i < to; i++) {
    const sid = run.sid[i]!, reg = run.register[i]!, value = run.value[i]!;
    const at = sid * SID_REGISTERS + reg;
    const old = state[at]!;
    state[at] = value;
    result.last.set(at, run.cycle[i]! + shift);
    if (reg < 21 && reg % 7 === 4) {
      const voice = sid * 3 + Math.floor(reg / 7);
      if ((old ^ value) & 1) result.gate[voice]!.push(value & 1);
      if ((old ^ value) & 8) result.test[voice]!.push(value & 8);
      if (value & ~old & 1) result.gateOn[voice] = true;
    } else if (reg === 24 && old !== value) {
      result.volume[sid]!.push(value);
    }
  }
  return result;
}

/** Marks the calls inside the hard restart window before each gate-on of a voice. */
function restartCalls(run: Execution, sids: number, end: number, window: RestartWindow | undefined, subtune: number): Uint8Array {
  const voices = sids * 3;
  const marked = new Uint8Array(Math.max(0, end + 1) * voices);
  if (!window) return marked;
  const state = new Uint8Array(sids * SID_REGISTERS);
  const last = run.loop ? end + TOLERANCES.restartCalls : Math.min(run.calls, end + TOLERANCES.restartCalls);
  for (let call = 0; call <= last; call++) {
    const { gateOn } = play(run, call, state);
    for (let voice = 0; voice < voices; voice++) {
      if (!gateOn[voice]) continue;
      const sid = Math.floor(voice / 3), base = sid * SID_REGISTERS + (voice % 3) * 7;
      const length = window({ sid, voice: voice % 3, call, attackDecay: state[base + 5]!, sustainRelease: state[base + 6]! }, subtune);
      if (!Number.isInteger(length) || length < 0 || length > TOLERANCES.restartCalls) throw new Error(`restart window of ${length} calls`);
      for (let n = Math.max(1, call - length); n < call && n <= end; n++) marked[n * voices + voice] = 1;
    }
  }
  return marked;
}

/** What is exempt until when (V26). Calls are numbered like those of the reference. */
type Idle = {
  /** For each voice the first call with a gate-on in either execution; `Infinity` for a voice that is never gated. */
  voice: number[];
  /** For each SID, the calls before this one do not compare filter mode, voice 3 off and volume; 0 when every call does. */
  volume: number[];
};

function idleCalls(pair: RunPair, sids: number, end: number): Idle {
  const voice = new Array<number>(sids * 3).fill(Infinity);
  const sides = ([[pair.reference, 0], [pair.candidate, pair.alignment]] as const).map(([run, shift]) => {
    const state = new Uint8Array(sids * SID_REGISTERS);
    /** For each SID the calls of the first two changes of $D418. */
    const changes = Array.from({ length: sids }, (): number[] => []);
    const last = run.loop ? end + shift : Math.min(run.calls, end + shift);
    for (let n = 0; n <= last; n++) {
      const call = n === 0 ? 0 : n - shift;
      const { gateOn, volume } = play(run, n, state);
      gateOn.forEach((on, v) => { if (on) voice[v] = Math.min(voice[v]!, call); });
      volume.forEach((values, sid) => { if (changes[sid]!.length < 2) changes[sid]!.push(...values.slice(0, 2).map(() => call)); });
    }
    return changes;
  });
  const volume = Array.from({ length: sids }, (_, sid) => {
    const gated = Math.min(...voice.slice(sid * 3, sid * 3 + 3));
    return sides.some((changes) => changes[sid]!.length > 1 && changes[sid]![1]! < gated) ? 0 : gated;
  });
  return { voice, volume };
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

function frequencyAgrees(a: number, b: number): boolean {
  if (Math.abs(a - b) <= TOLERANCES.frequencyUnits) return true;
  return a > 0 && b > 0 && Math.abs(1200 * Math.log2(b / a)) <= TOLERANCES.cents;
}

type Subtune = { compared: number; restartDifferences: number; idleDifferences: number; divergence?: Divergence };

function compareSubtune(pair: RunPair, horizon: Horizon, options: MusicalOptions): Subtune {
  const { reference, candidate, alignment } = pair;
  const sids = sidCount(pair), voices = sids * 3;
  const a = new Uint8Array(sids * SID_REGISTERS), b = new Uint8Array(a.length);
  const result: Subtune = { compared: 0, restartDifferences: 0, idleDifferences: 0 };
  const idle = idleCalls(pair, sids, horizon.calls);
  // A voice that is first gated late in a loop is compared from then on. The calls before it repeat after one period of
  // both loops, so the range reaches one such period from the last first gate-on (V41).
  const end = horizon.complete ? Math.max(horizon.calls, ...idle.voice.filter(Number.isFinite).map((call) => call + horizon.loopCalls! - 1)) : horizon.calls;
  const windowA = restartCalls(reference, sids, end, options.restartWindows?.reference, pair.index);
  const windowB = restartCalls(candidate, sids, end + alignment, options.restartWindows?.candidate, pair.index);
  play(reference, 0, a);
  play(candidate, 0, b);
  result.divergence = leadInGate(pair, "reference", 0, a) ?? leadInGate(pair, "candidate", 0, b);
  if (result.divergence) return result;

  for (let n = 1; n <= Math.abs(alignment); n++) {
    const late = alignment > 0 ? candidate : reference;
    if (n > late.calls && !late.loop) break;
    const { gateOn, last } = play(late, n, alignment > 0 ? b : a);
    const voice = gateOn.indexOf(true);
    if (voice >= 0) {
      const sid = Math.floor(voice / 3), register = (voice % 3) * 7 + 4;
      const cycle = last.get(sid * SID_REGISTERS + register)!;
      result.divergence = alignment > 0
        ? divergence(pair, n - alignment, "extra-write", { sid, register, candidate: cycle })
        : divergence(pair, n, "missing-write", { sid, register, reference: cycle });
      return result;
    }
    result.divergence = leadInGate(pair, alignment > 0 ? "candidate" : "reference", n, alignment > 0 ? b : a);
    if (result.divergence) return result;
  }

  for (let call = Math.max(1, 1 - alignment); call <= end; call++) {
    const x = play(reference, call, a), y = play(candidate, call + alignment, b);
    let found: Divergence | undefined;
    const fail = (sid: number, register: number, expected: number, observed: number) => {
      const at = sid * SID_REGISTERS + register;
      found ??= divergence(pair, call, "value", {
        sid, register, expected, observed,
        reference: x.last.get(at) ?? callEntry(reference, call),
        candidate: y.last.get(at) ?? callEntry(candidate, call + alignment),
      });
    };
    for (let sid = 0; sid < sids; sid++) {
      const base = sid * SID_REGISTERS;
      // A voice is exempt while it is idle and neither syncs nor ring modulates a voice that is compared (V26).
      const compared = [0, 1, 2].map((v) => call >= idle.voice[sid * 3 + v]!);
      for (let pass = 0; pass < 2; pass++) {
        for (let v = 0; v < 3; v++) {
          const next = base + ((v + 1) % 3) * 7 + 4;
          if (compared[(v + 1) % 3] && (a[next]! | b[next]!) & 6) compared[v] = true;
        }
      }
      const skip = (differs: boolean) => { if (differs) result.idleDifferences++; };
      for (let v = 0; v < 3; v++) {
        const voice = sid * 3 + v, r = base + v * 7;
        const p = a[r + 4]!, q = b[r + 4]!;
        const restart = windowA[call * voices + voice] === 1 && windowB[(call + alignment) * voices + voice] === 1 && !((p | q) & 1);
        const excusable = (register: number, expected: number, observed: number) => {
          if (!compared[v]) result.idleDifferences++;
          else if (restart) result.restartDifferences++;
          else fail(sid, register, expected, observed);
        };
        result.compared++;
        if ((p ^ q) & 1) fail(sid, v * 7 + 4, p, q);
        if ((p ^ q) & 0xfe) excusable(v * 7 + 4, p, q);
        for (const e of [5, 6]) if (a[r + e] !== b[r + e]) excusable(v * 7 + e, a[r + e]!, b[r + e]!);
        // The voice is the sync or ring source of the next one (V25).
        const next = base + ((v + 1) % 3) * 7 + 4;
        const source = ((a[next]! | b[next]!) & 6) !== 0;
        const f = a[r]! | (a[r + 1]! << 8), g = b[r]! | (b[r + 1]! << 8);
        if ((source || ((p & 0xf0) !== 0 && !(p & 8))) && !frequencyAgrees(f, g)) excusable(v * 7, f, g);
        const pw = a[r + 2]! | ((a[r + 3]! & 15) << 8), qw = b[r + 2]! | ((b[r + 3]! & 15) << 8);
        if (p & 0x40 && Math.abs(pw - qw) > TOLERANCES.pulse) excusable(v * 7 + 2, pw, qw);
        // Repeated changes within one call (V22).
        const gx = x.gate[voice]!, gy = y.gate[voice]!;
        if ((gx.length > 1 || gy.length > 1) && !same(gx, gy)) fail(sid, v * 7 + 4, p, q);
        const tx = x.test[voice]!, ty = y.test[voice]!;
        if ((tx.length > 1 || ty.length > 1) && !same(tx, ty)) excusable(v * 7 + 4, p, q);
      }
      const cutoff = (s: Uint8Array) => (s[base + 21]! & 7) | (s[base + 22]! << 3);
      const routed = ((a[base + 23]! | b[base + 23]!) & 7) !== 0;
      if (routed && Math.abs(cutoff(a) - cutoff(b)) > TOLERANCES.cutoff) fail(sid, 22, cutoff(a), cutoff(b));
      // Resonance with a routed voice, the routing bits of the compared voices, and that of the external input.
      const p = a[base + 23]!, q = b[base + 23]!;
      const mask = compared.reduce((bits, on, v) => (on ? bits | (1 << v) : bits), (routed ? 0xf0 : 0) | 8);
      if ((p ^ q) & mask) fail(sid, 23, p, q);
      else skip(p !== q);
      if (call < idle.volume[sid]!) skip(a[base + 24] !== b[base + 24]);
      else if (a[base + 24] !== b[base + 24]) fail(sid, 24, a[base + 24]!, b[base + 24]!);
      const vx = x.volume[sid]!, vy = y.volume[sid]!;
      if ((vx.length > 1 || vy.length > 1) && !same(vx, vy)) fail(sid, 24, a[base + 24]!, b[base + 24]!);
    }
    if (found) {
      result.divergence = found;
      break;
    }
  }
  return result;
}

export function compareMusical(pairs: readonly SubtunePair[], options: MusicalOptions = {}): MusicalResult {
  const result: MusicalResult = { status: "INCONCLUSIVE", compared: 0, restartDifferences: 0, idleDifferences: 0, tolerances: { ...TOLERANCES }, subtunes: [] };
  let reason: InconclusiveReason | undefined, message: string | undefined, mismatch: string | undefined;
  for (const input of pairs) {
    const gate = inspectPair(input);
    if (gate.reason && !reason) ({ reason, message } = gate);
    if (!gate.pair || gate.mismatch) {
      if (gate.mismatch) {
        mismatch ??= gate.mismatch;
        result.firstDivergence ??= divergence(gate.pair!, 0, "timing");
      }
      result.subtunes.push(summary(input));
      continue;
    }
    const horizon = decideHorizon(gate.pair.reference, gate.pair.candidate, input.alignment, options.limitCalls);
    result.subtunes.push(summary(input, horizon, !gate.reason && isSilent(gate.pair, horizon)));
    const length = lengthDifference(gate.pair, options.limitCalls);
    // A subtune without a gate in both executions is left out of this check; `register` and `audio` compare it (V44).
    if (!setsGate(gate.pair, horizon)) {
      result.firstDivergence ??= length;
      continue;
    }
    const sub = compareSubtune(gate.pair, horizon, options);
    result.compared += sub.compared;
    result.restartDifferences += sub.restartDifferences;
    result.idleDifferences += sub.idleDifferences;
    result.firstDivergence ??= sub.divergence ?? length;
  }
  if (mismatch) {
    result.status = "FAIL";
    result.message = mismatch;
  } else if (result.firstDivergence) {
    result.status = "FAIL";
  } else {
    delete result.firstDivergence;
    if (reason || result.compared === 0) {
      result.reason = reason ?? "empty-comparison";
      if (message) result.message = message;
    } else {
      result.status = "PASS";
    }
  }
  return result;
}
