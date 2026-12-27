// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Renders an execution to PCM (V08). The engine plays PSID files, so the machine image is wrapped into one. The render
 * counts as the execution only when the SID writes that the engine traces are those of the captured execution, call by
 * call and at the same place in time. Without that check two renders that both fail to play would compare as equal.
 */

import type { SidEngine, TraceResult } from "../../engine/types.js";
import { writeSidFile } from "../../sidFile.js";
import { callEntry, callWrites, CLOCK_HZ } from "./execution.js";
import type { Execution, InconclusiveReason, MachineImage } from "./types.js";

export const AUDIO_SAMPLE_RATE = 48_000;
/** Seconds of the longest render: the default horizon of 30 minutes and a margin. */
export const AUDIO_MAX_SECONDS = 2_000;
const FRAME_CYCLES = { PAL: 63 * 312, NTSC: 65 * 263 };
const TIMING_SLACK = 2_000;

export class AudioFailure extends Error {
  constructor(readonly reason: InconclusiveReason, message: string) { super(message); }
}

export function psidOfImage(image: MachineImage): Uint8Array {
  if (image.sidAddresses.length > 3 || image.sidAddresses[0] !== 0xd400) throw new AudioFailure("unsupported-runtime", "the SID layout does not fit into a PSID file");
  const memory = new Uint8Array(0x10000);
  for (const range of image.memory) memory.set(range.data, range.address);
  let low = 0x0400, high = 0xffff;
  while (low < 0x10000 && !memory[low]) low++;
  while (high > low && !memory[high]) high--;
  const size = 32;
  // The stub goes beside the player, never into it.
  const stub = low >= 0x0800 + size ? 0x0800 : high + size < 0xd000 ? high + 1 : low >= 0x0400 + size ? 0x0400 : -1;
  if (stub < 0 || low > high) throw new AudioFailure("unsupported-runtime", "the image leaves no room for the start routine of a PSID file");
  const word = (address: number) => [address & 255, address >> 8];
  const bank = [0xa9, image.bankRegister, 0x85, 0x01];
  const cia = image.cyclesPerCall !== FRAME_CYCLES[image.clock];
  const latch = image.cyclesPerCall - 1;
  const init = [
    ...bank, 0xa9, image.a ?? 0, 0xa2, image.x ?? 0, 0xa0, image.y ?? 0, 0x20, ...word(image.initAddress),
    ...(cia ? [0xa9, latch & 255, 0x8d, 0x04, 0xdc, 0xa9, latch >> 8, 0x8d, 0x05, 0xdc] : []), 0x60,
  ];
  const play = stub + init.length;
  memory.set([...init, ...bank, 0x4c, ...word(image.playAddress)], stub);
  // The captured machine starts with zeroed RAM, and a PSID player does not: the file also carries the zeros around the
  // player, up to the I/O area.
  const start = Math.min(stub, low, 0x0800), end = Math.max(play + 7, high + 1, 0xc000);
  const model = (i: number) => (i < image.sidAddresses.length ? ((image.sidModels?.[i] ?? "6581") === "8580" ? "8580" : "6581") : "unknown");
  return writeSidFile({
    magic: "PSID",
    version: image.sidAddresses.length > 2 ? 4 : image.sidAddresses.length > 1 ? 3 : 2,
    loadAddress: start, initAddress: stub, playAddress: play, songs: 1, startSong: 1, speed: cia ? 1 : 0,
    name: "", author: "", released: "", clock: image.clock,
    sidModels: [model(0), model(1), model(2)],
    secondSidAddress: image.sidAddresses[1], thirdSidAddress: image.sidAddresses[2],
    payload: memory.slice(start, end),
  }, { strict: false });
}

/** Seconds that hold the calls up to `calls` of a run, and the start of the PSID driver. */
export const renderSeconds = (run: Execution, calls: number): number =>
  Math.ceil(((run.firstSlot + calls + 2) * run.cyclesPerCall) / CLOCK_HZ[run.clock]) + 1;

/** Throws unless the trace holds the writes of the calls 0 to `calls` of the run, in order and in time. */
function assertSameExecution(trace: TraceResult, run: Execution, calls: number): void {
  const records = trace.records, count = records.length / 4;
  const expected: { sid: number; register: number; value: number; call: number; offset: number }[] = [];
  for (let call = 0; call <= calls; call++) {
    const { from, to, shift } = callWrites(run, call);
    for (let i = from; i < to; i++) expected.push({ sid: run.sid[i]!, register: run.register[i]!, value: run.value[i]!, call, offset: run.cycle[i]! + shift - callEntry(run, call) });
  }
  const same = (k: number, i: number) => {
    const e = expected[i]!;
    return records[(k + i) * 4] === e.sid && records[(k + i) * 4 + 1] === e.register && records[(k + i) * 4 + 2] === e.value;
  };
  // The driver of the PSID file writes to the SID before it calls init.
  for (let k = 0; k <= Math.min(256, count - expected.length); k++) {
    let i = 0, anchor: number | undefined;
    for (; i < expected.length; i++) {
      if (!same(k, i)) break;
      const e = expected[i]!;
      if (e.call === 0) continue;
      const at = records[(k + i) * 4 + 3]! - (e.call - 1) * run.cyclesPerCall - e.offset;
      anchor ??= at;
      if (Math.abs(at - anchor) > TIMING_SLACK) break;
    }
    if (i === expected.length) return;
  }
  throw new AudioFailure("unsupported-runtime", "the audio engine does not play the writes of the captured execution");
}

export async function renderExecution(engine: SidEngine, image: MachineImage, run: Execution, calls: number, seconds: number, signal?: AbortSignal): Promise<Int16Array> {
  if (seconds > AUDIO_MAX_SECONDS) throw new AudioFailure("timeout", `the horizon of ${seconds} s is longer than the render limit of ${AUDIO_MAX_SECONDS} s`);
  const trace = await engine.trace({
    sid: psidOfImage(image), seconds, sampleRate: AUDIO_SAMPLE_RATE, channels: 1,
    maxSeconds: AUDIO_MAX_SECONDS, maxRecords: 16_777_216, ...(signal ? { signal } : {}),
  });
  assertSameExecution(trace, run, calls);
  return trace.samples;
}
