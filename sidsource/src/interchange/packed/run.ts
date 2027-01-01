// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// What the decoders of packed tunes share: the C64 memory of an image, playing it within the work budget, and comparing
// what two runs write to the SID.

import { captureExecution, FRAME_CYCLES } from "../../verify/native/execution.js";
import type { Execution } from "../../verify/native/types.js";
import type { PackedImage, WorkBudget } from "./types.js";

/** Init routines of packed tunes copy or relocate at most 64 KiB. */
const INIT_CYCLES = 2_000_000;

export const hex = (value: number, digits = 4): string => `$${value.toString(16).toUpperCase().padStart(digits, "0")}`;

export function memoryOf(image: PackedImage): { memory: Uint8Array; end: number } {
  const memory = new Uint8Array(0x10000);
  const end = Math.min(0x10000, image.load + image.data.length);
  memory.set(image.data.subarray(0, end - image.load), image.load);
  return { memory, end };
}

/** Plays `data` at `load` at the frame rate of the image's header, and charges the budget with the emulated cycles. */
export function runner(image: PackedImage, data: Uint8Array, budget: WorkBudget, load = image.load) {
  const clock = image.sid?.clock === "NTSC" ? "NTSC" : "PAL";
  return (initAddress: number, playAddress: number, song: number, maxCalls: number): Execution => {
    budget.check();
    const result = captureExecution({
      memory: [{ address: load, data }], initAddress, playAddress, a: song, x: 0, y: 0, clock,
      cyclesPerCall: FRAME_CYCLES[clock], sidAddresses: [0xd400], bankRegister: 0x35,
    }, { maxCalls, initBudget: INIT_CYCLES, spend: budget.cycles });
    budget.check();
    return result;
  };
}

/** True when both runs write the same values to the same registers in every call. */
export function sameWrites(a: Execution, b: Execution): boolean {
  if (a.calls !== b.calls || a.value.length !== b.value.length) return false;
  return a.value.every((value, i) => value === b.value[i] && a.register[i] === b.register[i]) && a.first.every((from, i) => from === b.first[i]);
}
