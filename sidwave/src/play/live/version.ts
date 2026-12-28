// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDWave Player Exception.
// One version of a score as `sidwave live` plays it: where its bars are, and the register writes of its calls.

import { playerCallRate } from "../../sidwaveCompiler.js";
import { makeTimelineClock } from "../../sidwaveForm.js";
import type { ParsedSidwave } from "../../sidwave.js";
import type { CallLog } from "./trace.js";

/** Bar of the score, 1-based, and the beats since its start. */
export interface MusicalPosition { bar: number; beat: number }

/** A bar of the compiled tune: the call it starts at, its number in the score and its length in beats. */
export interface BarMark { call: number; bar: number; beats: number }

export interface BarMap {
  bars: BarMark[];
  /** Calls of one pass. */
  calls: number;
  /** The call that follows the last one; absent for a tune that ends. */
  loopCall?: number;
}

export function barMap(doc: ParsedSidwave, numbers: readonly number[], loop: boolean): BarMap {
  const clock = makeTimelineClock(doc, playerCallRate(doc));
  const bars = numbers.map((bar, i) => ({ call: clock.frameAt(clock.barStarts[i]!), bar, beats: clock.barStarts[i + 1]! - clock.barStarts[i]! }));
  return { bars, calls: clock.totalFrames, ...(loop ? { loopCall: clock.loopFrame ?? 0 } : {}) };
}

export function positionAt(map: BarMap, call: number): MusicalPosition | undefined {
  let at = call;
  if (at >= map.calls) {
    if (map.loopCall === undefined) return undefined;
    at = map.loopCall + (at - map.loopCall) % (map.calls - map.loopCall);
  }
  let lo = 0, hi = map.bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (map.bars[mid]!.call <= at) lo = mid;
    else hi = mid - 1;
  }
  const mark = map.bars[lo]!;
  const end = map.bars[lo + 1]?.call ?? map.calls;
  return { bar: mark.bar, beat: Math.max(0, at - mark.call) / Math.max(1, end - mark.call) * mark.beats };
}

/** The first call at `position`, or undefined when the tune has no such bar. A bar that became shorter counts to its end. */
export function callAt(map: BarMap, position: MusicalPosition): number | undefined {
  const index = map.bars.findIndex((mark) => mark.bar === position.bar);
  if (index < 0) return undefined;
  const mark = map.bars[index]!;
  const end = map.bars[index + 1]?.call ?? map.calls;
  return Math.min(end - 1, Math.round(mark.call + Math.min(1, position.beat / mark.beats) * (end - mark.call)));
}

/** The writes of a version as they arrive, and the registers as they are before call `call`. */
export class VersionLog {
  call: number;
  readonly registers = new Map<number, number>();
  private readonly chunks: CallLog[] = [];

  constructor(first: number, state: Uint32Array) {
    this.call = first;
    for (const entry of state) this.registers.set(entry >>> 8, entry & 0xff);
  }

  add(log: CallLog): void { this.chunks.push(log); }

  /** Calls that are known and not used yet. */
  get ahead(): number {
    const last = this.chunks[this.chunks.length - 1];
    return last ? last.first + last.starts.length - 1 - this.call : 0;
  }

  /** The writes of the next call, which counts as made; undefined when they are not known yet. */
  next(): Uint32Array | undefined {
    while (this.chunks.length && this.call >= this.chunks[0]!.first + this.chunks[0]!.starts.length - 1) this.chunks.shift();
    const chunk = this.chunks[0];
    if (!chunk) return undefined;
    const i = this.call - chunk.first;
    const events = chunk.events.subarray(chunk.starts[i]!, chunk.starts[i + 1]!);
    for (let e = 1; e < events.length; e += 2) this.registers.set(events[e]! >>> 8, events[e]! & 0xff);
    this.call++;
    return events;
  }

  /** Remembers this place; the returned function comes back to it. */
  mark(): () => void {
    const { call } = this, registers = [...this.registers], chunks = [...this.chunks];
    return () => {
      this.call = call;
      this.registers.clear();
      for (const [address, value] of registers) this.registers.set(address, value);
      this.chunks.splice(0, this.chunks.length, ...chunks);
    };
  }

  /** Makes the calls before `call` without a use of their writes. False when they are not all known. */
  skipTo(call: number): boolean {
    while (this.call < call) if (!this.next()) return false;
    return this.call === call;
  }
}
