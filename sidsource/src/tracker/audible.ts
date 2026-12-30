// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

// The time ranges in which two files play differently, from the register writes of their editors' players.

import { availableCalls, callWrites, SID_REGISTERS } from "../verify/native/execution.js";
import { decideHorizon } from "../verify/native/horizon.js";
import type { Execution } from "../verify/native/types.js";

export type AudibleRange = { subtune: number; start: number; end: number; voices: string[] };

/** Differences closer than this are one range. */
const GAP_SECONDS = 0.5;

/** `subtune` counts from 1. Returns the ranges and the seconds that were compared. */
export function audibleRanges(a: Execution, b: Execution, subtune: number): { ranges: AudibleRange[]; seconds: number } {
  const calls = Math.min(decideHorizon(a, b, 0).calls, availableCalls(a), availableCalls(b));
  const length = a.cyclesPerCall / a.frequency;
  const state = [a, b].map((run) => new Uint8Array(run.sidAddresses.length * SID_REGISTERS));
  const size = Math.max(state[0]!.length, state[1]!.length);
  const ranges: AudibleRange[] = [];
  let open: { start: number; end: number; voices: Set<string> } | undefined;
  const close = (): void => {
    if (open) ranges.push({ subtune, start: open.start, end: open.end, voices: [...open.voices].sort() });
    open = undefined;
  };
  // Call 0 is the init routine; its writes set the state and are not timed.
  for (let call = 0; call <= calls; call++) {
    const writes = [a, b].map((run, side) => {
      const { from, to } = callWrites(run, call);
      const list: number[] = [];
      for (let i = from; i < to; i++) {
        const at = run.sid[i]! * SID_REGISTERS + run.register[i]!;
        state[side]![at] = run.value[i]!;
        list.push(at * 256 + run.value[i]!);
      }
      return list;
    });
    if (call === 0) continue;
    const differing: number[] = [];
    for (let at = 0; at < size; at++) if (state[0]![at] !== state[1]![at]) differing.push(at);
    // A register written twice in one call (a restart of the gate) differs without a difference of state.
    const sequence = writes[0]!.join() !== writes[1]!.join();
    if (!differing.length && !sequence) continue;
    if (!differing.length) {
      const [x, y] = writes as [number[], number[]];
      differing.push(...[...x.filter((w) => !y.includes(w)), ...y.filter((w) => !x.includes(w))].map((w) => Math.floor(w / 256)));
    }
    const start = (call - 1) * length;
    if (open && start - open.end > GAP_SECONDS) close();
    open ??= { start, end: start, voices: new Set() };
    open.end = start + length;
    for (const at of differing) {
      const chip = Math.floor(at / SID_REGISTERS), register = at % SID_REGISTERS;
      open.voices.add(register < 21 ? `voice ${chip * 3 + Math.floor(register / 7) + 1}` : "filter/volume");
    }
  }
  close();
  return { ranges, seconds: calls * length };
}

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}`;
export const rangeText = (r: AudibleRange, subtunes: number): string =>
  `${subtunes > 1 ? `subtune ${r.subtune} ` : ""}${clock(r.start)}-${clock(r.end)}${r.voices.length ? ` (${r.voices.join(", ")})` : ""}`;
