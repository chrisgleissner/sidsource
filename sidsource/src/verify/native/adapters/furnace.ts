// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * The native adapter of Furnace (V51): the bytes of a `.fur` file in, one execution for each subsong out. It runs
 * `furnace-regdump` (scripts/furnace-regdump), which plays the module with the engine of the pinned Furnace source and
 * logs the SID register writes of each engine tick.
 *
 * Time: one player call is one engine tick. Furnace has no 6502 player, so a write has no cycle inside its tick; the
 * order of the writes of a tick is the order in which the engine queues them. `timing` is `"call"`, which makes the
 * level `cycle` unreachable (V36). There is no machine state either, so a recurrence cannot be proven: the execution
 * has no `loop` and the horizon stays `limited`. Two passes of the song are captured where it loops.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CLOCK_HZ, DEFAULT_LIMIT_CALLS, MAX_ALIGNMENT } from "../execution.js";
import type { ClockName, Execution, InconclusiveReason, RestartWindow } from "../types.js";
import type { NativeFailure, PlayerIdentity } from "./adapter.js";

export const FURNACE_VERSION = "0.6.8.3";
/** SHA-256 of the pinned Furnace source archive (entry `furnace-source` of the differential lock). */
export const FURNACE_SOURCE_SHA256 = "c1136282df952d2488938b7c579ab413863947fd2f8efcbbe7a8399a69498947";
/** SHA-256 of `scripts/furnace-regdump/harness.cpp` followed by `regdump.cmake`. */
export const FURNACE_HARNESS_SHA256 = "d70b5345f132addd9da5049cba972ee97a82a90a49e03010ea8160649c90520e";

const PASSES = 2;
const DEFAULT_TIMEOUT_MS = 120_000;

/** Furnace cannot be given to `captureExecution`, so this adapter returns executions instead of machine images. */
export type FurnaceSubtune = {
  execution: Execution;
  /** Player calls before the first row sounds: the engine plays it on its first tick. */
  startupCalls: number;
  restartWindow: RestartWindow;
};

export type FurnaceProject = {
  player: PlayerIdentity;
  subtunes: readonly FurnaceSubtune[];
  assumptions: readonly { field: string; value: string | number; reason: string }[];
};

export type FurnaceOptions = {
  /** `FURNACE_REGDUMP` names the harness program. The file `<program>.json` next to it records how it was built. */
  env: Readonly<Record<string, string | undefined>>;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Player calls captured at most for each subsong. */
  maxCalls?: number;
};

export type FurnaceAdapter = {
  format: "furnace";
  capture(project: Uint8Array, options: FurnaceOptions): Promise<FurnaceProject | NativeFailure>;
};

type Dump = {
  systems: { c64: boolean; model?: string; chipClock?: number; restartTicks?: number }[];
  subsongs: {
    rate: number; ticks: number; ended: boolean; stopped: boolean; samples: boolean; rateChange: boolean;
    loops: number[]; counts: number[]; writes: number[];
  }[];
};

const failure = (reason: InconclusiveReason, message: string): NativeFailure => ({ reason, message });
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** The hashes of the program, after they were compared with the pins and with the build record (V52). */
async function identify(program: string): Promise<string | NativeFailure> {
  let binary: Buffer;
  try { binary = await fs.readFile(program); } catch { return failure("player-unavailable", "FURNACE_REGDUMP does not name a readable program"); }
  let record: { source?: unknown; harness?: unknown; binary?: unknown };
  try { record = JSON.parse(await fs.readFile(`${program}.json`, "utf8")) as typeof record; } catch {
    return failure("player-unverified", "furnace-regdump has no readable build record next to it");
  }
  const hash = sha256(binary);
  if (record?.source !== FURNACE_SOURCE_SHA256) return failure("player-unverified", "furnace-regdump was not built from the pinned Furnace source");
  if (record.harness !== FURNACE_HARNESS_SHA256) return failure("player-unverified", "furnace-regdump was not built from this harness");
  if (record.binary !== hash) return failure("player-unverified", "furnace-regdump does not match the hash of its build record");
  return hash;
}

/** Runs the harness; it sees only PATH and a HOME of its own, so that no configuration of the user applies. */
function play(program: string, args: string[], dir: string, options: FurnaceOptions): Promise<NativeFailure | undefined> {
  return new Promise((resolve) => {
    const child = spawn(program, args, { cwd: dir, env: { PATH: options.env.PATH ?? "/usr/bin:/bin", HOME: dir }, stdio: ["ignore", "ignore", "pipe"] });
    let log = "", stopped: string | undefined;
    const stop = (why: string) => { stopped ??= why; child.kill("SIGKILL"); };
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timer = setTimeout(() => stop(`furnace-regdump did not end within ${timeoutMs} ms`), timeoutMs);
    const abort = () => stop("the run was aborted");
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    child.stderr.on("data", (chunk: Buffer) => { log = (log + chunk.toString("utf8")).slice(-2000); });
    const end = (result: NativeFailure | undefined) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      resolve(result);
    };
    child.on("error", (error) => end(failure("player-failed", `furnace-regdump did not start: ${error.message}`)));
    child.on("close", (code, signal) => end(stopped ? failure("timeout", stopped)
      : code === 0 ? undefined : failure("player-failed", `furnace-regdump ended with ${signal ?? `status ${code}`}: ${log.trim()}`)));
  });
}

function toExecution(song: Dump["subsongs"][number], clock: ClockName, sidModels: string[]): Execution {
  const cyclesPerCall = Math.round(CLOCK_HZ[clock] / song.rate);
  const writes = song.writes.length / 3;
  const first = new Uint32Array(song.ticks + 2);
  const cycle = new Float64Array(writes), sid = new Uint8Array(writes), register = new Uint8Array(writes), value = new Uint8Array(writes);
  let i = 0;
  for (let call = 0; call <= song.ticks; call++) {
    first[call] = i;
    for (const end = i + song.counts[call]!; i < end; i++) {
      cycle[i] = call * cyclesPerCall;
      sid[i] = song.writes[3 * i]!;
      register[i] = song.writes[3 * i + 1]!;
      value[i] = song.writes[3 * i + 2]!;
    }
  }
  first[song.ticks + 1] = i;
  return {
    clock,
    frequency: CLOCK_HZ[clock],
    cyclesPerCall,
    sidAddresses: sidModels.map((_, chip) => 0xd400 + 0x20 * chip),
    sidModels: [...sidModels],
    calls: song.ticks,
    firstSlot: 1,
    first,
    cycle,
    sid,
    register,
    value,
    timing: "call",
    environment: {
      emulator: { name: "Furnace engine", version: FURNACE_VERSION },
      tickRate: song.rate,
      songLoopsAfterCalls: [...song.loops],
      songStopped: song.stopped,
    },
  };
}

async function capture(project: Uint8Array, options: FurnaceOptions): Promise<FurnaceProject | NativeFailure> {
  const program = options.env.FURNACE_REGDUMP;
  if (!program) return failure("player-unavailable", "FURNACE_REGDUMP is not set");
  const hash = await identify(path.resolve(program));
  if (typeof hash !== "string") return hash;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sidsource-furnace-"));
  let dump: Dump;
  try {
    await fs.writeFile(path.join(dir, "a.fur"), project);
    const maxCalls = options.maxCalls ?? DEFAULT_LIMIT_CALLS + MAX_ALIGNMENT;
    const failed = await play(path.resolve(program), ["a.fur", "a.json", String(maxCalls), String(PASSES)], dir, options);
    if (failed) return failed;
    try { dump = JSON.parse(await fs.readFile(path.join(dir, "a.json"), "utf8")) as Dump; } catch {
      return failure("player-failed", "furnace-regdump wrote no readable output");
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
  const chips = dump.systems;
  if (chips.length === 0 || chips.some((chip) => !chip.c64)) return failure("unsupported-runtime", "the module uses a chip other than the SID");
  const clocks = new Set(chips.map((chip) => (Object.keys(CLOCK_HZ) as ClockName[]).find((name) => Math.abs(CLOCK_HZ[name] - chip.chipClock!) <= 1)));
  const [clock] = clocks;
  if (clocks.size !== 1 || !clock) return failure("unsupported-runtime", "the SID clock is neither PAL nor NTSC, or differs between the chips");
  if (dump.subsongs.some((song) => song.samples)) return failure("unsupported-runtime", "the module plays samples, whose writes are not logged");
  if (dump.subsongs.some((song) => song.rateChange || song.ticks === 0)) return failure("unsupported-runtime", "a subsong changes its tick rate or plays no tick");
  const sidModels = chips.map((chip) => chip.model!);
  // Furnace's hard restart is a setting of the chip and applies to every instrument that plays on it; an instrument
  // has none of its own.
  const restartWindow: RestartWindow = (gateOn) => Math.min(3, Math.max(0, chips[gateOn.sid]?.restartTicks ?? 0));
  return {
    player: {
      name: "Furnace engine (furnace-regdump)",
      version: FURNACE_VERSION,
      sha256: hash,
      options: { sourceSha256: FURNACE_SOURCE_SHA256, harnessSha256: FURNACE_HARNESS_SHA256, passes: PASSES },
    },
    subtunes: dump.subsongs.map((song) => ({ execution: toExecution(song, clock, sidModels), startupCalls: 0, restartWindow })),
    assumptions: [{ field: "sidAddresses", value: "$D400 upwards in steps of $20", reason: "a Furnace module names chips, not addresses; comparisons use the chip number" }],
  };
}

export const furnaceAdapter: FurnaceAdapter = { format: "furnace", capture };
