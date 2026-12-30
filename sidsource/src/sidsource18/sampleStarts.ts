// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The table from which the players of `method: volume_fast` and `method: oscillator` start their samples. A routine for each
// start takes about 30 bytes, which is more than many short samples; the table takes two.
import type { SampleOffset, SidSourceSamples } from "../sidsource.js";

/** The fewest starts for which one routine with a table is shorter than a routine for each start. */
const LEAST_TABLE = 4;

/** Whether one routine starts all samples of a score from a table of their addresses. A looping sample needs its own end. */
export const startsFromTable = ({ commands, defs }: Pick<SidSourceSamples, "commands" | "defs">): boolean =>
  commands.length >= LEAST_TABLE && !commands.some(({ offset }) => offset) && ![...defs.values()].some(({ loop, segments }) => loop || segments);

/** The bytes of `values` as lines that the assembler accepts. */
const rows = (label: string, values: string[]): string => `${label}:\n${Array.from({ length: Math.ceil(values.length / 16) }, (_, i) => `  .byte ${values.slice(16 * i, 16 * i + 16).join(",")}`).join("\n")}`;

/** `digi_start_lo` and `digi_start_hi`: the data of each start, 0 for a stop, or the address of its routine less one. */
export function startTable({ commands, defs }: Pick<SidSourceSamples, "commands" | "defs">, tabled: boolean): string {
  const names = [...defs.keys()];
  const part = (sign: string): string[] => commands.map(({ name }, i) => tabled ? name === undefined ? "0" : `${sign}digi_data${names.indexOf(name)}` : `${sign}(digi_start${i}-1)`);
  return `${rows("digi_start_lo", part("<"))}\n${rows("digi_start_hi", part(">"))}`;
}

export const sampleOffsetCycles = (offset: SampleOffset, clock: number): number =>
  "cycles" in offset ? offset.cycles : Math.round(offset.ms * clock / 1000);

/** Load the first interval, then restore the normal latch before its first underflow. X is the live voice. */
export function delayedSampleTimer(load: string, restore: string): string {
  return `  lda #0
  sta $DD0E
  lda $DD0D
${load}
  lda #$11
  sta $DD0E
${restore}
  lda #$81
  sta $DD0D
  jmp v_read`;
}
