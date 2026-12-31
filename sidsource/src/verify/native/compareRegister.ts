// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/** The register comparison (section 5) and the parts of a comparison that the musical one shares. */

import { callEntry, callWrites, DEFAULT_LIMIT_CALLS, SID_REGISTERS } from "./execution.js";
import { decideHorizon } from "./horizon.js";
import type {
  CompareNativeOptions, Divergence, DivergenceKind, Execution, Horizon, InconclusiveReason, RegisterLevel, RegisterResult,
  Status, SubtunePair, SubtuneSummary,
} from "./types.js";

export const CYCLE_TOLERANCE = 2_000;
export const REGISTER_LEVELS: readonly RegisterLevel[] = ["cycle", "call", "tolerance"];

export type RunPair = SubtunePair & { reference: Execution; candidate: Execution };

/** The place of a difference; `register` is the SID register and `sid` counts from 0 here. */
export function divergence(
  pair: RunPair, call: number, kind: DivergenceKind,
  at: { sid?: number; register?: number; expected?: number; observed?: number; reference?: number; candidate?: number } = {},
): Divergence {
  const candidateCall = call === 0 ? 0 : call + pair.alignment;
  const reference = at.reference ?? (call >= 0 ? callEntry(pair.reference, call) : undefined);
  const candidate = at.candidate ?? (candidateCall >= 0 ? callEntry(pair.candidate, candidateCall) : undefined);
  return {
    subtune: pair.index,
    call,
    cycle: { ...(reference !== undefined ? { reference } : {}), ...(candidate !== undefined ? { candidate } : {}) },
    seconds: (reference ?? 0) / pair.reference.frequency,
    ...(at.sid !== undefined ? { sid: at.sid + 1 } : {}),
    ...(at.register !== undefined && at.register < 21 ? { voice: Math.floor(at.register / 7) + 1 } : {}),
    ...(at.register !== undefined ? { register: at.register } : {}),
    ...(at.expected !== undefined ? { expected: at.expected } : {}),
    ...(at.observed !== undefined ? { observed: at.observed } : {}),
    kind,
  };
}

export const sidCount = (pair: RunPair): number => Math.max(pair.reference.sidAddresses.length, pair.candidate.sidAddresses.length);

/** Whether one side has no time inside a player call (`Execution.timing`). */
export const callTimed = (pair: { reference: Execution; candidate: Execution }): boolean =>
  pair.reference.timing === "call" || pair.candidate.timing === "call";

/** The distance limit of the level `tolerance` in cycles. */
const toleranceCycles = (pair: { reference: Execution; candidate: Execution }): number =>
  callTimed(pair) ? pair.reference.cyclesPerCall : CYCLE_TOLERANCE;

type Write = { key: number; value: number; cycle: number; distance: number };

/** The writes of a call, keyed by `sid * 32 + register`; `state` receives their values. */
function readCall(run: Execution, call: number, state: Uint8Array): Write[] {
  const { from, to, shift } = callWrites(run, call);
  const entry = callEntry(run, call);
  const writes: Write[] = [];
  for (let i = from; i < to; i++) {
    const cycle = run.cycle[i]! + shift;
    writes.push({ key: run.sid[i]! * 32 + run.register[i]!, value: run.value[i]!, cycle, distance: cycle - entry });
    state[run.sid[i]! * SID_REGISTERS + run.register[i]!] = run.value[i]!;
  }
  return writes;
}

/** A gate bit that goes from 0 to 1 in the writes of a call, given the registers before the call. */
function gateOnIn(writes: Write[], before: Uint8Array): Write | undefined {
  const control = new Map<number, number>();
  for (const w of writes) {
    const reg = w.key & 31;
    if (reg >= 21 || reg % 7 !== 4) continue;
    const old = control.get(w.key) ?? before[(w.key >> 5) * SID_REGISTERS + reg]!;
    if (w.value & 1 && !(old & 1)) return w;
    control.set(w.key, w.value);
  }
  return undefined;
}

/** A gate bit that is set in the registers, as `sid` and control register. */
function heldGate(state: Uint8Array): { sid: number; register: number } | undefined {
  for (let i = 0; i < state.length; i++) {
    const register = i % SID_REGISTERS;
    if (register < 21 && register % 7 === 4 && state[i]! & 1) return { sid: Math.floor(i / SID_REGISTERS), register };
  }
  return undefined;
}

/**
 * With an alignment, a gate that is set at the end of the init routine or of a lead-in call sounds on one side before the
 * other side can have started the note (V35). `state` holds the registers of `side` after its call `n`.
 */
export function leadInGate(pair: RunPair, side: "reference" | "candidate", n: number, state: Uint8Array): Divergence | undefined {
  const gate = pair.alignment === 0 ? undefined : heldGate(state);
  if (!gate) return undefined;
  const value = state[gate.sid * SID_REGISTERS + gate.register]!;
  const call = side === "reference" || n === 0 ? n : n - pair.alignment;
  return side === "reference"
    ? divergence(pair, call, "missing-write", { ...gate, expected: value })
    : divergence(pair, call, "extra-write", { ...gate, observed: value });
}

const place = (w: Write) => ({ sid: w.key >> 5, register: w.key & 31 });
const isOrdered = (key: number) => { const reg = key & 31; return reg < 21 && reg % 7 >= 4; };

export type SubtuneRegister = {
  divergences: Partial<Record<RegisterLevel, Divergence>>;
  compared: number;
  removed: { reference: number; candidate: number };
  maxDistance: number;
};

export function compareSubtuneRegister(pair: RunPair, horizon: Horizon): SubtuneRegister {
  const { reference, candidate, alignment } = pair;
  const result: SubtuneRegister = { divergences: {}, compared: 0, removed: { reference: 0, candidate: 0 }, maxDistance: 0 };
  const cycleMeasured = !callTimed(pair);
  const fail = (level: RegisterLevel, d: Divergence) => {
    if (level !== "cycle" || cycleMeasured || d.kind !== "timing") result.divergences[level] ??= d;
  };
  const failAll = (d: Divergence) => { for (const level of REGISTER_LEVELS) fail(level, d); };
  const size = sidCount(pair) * SID_REGISTERS;
  const limit = toleranceCycles(pair);
  const a = new Uint8Array(size), b = new Uint8Array(size);

  // Writes that repeat the current value are removed for the level `tolerance`.
  const strip = (writes: Write[], before: Uint8Array, side: "reference" | "candidate") => {
    const now = new Map<number, number>();
    return writes.filter((w) => {
      const old = now.get(w.key) ?? before[(w.key >> 5) * SID_REGISTERS + (w.key & 31)]!;
      now.set(w.key, w.value);
      if (old !== w.value) return true;
      result.removed[side]++;
      return false;
    });
  };

  // A measured offset between the two players rules out equal cycle timing.
  if (alignment !== 0) fail("cycle", divergence(pair, 0, "timing"));

  // After the lead-in all SID registers agree.
  const agree = (call: number) => {
    for (let i = 0; i < size; i++) {
      if (a[i] !== b[i]) {
        failAll(divergence(pair, call, "value", { sid: Math.floor(i / SID_REGISTERS), register: i % SID_REGISTERS, expected: a[i]!, observed: b[i]! }));
        break;
      }
    }
  };

  const compare = (call: number, x: Write[], y: Write[], beforeX: Uint8Array, beforeY: Uint8Array, registersAgree = true) => {
    result.compared += x.length;
    // cycle and call: the same list in the same order.
    const n = Math.max(x.length, y.length);
    for (let i = 0; i < n; i++) {
      const p = x[i], q = y[i];
      if (p && q && p.key === q.key && p.value === q.value) {
        if (p.cycle !== q.cycle) fail("cycle", divergence(pair, call, "timing", { ...place(p), reference: p.cycle, candidate: q.cycle }));
        continue;
      }
      const d = !p ? divergence(pair, call, "extra-write", { ...place(q!), observed: q!.value, candidate: q!.cycle })
        : !q ? divergence(pair, call, "missing-write", { ...place(p), expected: p.value, reference: p.cycle })
          : divergence(pair, call, p.key === q.key ? "value" : "order", { ...place(p), expected: p.value, observed: q.value, reference: p.cycle, candidate: q.cycle });
      fail("cycle", d);
      fail("call", d);
      break;
    }
    // tolerance: values per register, order of control and envelope writes per voice, distance from the call start.
    const s = strip(x, beforeX, "reference"), t = strip(y, beforeY, "candidate");
    const bySlot = (p: Write, q: Write) => p.key - q.key;
    const byVoice = (p: Write, q: Write) => Math.floor((p.key & 31) / 7) + (p.key >> 5) * 3 - Math.floor((q.key & 31) / 7) - (q.key >> 5) * 3;
    const u = [...s].sort(bySlot), v = [...t].sort(bySlot);
    for (let i = 0, j = 0; i < u.length || j < v.length;) {
      const p = u[i], q = v[j];
      if (!q || (p && p.key < q.key)) {
        fail("tolerance", divergence(pair, call, "missing-write", { ...place(p!), expected: p!.value, reference: p!.cycle }));
        i++;
      } else if (!p || q.key < p.key) {
        fail("tolerance", divergence(pair, call, "extra-write", { ...place(q), observed: q.value, candidate: q.cycle }));
        j++;
      } else {
        const at = { ...place(p), expected: p.value, observed: q.value, reference: p.cycle, candidate: q.cycle };
        const distance = Math.abs(p.distance - q.distance);
        result.maxDistance = Math.max(result.maxDistance, distance);
        if (p.value !== q.value) fail("tolerance", divergence(pair, call, "value", at));
        else if (distance > limit) fail("tolerance", divergence(pair, call, "timing", at));
        i++;
        j++;
      }
    }
    const m = s.filter((w) => isOrdered(w.key)).sort(byVoice), o = t.filter((w) => isOrdered(w.key)).sort(byVoice);
    for (let i = 0; i < Math.min(m.length, o.length); i++) {
      if (m[i]!.key !== o[i]!.key) {
        fail("tolerance", divergence(pair, call, "order", { ...place(m[i]!), expected: m[i]!.value, observed: o[i]!.value, reference: m[i]!.cycle, candidate: o[i]!.cycle }));
        break;
      }
    }
    if (registersAgree) agree(call);
  };

  // The init routines. With an alignment the registers only have to agree after the lead-in.
  if (reference.failure?.call !== 0 && candidate.failure?.call !== 0) {
    const beforeA = a.slice(), beforeB = b.slice();
    compare(0, readCall(reference, 0, a), readCall(candidate, 0, b), beforeA, beforeB, alignment === 0);
    const held = leadInGate(pair, "reference", 0, a) ?? leadInGate(pair, "candidate", 0, b);
    if (held) failAll(held);
  }
  // Lead-in: calls that only one side has. A gate-on there is a difference (V35).
  for (let n = 1; n <= Math.abs(alignment); n++) {
    const late = alignment > 0 ? candidate : reference;
    if (n > late.calls && !late.loop) break;
    const state = alignment > 0 ? b : a;
    const before = state.slice();
    const writes = readCall(late, n, state);
    const on = gateOnIn(writes, before);
    if (on) {
      failAll(alignment > 0
        ? divergence(pair, n - alignment, "extra-write", { ...place(on), observed: on.value, candidate: on.cycle })
        : divergence(pair, n, "missing-write", { ...place(on), expected: on.value, reference: on.cycle }));
    }
    const held = leadInGate(pair, alignment > 0 ? "candidate" : "reference", n, state);
    if (held) failAll(held);
  }
  // Calls with the same writes at the same distances need no lists: they agree at the levels `call` and `tolerance`.
  const identical = (call: number): boolean => {
    const x = callWrites(reference, call), y = callWrites(candidate, call + alignment);
    if (x.to - x.from !== y.to - y.from) return false;
    const entryX = callEntry(reference, call), entryY = callEntry(candidate, call + alignment);
    for (let i = x.from, j = y.from; i < x.to; i++, j++) {
      if (reference.sid[i] !== candidate.sid[j] || reference.register[i] !== candidate.register[j] || reference.value[i] !== candidate.value[j]) return false;
      if (reference.cycle[i]! + x.shift - entryX !== candidate.cycle[j]! + y.shift - entryY) return false;
    }
    for (let i = x.from; i < x.to; i++) {
      const key = reference.sid[i]! * 32 + reference.register[i]!, value = reference.value[i]!;
      const at = reference.sid[i]! * SID_REGISTERS + reference.register[i]!;
      if (a[at] === value) result.removed.reference++;
      if (b[at] === value) result.removed.candidate++;
      a[at] = b[at] = value;
      if (entryX !== entryY) {
        const cycle = reference.cycle[i]! + x.shift;
        fail("cycle", divergence(pair, call, "timing", { sid: key >> 5, register: key & 31, reference: cycle, candidate: cycle - entryX + entryY }));
      }
    }
    result.compared += x.to - x.from;
    agree(call);
    return true;
  };
  for (let call = Math.max(1, 1 - alignment); call <= horizon.calls; call++) {
    if (identical(call)) continue;
    const beforeA = a.slice(), beforeB = b.slice();
    compare(call, readCall(reference, call, a), readCall(candidate, call + alignment, b), beforeA, beforeB);
  }
  return result;
}

const isGate = (run: Execution, i: number): boolean =>
  run.register[i]! < 21 && run.register[i]! % 7 === 4 && (run.value[i]! & 1) === 1;

/** Whether an execution sets a gate bit in the compared range (V44). */
export function setsGate(pair: RunPair, horizon: Horizon): boolean {
  const sets = (run: Execution, end: number) => {
    for (let call = 0; call <= end; call++) {
      const { from, to } = callWrites(run, call);
      for (let i = from; i < to; i++) if (isGate(run, i)) return true;
    }
    return false;
  };
  return sets(pair.reference, horizon.calls) || sets(pair.candidate, horizon.calls + pair.alignment);
}

/** Whether neither execution writes to a SID after its init routine in the compared range (V44). */
export function isSilent(pair: RunPair, horizon: Horizon): boolean {
  const quiet = (run: Execution, end: number) => {
    for (let call = 1; call <= end; call++) {
      const { from, to } = callWrites(run, call);
      if (to > from) return false;
    }
    return true;
  };
  return quiet(pair.reference, horizon.calls) && quiet(pair.candidate, horizon.calls + pair.alignment);
}

/**
 * Why two executions cannot be the same playback, whatever they write (V24). A SID is compared by its number, so another
 * address is found only here.
 */
export function hardwareMismatch(pair: RunPair): string | undefined {
  const { reference, candidate } = pair;
  if (reference.clock !== candidate.clock || reference.cyclesPerCall !== candidate.cyclesPerCall) return "clock or cycles per call differ";
  // An engine that is not a C64 names chips, not addresses.
  if (callTimed(pair) || pair.sidAddressesAssumed) return undefined;
  return reference.sidAddresses.some((address, i) => i < candidate.sidAddresses.length && candidate.sidAddresses[i] !== address)
    ? "SID addresses differ" : undefined;
}

/**
 * Two engines without a machine state have no recurrence. When the song of one side stopped, looped or ended at another
 * call than the other, the sides differ in length (V32), which the shorter horizon alone would hide.
 */
export function lengthDifference(pair: RunPair, limit = DEFAULT_LIMIT_CALLS): Divergence | undefined {
  const { reference, candidate, alignment } = pair;
  if (reference.timing !== "call" || candidate.timing !== "call" || reference.failure || candidate.failure) return undefined;
  const a = reference.calls, b = candidate.calls - alignment;
  const stopped = (run: Execution) => run.environment.songStopped === true;
  const shorter = Math.min(a, b);
  if (shorter >= limit || (a === b && stopped(reference) === stopped(candidate))) return undefined;
  return divergence(pair, shorter + 1, "length", { reference: undefined, candidate: undefined });
}

/** Verdict parts that hold for every comparison: subtunes that were not run, clock and environment (V04, V24, V40). */
export type Gate = { pair?: RunPair; reason?: InconclusiveReason; message?: string; mismatch?: string };

export function inspectPair(pair: SubtunePair): Gate {
  const { reference, candidate } = pair;
  if (!reference || !candidate) return { reason: pair.reason ?? "player-unavailable", message: `subtune ${pair.index} was not run` };
  const run = pair as RunPair;
  const mismatch = hardwareMismatch(run);
  if (mismatch) return { pair: run, mismatch };
  const failure = reference.failure ?? candidate.failure;
  if (failure) return { pair: run, reason: failure.reason, message: failure.message };
  // The models of the SIDs that both sides have (V24); a SID that only one side has shows in the comparison itself.
  const models = (r: Execution) => (r.sidModels ?? []).slice(0, Math.min(reference.sidAddresses.length, candidate.sidAddresses.length)).join(",");
  const emulator = (r: Execution) => (callTimed(run) ? "" : JSON.stringify(r.environment.emulator));
  if (models(reference) !== models(candidate) || emulator(reference) !== emulator(candidate)) {
    return { pair: run, reason: "environment-mismatch", message: "SID models or emulators differ" };
  }
  return { pair: run };
}

export const summary = (pair: SubtunePair, horizon?: Horizon, silent?: boolean): SubtuneSummary =>
  ({ index: pair.index, alignment: pair.alignment, ...(horizon ? { horizon } : {}), ...(silent ? { silent } : {}) });

export function compareRegister(pairs: readonly SubtunePair[], options: CompareNativeOptions = {}): RegisterResult {
  const result: RegisterResult = {
    status: "INCONCLUSIVE", compared: 0, level: "none", limits: { cycles: CYCLE_TOLERANCE },
    removedRepeats: { reference: 0, candidate: 0 }, maxCycleDistance: 0, firstDivergence: {}, subtunes: [],
  };
  let reason: InconclusiveReason | undefined, message: string | undefined, mismatch: string | undefined;
  let cycleMeasured = true;
  for (const input of pairs) {
    const gate = inspectPair(input);
    if (gate.reason && !reason) ({ reason, message } = gate);
    if (!gate.pair) {
      result.subtunes.push(summary(input));
      continue;
    }
    if (gate.mismatch) {
      mismatch ??= gate.mismatch;
      const d = divergence(gate.pair, 0, "timing");
      for (const level of REGISTER_LEVELS) result.firstDivergence[level] ??= d;
      result.subtunes.push(summary(input));
      continue;
    }
    const horizon = decideHorizon(gate.pair.reference, gate.pair.candidate, input.alignment, options.limitCalls);
    const sub = compareSubtuneRegister(gate.pair, horizon);
    if (callTimed(gate.pair)) {
      cycleMeasured = false;
      result.limits.cycles = toleranceCycles(gate.pair);
    }
    result.subtunes.push(summary(input, horizon, !gate.reason && isSilent(gate.pair, horizon)));
    const length = lengthDifference(gate.pair, options.limitCalls);
    for (const level of REGISTER_LEVELS) {
      const d = sub.divergences[level] ?? length;
      if (d) result.firstDivergence[level] ??= d;
    }
    result.compared += sub.compared;
    result.removedRepeats.reference += sub.removed.reference;
    result.removedRepeats.candidate += sub.removed.candidate;
    result.maxCycleDistance = Math.max(result.maxCycleDistance, sub.maxDistance);
  }
  const level = REGISTER_LEVELS.find((l) => (l !== "cycle" || cycleMeasured) && !result.firstDivergence[l]);
  let status: Status;
  if (mismatch) {
    status = "FAIL";
    message = mismatch;
    reason = undefined;
  } else if (!level) {
    status = "FAIL";
    reason = message = undefined;
  } else if (reason || result.compared === 0) {
    status = "INCONCLUSIVE";
    reason ??= "empty-comparison";
  } else {
    status = "PASS";
  }
  result.status = status;
  // A level counts as reached only when the whole comparison passed.
  result.level = status === "PASS" ? level! : "none";
  if (reason) result.reason = reason;
  if (message) result.message = message;
  return result;
}
