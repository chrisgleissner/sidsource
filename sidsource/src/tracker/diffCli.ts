// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

// `sidsource diff` for tracker files.

import { emit } from "../cliAuthoring.js";
import { EXIT_FAILED, EXIT_OK, UsageError, type CliIo } from "../cliCore.js";
import { audibleRanges, rangeText, type AudibleRange } from "./audible.js";
import { changeLines, diffTracker, summaryLine, type TrackerChange } from "./diff.js";
import { isBinary, packedRange, peakOf, readBytes, readTracker, runNative, TRACKER_FORMATS, type TrackerFile } from "./load.js";

const MAX_RANGES = 12;

function pair(nameA: string, bytesA: Uint8Array, nameB: string, bytesB: Uint8Array): [TrackerFile, TrackerFile] {
  const files = ([[nameA, bytesA], [nameB, bytesB]] as const).map(([name, bytes]) => (isBinary(bytes) ? readTracker(bytes, name) : undefined));
  const describe = (i: number) => (files[i] ? `a ${TRACKER_FORMATS[files[i]!.format]} file` : "not a tracker file (GoatTracker, SID-Wizard, CheeseCutter or SID Factory II)");
  const [a, b] = files;
  if (!a || !b || a.format !== b.format) {
    throw new UsageError(`${nameA} is ${describe(0)} and ${nameB} is ${describe(1)}; diff compares two scores or two files of one tracker format. To check a conversion, use "sidsource convert <source> -o <output> --verify-native"`);
  }
  return [a, b];
}

const delta = (n: number): string => (n > 0 ? `+${n}` : String(n));
const sizeLine = (what: string, a: number, b: number): string => `${what}: ${a} -> ${b} bytes (${a === b ? "unchanged" : delta(b - a)})`;

/** The differences without the players: what the git driver prints. */
export function gitTrackerDiff(path: string, oldBytes: Uint8Array, newBytes: Uint8Array): string {
  const [a, b] = pair(path, oldBytes, path, newBytes);
  const changes = diffTracker(a, b);
  return [`a/${path} -> b/${path} (${TRACKER_FORMATS[a.format]})`, ...changeLines(changes).map((l) => `  ${l}`),
    sizeLine("file size", oldBytes.length, newBytes.length), summaryLine(changes)].join("\n");
}

export async function trackerDiff(io: CliIo, names: [string, string], options: { json: boolean; ignoreFormatting: boolean; audible: boolean }): Promise<number> {
  const [a, b] = pair(names[0], readBytes(io, names[0]), names[1], readBytes(io, names[1]));
  const changes: TrackerChange[] = diffTracker(a, b);
  const equal = changes.length === 0 || (options.ignoreFormatting && changes.every((c) => c.kind === "stored"));

  const runs = [await runNative(io, a.format, a.bytes), await runNative(io, b.format, b.bytes)] as const;
  const [x, y] = runs;
  const lines = [sizeLine("file size", a.bytes.length, b.bytes.length)];
  let packed: { a: number; b: number } | null = null;
  let cycles: { a: number; b: number; wholeSong: boolean } | null = null;
  let audible: { ranges: AudibleRange[]; seconds: number } | null = null;
  let unavailable: string | null = null;
  if (typeof x === "string" || typeof y === "string") {
    unavailable = typeof x === "string" ? x : y as string;
    lines.push(`player cycles: not measured (${unavailable})`);
    if (options.audible) lines.push("audible differences: not determined, the player is not available");
  } else {
    const p = packedRange(a.format, x), q = packedRange(b.format, y);
    if (p && q) { packed = { a: p.bytes, b: q.bytes }; lines.push(sizeLine("packed size (player and music)", p.bytes, q.bytes)); }
    const m = peakOf(x), n = peakOf(y);
    if (typeof m === "string" || typeof n === "string") lines.push(`player cycles: not measured (${typeof m === "string" ? m : n})`);
    else {
      cycles = { a: m.cycles, b: n.cycles, wholeSong: m.wholeSong && n.wholeSong };
      lines.push(`peak player cycles per call (measured${cycles.wholeSong ? "" : ", not the whole song"}): ${m.cycles} -> ${n.cycles} (${m.cycles === n.cycles ? "unchanged" : delta(n.cycles - m.cycles)})`);
    }
    if (options.audible) {
      const count = Math.max(x.subtunes.length, y.subtunes.length);
      const parts = x.subtunes.slice(0, y.subtunes.length).map((s, i) => audibleRanges(s.execution, y.subtunes[i]!.execution, i + 1));
      audible = { ranges: parts.flatMap((p) => p.ranges), seconds: parts.reduce((sum, p) => sum + p.seconds, 0) };
      lines.push(audible.ranges.length ? `playback differs (register writes, ${audible.seconds.toFixed(0)} s compared):` : `playback: same register writes in the ${audible.seconds.toFixed(0)} s compared`);
      lines.push(...audible.ranges.slice(0, MAX_RANGES).map((r) => `  ${rangeText(r, count)}`));
      if (audible.ranges.length > MAX_RANGES) lines.push(`  ... ${audible.ranges.length - MAX_RANGES} more ranges; use --json for all of them`);
    }
  }
  const text = [`${names[0]} -> ${names[1]} (${TRACKER_FORMATS[a.format]})`, ...changeLines(changes).map((l) => `  ${l}`), ...lines, summaryLine(changes)].join("\n");
  emit(io, options.json, "diff", {
    a: names[0], b: names[1], format: a.format, equal, changes,
    size: { file: { a: a.bytes.length, b: b.bytes.length }, packed }, peakCycles: cycles, playerUnavailable: unavailable,
    ...(options.audible ? { audible } : {}),
  }, text, equal);
  return equal ? EXIT_OK : EXIT_FAILED;
}
