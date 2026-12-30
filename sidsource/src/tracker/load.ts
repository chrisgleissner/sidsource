// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

// The tracker files that `diff` and `check` read into the tracker project, and the run of each file in the player of
// its own editor.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SidSourceOperationError, type CliIo } from "../cliCore.js";
import { detectFormat, getFormat } from "../interchange/registry.js";
import { parseSwm } from "../interchange/swm.js";
import type { TrackerProject } from "../interchange/project/model.js";
import type { NativeAdapter, NativeProject } from "../verify/native/adapters/adapter.js";
import { findAdapter, NATIVE_ADAPTERS } from "../verify/native/adapters/registry.js";
import { captureExecution } from "../verify/native/execution.js";
import type { Execution } from "../verify/native/types.js";

export const TRACKER_FORMATS: Readonly<Record<string, string>> = {
  goattracker: "GoatTracker", sidwizard: "SID-Wizard", cheesecutter: "CheeseCutter", sf2: "SID Factory II",
};

export type TrackerFile = {
  name: string;
  bytes: Uint8Array;
  format: string;
  project: TrackerProject;
  /** The editor's number of order position `entry` of voice `voice` of subtune `subtune` (all from 0). */
  orderPosition(subtune: number, voice: number, entry: number): number;
};

export function readBytes(io: CliIo, file: string): Uint8Array {
  try {
    return readFileSync(resolve(io.cwd, file));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new SidSourceOperationError("input", code === "ENOENT" ? `no such file: ${file}` : `cannot read ${file}: ${code}`, { file, code });
  }
}

/** A tracker file holds zero bytes; a score is text. */
export const isBinary = (bytes: Uint8Array): boolean => bytes.includes(0);

/** The tracker project of `bytes`; undefined when the file is of none of the four formats. */
export function readTracker(bytes: Uint8Array, name: string): TrackerFile | undefined {
  const format = detectFormat(bytes, name).best?.id;
  if (!format || !(format in TRACKER_FORMATS)) return undefined;
  let project: TrackerProject | undefined;
  try {
    project = getFormat(format).readProject!(bytes);
  } catch (error) {
    throw new SidSourceOperationError("input", `${name}: ${(error as Error).message}`, { file: name }, { cause: error });
  }
  if (!project) throw new SidSourceOperationError("input", `${name}: this ${TRACKER_FORMATS[format]} file uses a driver or layout that cannot be read as a tracker project`, { file: name });
  return { name, bytes, format, project, orderPosition: orderPositions(format, bytes, project) };
}

/**
 * GoatTracker and SID-Wizard order lists hold transpose and repeat commands at positions of their own, so the position
 * of a pattern is not its index among the patterns. The other two editors number the entries.
 */
function orderPositions(format: string, bytes: Uint8Array, project: TrackerProject): TrackerFile["orderPosition"] {
  if (format !== "goattracker" && format !== "sidwizard") return (_s, _v, entry) => entry;
  const module = format === "sidwizard" ? parseSwm(bytes) : undefined;
  // A byte below this is a pattern number.
  const limit = module ? 0x80 : 0xd0;
  return (s, v, entry) => {
    const channel = project.subtunes[s]!.channels[v]!;
    const list = module ? module.sequences[s * project.subtunes[s]!.channels.length + v] : channel.origin?.bytes;
    if (!list) return entry;
    let seen = 0;
    for (let at = 0; at < list.length; at++) if (list[at]! < limit && seen++ === entry) return at;
    return list.length;
  };
}

export type NativeRun = {
  player: NativeProject["player"];
  subtunes: Array<{ image: NativeProject["subtunes"][number]["image"]; execution: Execution }>;
};

/** Runs every subtune in the editor's own player; a string says why that was not possible. */
export async function runNative(io: CliIo, format: string, bytes: Uint8Array): Promise<NativeRun | string> {
  const adapter = findAdapter(format, io.nativeAdapters ?? NATIVE_ADAPTERS) as NativeAdapter | undefined;
  if (!adapter) return "there is no native player for this format";
  const loaded = await adapter.load(bytes, { env: io.env ?? process.env, ...(io.signal ? { signal: io.signal } : {}) });
  if ("reason" in loaded) return `${loaded.reason}: ${loaded.message}`;
  return { player: loaded.player, subtunes: loaded.subtunes.map(({ image }) => ({ image, execution: captureExecution(image) })) };
}

export type Peak = { cycles: number; calls: number; wholeSong: boolean };

/** The highest cycle count of a player call over all subtunes; a string when a subtune could not be run to its end. */
export function peakOf(run: NativeRun): Peak | string {
  let cycles = 0, calls = 0, wholeSong = true;
  for (const [index, { execution }] of run.subtunes.entries()) {
    if (execution.failure) return `subtune ${index + 1} stops at call ${execution.failure.call}: ${execution.failure.message}`;
    cycles = Math.max(cycles, execution.peakCallCycles ?? 0);
    calls += execution.calls;
    wholeSong &&= execution.loop !== undefined;
  }
  return calls ? { cycles, calls, wholeSong } : "no player call was run";
}

/** Bytes of player and music as the editor's own packer builds them; only GoatTracker's relocator is such a packer. */
export function packedRange(format: string, run: NativeRun): { start: number; end: number; bytes: number } | undefined {
  if (format !== "goattracker") return undefined;
  const range = run.subtunes[0]!.image.memory[0]!;
  return { start: range.address, end: range.address + range.data.length, bytes: range.data.length };
}
