// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

// `sidsource check`: what a game or demo has to reserve for a piece of music, and limits that fail a build.

import { emit, last, parseFlags, parseInteger, reportFailure, guard } from "./cliAuthoring.js";
import { resolve } from "node:path";
import { isPlainScore } from "./interchange/lazyScore.js";
import { EXIT_INCONCLUSIVE, EXIT_LIMIT, EXIT_OK, SidSourceOperationError, UsageError, type CliIo } from "./cliCore.js";
import { packedRange, peakOf, readBytes, readTracker, runNative, TRACKER_FORMATS } from "./tracker/load.js";

export const CHECK_HELP = `sidsource check: size, memory and player cycles of a piece of music, with limits for a build

Usage:
  sidsource check <file> [--max-bytes <n>] [--max-cycles <n>] [--origin <address>] [--allow-dir <dir>] [--json]

<file> is a SIDSource score, measured as its game build ("sidsource compile --target game"), or a GoatTracker, SID-Wizard,
CheeseCutter or SID Factory II file, run in the player of its own editor (see doc/conversion-guarantees.md for the
tools). The report lists what is known: bytes in memory, load range, zero page, the worst-case estimate, the measured
peak cycles of a player call, the play rate, the SID addresses and sound-effect support. A value that cannot be
determined is reported as unknown with the reason; an estimate is never reported as a measurement. Measured cycles are
CPU cycles of the player routine; the VIC's cycle stealing and the caller's interrupt code are not included.

A score's bytes are the player, its variables and its data. The size of a tracker file is known for GoatTracker only,
from the build of its relocator; the bytes of the file itself are not the bytes in memory.

Options:
  --max-bytes <n>    Fail when the music occupies more than <n> bytes of memory.
  --max-cycles <n>   Fail when the measured peak of a player call is more than <n> cycles.
  --origin <address> Load address of a score's game build (default $1000).
  --allow-dir <dir>  Allow "file:" sources and library files of a score below <dir>. May be repeated.
  --json             Machine-readable output.
  -h, --help         Show this text.

Exit codes: 0 all limits are met (or none was given), 5 a limit is exceeded, 6 a limit could not be checked because
its value is unknown, 2 usage error, 3 the input cannot be read.

Examples:
  sidsource check title.sidsource.yaml --max-bytes 4096 --max-cycles 2500
  GT2RELOC=/path/to/gt2reloc sidsource check level1.sng --max-cycles 2500 --json
`;

/** A value with where it comes from; `value` null when it is unknown, and `note` then says why. */
type Known<T> = { value: T | null; note: string };
const known = <T>(value: T, note: string): Known<T> => ({ value, note });
const unknown = <T>(note: string): Known<T> => ({ value: null, note });

type Range = { start: number; end: number };
export type CheckReport = {
  file: string;
  format: string;
  fileBytes: number;
  bytes: Known<number>;
  loadRanges: Known<Range[]>;
  zeroPage: Known<Range[]>;
  estimatedWorstCycles: Known<number>;
  peakCycles: Known<number>;
  playCallsPerSecond: Known<number>;
  sidAddresses: Known<number[]>;
  soundEffects: Known<string>;
};

export type LimitResult = { name: "bytes" | "cycles"; limit: number; value: number | null; result: "pass" | "exceeded" | "unknown"; note: string };

const hex4 = (n: number): string => `$${n.toString(16).toUpperCase().padStart(4, "0")}`;
/** Ranges with `end` behind the last byte. */
const rangeText = (ranges: readonly Range[]): string => ranges.map((r) => (r.end - r.start === 1 ? hex4(r.start) : `${hex4(r.start)}-${hex4(r.end - 1)}`)).join(", ") || "none";
const rangesOf = (addresses: readonly number[]): Range[] => [...new Set(addresses)].sort((a, b) => a - b).reduce<Range[]>((all, at) => {
  const open = all[all.length - 1];
  if (open && open.end === at) open.end++; else all.push({ start: at, end: at + 1 });
  return all;
}, []);

async function scoreReport(io: CliIo, file: string, bytes: Uint8Array, origin: number, allowDirs: string[]): Promise<CheckReport> {
  const [{ parseSidSource }, { compileSidSource }, { confinedReadOptions }] = await Promise.all([
    import("./sidsource.js"), import("./sidSourceGame.js"), import("./sidSourceOps.js"),
  ]);
  const path = resolve(io.cwd, file);
  const { scoreOf } = await import("./interchange/scoreInput.js");
  const text = await scoreOf(io, bytes, file, { recording: '"sidsource sid info" and "sidsource analyze" report on a SID file' });
  const build = guard(file, () => compileSidSource(parseSidSource(text, confinedReadOptions(io.cwd, allowDirs, path)), { target: "game", origin }));
  const { contract, cycles } = build;
  const ranges = [{ start: contract.memory.player.start, end: contract.memory.variables.end }, ...(contract.memory.data ? [contract.memory.data] : [])];
  const measured = cycles.worst === null ? null : Math.max(cycles.worst, cycles.withEffects?.worst ?? 0);
  return {
    file, format: "sidsource", fileBytes: Buffer.byteLength(text),
    bytes: known(ranges.reduce((sum, r) => sum + r.end - r.start, 0), "player, variables and data of the game build"),
    loadRanges: known(ranges, `game build at ${hex4(origin)}`),
    zeroPage: known(rangesOf(contract.zeroPage.flatMap((z) => Array.from({ length: z.bytes }, (_, i) => z.address + i))), "saved and restored by the player"),
    estimatedWorstCycles: known(cycles.estimatedWorst, "analytic upper bound, not a measurement"),
    peakCycles: measured === null ? unknown("the game build was not measured")
      : known(measured, `measured over ${cycles.measuredCalls} play calls${cycles.withEffects ? ", with and without effects" : ""}`),
    playCallsPerSecond: known(Math.round(contract.playCallsPerSecond * 100) / 100, `${contract.playCallsPerFrame} per video frame`),
    sidAddresses: known(contract.sidRegisters.map((r) => r.address), "of the score"),
    soundEffects: known(contract.effects?.length ? `${contract.effects.length} effects through the sfx entry` : "none; the sfx entry does nothing", "of the score"),
  };
}

async function trackerReport(io: CliIo, file: string, bytes: Uint8Array): Promise<CheckReport> {
  const tracker = readTracker(bytes, file);
  if (!tracker) throw new SidSourceOperationError("input", `${file} is neither a SIDSource score nor a GoatTracker, SID-Wizard, CheeseCutter or SID Factory II file`, { file });
  const report: CheckReport = {
    file, format: tracker.format, fileBytes: bytes.length,
    bytes: unknown(""), loadRanges: unknown(""), zeroPage: unknown(""), peakCycles: unknown(""), playCallsPerSecond: unknown(""), sidAddresses: unknown(""),
    estimatedWorstCycles: unknown(`there is no analysis of the ${TRACKER_FORMATS[tracker.format]} player`),
    soundEffects: unknown("the file does not say which player the game will use"),
  };
  const run = await runNative(io, tracker.format, bytes);
  if (typeof run === "string") {
    const why = `the native player is not available (${run})`;
    for (const value of [report.bytes, report.loadRanges, report.zeroPage, report.peakCycles, report.playCallsPerSecond, report.sidAddresses]) value.note = why;
    return report;
  }
  const packed = packedRange(tracker.format, run);
  if (packed) {
    report.bytes = known(packed.bytes, "player and music as gt2reloc builds them");
    report.loadRanges = known([{ start: packed.start, end: packed.end }], "of the gt2reloc build");
  } else {
    report.bytes.note = report.loadRanges.note = `the size of a packed ${TRACKER_FORMATS[tracker.format]} export is not determined; the file holds editor data too`;
  }
  const image = run.subtunes[0]!.image;
  const failed = run.subtunes.find((s) => s.execution.failure);
  report.zeroPage = failed ? unknown("a subtune could not be run to its end")
    : known(rangesOf(run.subtunes.flatMap((s) => s.execution.zeroPageWritten ?? [])), "written in the measured calls");
  const peak = peakOf(run);
  report.peakCycles = typeof peak === "string" ? unknown(peak) : known(peak.cycles, `measured over ${peak.calls} player calls${peak.wholeSong ? ", the whole song" : ", not the whole song"}`);
  report.playCallsPerSecond = known(Math.round((run.subtunes[0]!.execution.frequency / image.cyclesPerCall) * 100) / 100, image.clock);
  report.sidAddresses = known([...image.sidAddresses], "of the native player");
  return report;
}

function limitsOf(report: CheckReport, maxBytes: number | undefined, maxCycles: number | undefined): LimitResult[] {
  const check = (name: LimitResult["name"], limit: number | undefined, { value, note }: Known<number>): LimitResult[] =>
    (limit === undefined ? [] : [{ name, limit, value, note, result: value === null ? "unknown" : value > limit ? "exceeded" : "pass" }]);
  return [...check("bytes", maxBytes, report.bytes), ...check("cycles", maxCycles, report.peakCycles)];
}

const LIMIT_WORDS = { bytes: "bytes in memory", cycles: "measured peak cycles per call" } as const;

function text(report: CheckReport, limits: readonly LimitResult[]): string {
  const line = <T>(label: string, { value, note }: Known<T>, show: (value: T) => string = String): string =>
    `  ${label.padEnd(21)}${value === null ? `unknown: ${note}` : `${show(value)}  (${note})`}`;
  return [
    `${report.file}: ${report.format === "sidsource" ? "SIDSource score" : `${TRACKER_FORMATS[report.format]} file`}, ${report.fileBytes} bytes on disk`,
    line("size in memory", report.bytes, (n) => `${n} bytes`),
    line("load range", report.loadRanges, rangeText),
    line("zero page", report.zeroPage, rangeText),
    line("worst-case estimate", report.estimatedWorstCycles, (n) => `${n} cycles`),
    line("measured peak", report.peakCycles, (n) => `${n} cycles`),
    line("play calls a second", report.playCallsPerSecond),
    line("SID addresses", report.sidAddresses, (list) => list.map(hex4).join(", ")),
    line("sound effects", report.soundEffects),
    ...limits.map((l) => (l.result === "pass" ? `ok: ${l.value} ${LIMIT_WORDS[l.name]}, limit ${l.limit}`
      : l.result === "exceeded" ? `FAILED: ${l.value} ${LIMIT_WORDS[l.name]} exceeds the limit of ${l.limit} by ${l.value! - l.limit}`
        : `FAILED: the limit of ${l.limit} ${LIMIT_WORDS[l.name]} cannot be checked: ${l.note}`)),
  ].join("\n");
}

function parseAddress(value: string): number {
  const hex = /^(?:\$|0x)([0-9a-f]+)$/i.exec(value);
  const address = hex ? parseInt(hex[1]!, 16) : /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(address >= 0 && address <= 0xffff)) throw new UsageError(`--origin needs an address such as $1000, not "${value}"`);
  return address;
}

async function isEditorFile(bytes: Uint8Array, file: string): Promise<boolean> {
  if (isPlainScore(bytes, file)) return false;
  const { classifyScoreInput } = await import("./interchange/scoreInput.js");
  const input = classifyScoreInput(bytes, file);
  return input.kind === "import" && input.format.id in TRACKER_FORMATS;
}

/** `sidsource check`. `args` excludes the command name. */
export async function runCheckCli(args: string[], io: CliIo): Promise<number> {
  const json = args.includes("--json");
  try {
    const p = parseFlags(args, { value: ["--max-bytes", "--max-cycles", "--origin", "--allow-dir"] });
    if (p.help) { io.out(CHECK_HELP); return EXIT_OK; }
    if (p.positional.length !== 1) throw new UsageError("check needs one file: sidsource check <file>");
    const limit = (flag: string): number | undefined => { const value = last(p, flag); return value === undefined ? undefined : parseInteger(flag, value, 0); };
    const maxBytes = limit("--max-bytes"), maxCycles = limit("--max-cycles"), origin = parseAddress(last(p, "--origin") ?? "$1000");
    const file = p.positional[0]!;
    const bytes = readBytes(io, file);
    // A file of an editor is measured in that editor's player; every other file through its score.
    const report = await isEditorFile(bytes, file) ? await trackerReport(io, file, bytes) : await scoreReport(io, file, bytes, origin, p.values.get("--allow-dir") ?? []);
    const limits = limitsOf(report, maxBytes, maxCycles);
    const code = limits.some((l) => l.result === "exceeded") ? EXIT_LIMIT : limits.some((l) => l.result === "unknown") ? EXIT_INCONCLUSIVE : EXIT_OK;
    emit(io, json, "check", { ...report, limits }, text(report, limits), code === EXIT_OK);
    return code;
  } catch (error) {
    return reportFailure("check", json, io, error);
  }
}
