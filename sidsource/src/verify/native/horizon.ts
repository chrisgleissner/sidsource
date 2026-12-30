// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/** The compared range of a subtune (V40 to V43). */

import { availableCalls, callWrites, DEFAULT_LIMIT_CALLS, MAX_ALIGNMENT } from "./execution.js";
import type { Execution, Horizon } from "./types.js";

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * Whether the SID writes of the calls 1 to `end` hold an introduction and two passes of a loop. All voices are part of
 * one list per call, so the loop is common to them. A loop without a gate-on, such as a held note, does not count.
 */
function outputTwoPasses(run: Execution, end: number): boolean {
  if (run.loop && run.loop.start + 2 * run.loop.period - 1 <= end) return true;
  const ids = new Map<string, number>();
  const calls = new Int32Array(Math.max(0, end));
  const gateOn = new Uint8Array(calls.length);
  const control = new Map<number, number>();
  for (let n = 0; n <= end; n++) {
    const { from, to } = callWrites(run, n);
    let text = "";
    for (let i = from; i < to; i++) {
      const sid = run.sid[i]!, reg = run.register[i]!, value = run.value[i]!;
      text += String.fromCharCode((sid << 8) | reg, value);
      if (reg < 21 && reg % 7 === 4) {
        const key = sid * 32 + reg;
        if (n > 0 && value & 1 && !((control.get(key) ?? 0) & 1)) gateOn[n - 1] = 1;
        control.set(key, value);
      }
    }
    if (n === 0) continue;
    let id = ids.get(text);
    if (id === undefined) ids.set(text, (id = ids.size));
    calls[n - 1] = id;
  }
  // Prefix function of the reversed calls: the shortest period of every suffix.
  const at = (i: number) => calls[calls.length - 1 - i]!;
  const fail = new Int32Array(calls.length);
  let period = 0;
  for (let i = 1; i < calls.length; i++) {
    let k = fail[i - 1]!;
    while (k > 0 && at(i) !== at(k)) k = fail[k - 1]!;
    if (at(i) === at(k)) k++;
    fail[i] = k;
    const p = i + 1 - k;
    if (i + 1 >= 2 * p) period = p;
  }
  return period > 0 && gateOn.subarray(calls.length - period).includes(1);
}

export function decideHorizon(reference: Execution, candidate: Execution, alignment: number, limit = DEFAULT_LIMIT_CALLS): Horizon {
  if (!Number.isInteger(alignment) || Math.abs(alignment) > MAX_ALIGNMENT) throw new Error(`alignment ${alignment} is out of range`);
  const horizon = (complete: boolean, basis: Horizon["basis"], calls: number, loop?: [number, number]): Horizon => ({
    complete, basis, calls, seconds: (calls * reference.cyclesPerCall) / reference.frequency,
    ...(loop ? { loopStart: loop[0], loopCalls: loop[1] } : {}),
  });
  const a = reference.loop, b = candidate.loop;
  if (a && b) {
    const start = Math.max(a.start, b.start - alignment, 1, 1 - alignment);
    const lcm = (a.period / gcd(a.period, b.period)) * b.period;
    const end = Math.max(start + lcm - 1, a.start + 2 * a.period - 1, b.start - alignment + 2 * b.period - 1);
    if (end <= limit) return horizon(true, "recurrence", end, [start, lcm]);
  }
  const calls = Math.max(0, Math.min(limit, availableCalls(reference), availableCalls(candidate) - alignment));
  const two = outputTwoPasses(reference, calls) && outputTwoPasses(candidate, Math.max(0, calls + alignment));
  return horizon(false, two ? "two-passes" : "limit", calls);
}
