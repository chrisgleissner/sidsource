// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Command line of the convert hub: `sidsource convert`, `sidsource formats` and `sidsource info`.

import { randomBytes } from "node:crypto";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { setImmediate as yieldToEvents } from "node:timers/promises";
import { EXIT_FAILED, EXIT_INCONCLUSIVE, EXIT_OK, UsageError, envelope, type CliIo } from "../cliCore.js";
import { confinedReadOptions } from "../sidSourceOps.js";
import { parseFlags, numberFlag, readBounded, type InterchangeArgs, refuseDriverAsOutput } from "./cli.js";
import { ambiguityMessage, convert, inputFormat, type ConvertResult } from "./convert.js";
import { InterchangeUsageError } from "./errors.js";
import { decodePacked } from "./packed/index.js";
import { detectFormat, findFormat, formatDefinitions, listFormats, resolveTarget } from "./registry.js";
import { sidPlayerName } from "./sidPlayer.js";
import { lossLines } from "./lossLines.js";
import { REGISTER_LEVELS } from "../verify/native/compareRegister.js";
import { GUARANTEES, renderReport, reportJson, type Requirement, type VerificationReport } from "../verify/native/report.js";
import { verifyConversion } from "../verify/native/verifyConversion.js";

export const CONVERT_HELP = `  sidsource convert <in> [<out>] [--to <format>] [--from <format>] [--song <n>] [--voices <n>] [--keep-score <file>]
                  [--sids 1-10] [--report <file>|-] [--strict] [--dry-run] [--verify] [--force] [--json]
                  [--verify-native] [--require <list>] [--lossless] [--explain]   (see "sidsource convert --help")
  sidsource formats [--json]
  sidsource info <file> [--from <format>] [--json]
`;

const CONVERT_DETAIL = `sidsource convert: convert between the formats that carry C64 music.

Usage:
  sidsource convert <in> [<out>] [--to <format>] [--from <format>] [options]

The input format is detected from the file content (the extension only breaks ties). The target comes from --to, or
from the extension of <out>. Without <out> the output is <input name>.<extension> in the current directory. Existing
files are never overwritten without --force.

Examples:
  sidsource convert song.sng song.mid                 GoatTracker song to MIDI
  sidsource convert tune.mid tune.sid                 MIDI to a playable SID file
  sidsource convert tune.sid tune.sng                 SID to a GoatTracker song, by tracing
  sidsource convert score.yaml --to musicxml          SIDSource score to MusicXML, written to score.musicxml
  sidsource convert song.fur song.sng --dry-run       show the detection, the chain and the expected losses, write nothing
  sidsource convert unknown.bin out.mid --from sidsource  name the input format when it cannot be detected

Options:
  --to <format>        Target format (id, alias or extension). Run "sidsource formats" for the list.
  --from <format>      Input format; skips detection.
  --song <n>           Song or subtune, 1-based (default 1; a .sid: its start song).
  --sids <n>           MOD, MIDI and MusicXML input: spread the voices over 1 to 10 SIDs (3 voices each).
  --voices <n>         Keep at most n voices. The voices with the most notes x pitch range are kept; the others are listed as lost.
  --grid <beats>       Quantisation grid of MIDI and MusicXML input, in quarter notes (default 0.25).
  --mode PAL|NTSC      Clock of imported scores (default PAL).
  --seconds <s>        Horizon of a .sid read, length of a WAV render, end of a BASIC program.
  --model 6581|8580    SID model of a WAV render (default 6581).
  --method auto|decode|trace
                       How a .sid or .prg input is read. auto (default) and trace: recover a .sid by tracing it.
                       decode: read the song data of a tune packed by GoatTracker 2, SID-Wizard or SID Factory II: a shorter score with its
                       patterns and instruments, usually a weaker sound match. A .prg needs decode.
  --driver <file>      Driver for a CheeseCutter or SID Factory II output: an existing song of that format or a driver binary.
  --keep-score <file>  Also write the intermediate SIDSource score.
  --report <file>|-    Write the full report (detection, chain, losses, metrics) as JSON; - prints it.
  --strict             Exit 1, and write nothing, when any loss has severity lost.
  --dry-run            Run the chain in memory and report; write no file. A .sid input is not traced (slow): only the plan is shown.
  --verify             Re-import the output and compare it with the input score: note F1, onset error, octave shifts, voices dropped, and
                       the agreement of waveform, pulse width and cutoff per note.
  --verify-native      Run the source and the output in the players of their editors and report the guarantees project,
                       musical and register. The results do not change the exit code.
  --require <list>     Require guarantees, comma separated: binary, project, musical, register, register:cycle,
                       register:call, register:tolerance, audio, perceptual. Implies --verify-native.
  --lossless           Require project and musical with a complete horizon and no loss of severity approx or lost.
                       --require adds to this list.
  --explain            Print how each element of the source arrives in the output, and the losses.
  --force              Overwrite existing output files.
  --allow-dir <dir>    Allow sample files and libraries of a SIDSource score below <dir>.
  --json               Machine-readable result on standard output.

Losses have a severity: info (nothing musical lost), approx (close, not equal) and lost (content missing in the output).
With --require or --lossless, nothing is written (also not --keep-score) unless every required check passes; the report
is still written. With --verify-native, --require or --lossless, --report writes the report "sidsource.verification/1".
See doc/conversion-guarantees.md.

Native players (--verify-native, --require, --lossless), for goattracker, sidwizard, cheesecutter, sf2 and furnace files:
  GT2RELOC               gt2reloc of GoatTracker 2.77, with its sources in ../src
  GTULTRA_RELOC          gt2reloc of GTUltra 1.5.8, for GTUltra songs, with its sources in ../src
  SIDSOURCE_SIDWIZARD_DIR  SID-Wizard 1.9.7 source tree; 64tass must be on PATH
  FURNACE_REGDUMP        furnace-regdump (scripts/furnace-regdump). A Furnace side never has a complete horizon or audio.
  CheeseCutter and SID Factory II files carry their player and need no tool.

Exit codes: 0 success; 1 --strict found a lost loss or a required check failed; 2 usage; 3 unreadable or ambiguous input;
4 engine unavailable; 5 limit; 6 a required check is inconclusive.
`;

const VALUED = ["-o", "--output", "--to", "--from", "--song", "--voices", "--grid", "--mode", "--seconds", "--model", "--keep-score", "--report", "--title", "--allow-dir", "--sids", "--driver", "--require", "--method"];
const BARE = ["--strict", "--dry-run", "--verify", "--force", "--json", "--verify-native", "--lossless", "--explain", "-h", "--help"];

const stem = (file: string): string => basename(file, extname(file)).replace(/\.(?:sidsource|sidwave)$/i, "");
const wantsHelp = (args: string[]): boolean => args.includes("-h") || args.includes("--help");

function intFlag(a: InterchangeArgs, flag: string, min: number): number | undefined {
  const n = numberFlag(a, flag);
  if (n === undefined) return undefined;
  if (!Number.isInteger(n) || n < min) throw new UsageError(`${flag} needs a whole number of at least ${min}, not "${String(a.flags.get(flag))}"`);
  return n;
}

function choice<T extends string>(a: InterchangeArgs, flag: string, allowed: readonly T[]): T | undefined {
  const v = a.flags.get(flag);
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !allowed.includes(v as T)) throw new UsageError(`${flag} must be ${allowed.join(" or ")}, not "${String(v)}"`);
  return v as T;
}

type Target = { flag: "output" | "--keep-score" | "--report"; name: string; written: boolean };

/** `stat` of a path, or nothing when there is none. */
const statOf = (path: string) => (existsSync(path) ? statSync(path) : undefined);

/** The path with the symbolic links of its existing part resolved, so that two names of one file compare equal. */
function realTarget(path: string): string {
  // A device or a pipe, such as /dev/stdout, has no real path.
  try { return realpathSync(path); } catch {
    const parent = dirname(path);
    return parent === path || existsSync(path) ? path : join(realTarget(parent), basename(path));
  }
}

/**
 * Refuses, before anything runs, every output target that could not be written (V61): a directory, the input or the
 * driver, two targets that are one file or lie inside each other, and a folder that cannot be written.
 */
function checkTargets(io: CliIo, input: string, driver: string | undefined, targets: readonly Target[], force: boolean): void {
  const seen: { flag: string; real: string }[] = [];
  const source = realTarget(input), driverPath = driver === undefined ? undefined : realTarget(resolve(io.cwd, driver));
  for (const { flag, name, written } of targets) {
    const path = resolve(io.cwd, name), real = realTarget(path);
    if (real === source) throw new UsageError(`the ${flag} file is the input file; refusing to overwrite it`);
    if (real === driverPath) throw new UsageError(`the ${flag} file ${name} is the driver file; refusing to overwrite it. Pass another name`);
    const clash = seen.find((other) => other.real === real || other.real.startsWith(real + sep) || real.startsWith(other.real + sep));
    if (clash) throw new UsageError(`${clash.flag} and ${flag} must name different files, neither inside the other`);
    seen.push({ flag, real });
    if (!written) continue;
    let stats;
    try { stats = statOf(path); } catch (error) { throw new InterchangeUsageError(`cannot write ${path}: ${(error as Error).message}`); }
    if (stats?.isDirectory()) throw new UsageError(`${path} is a directory`);
    if (stats && !force) throw new UsageError(`${path} exists; use --force to overwrite it`);
    // A regular file is replaced through its folder; a device or a pipe is written itself.
    let place = stats && !stats.isFile() ? path : dirname(real);
    while (!existsSync(place) && dirname(place) !== place) place = dirname(place);
    try {
      if (place !== path && !statSync(place).isDirectory()) throw new Error(`${place} is not a directory`);
      accessSync(place, place === path ? constants.W_OK : constants.W_OK | constants.X_OK);
    } catch (error) {
      throw new InterchangeUsageError(`cannot write ${path}: ${(error as Error).message}`);
    }
  }
}

function requireList(a: InterchangeArgs): Requirement[] {
  const value = a.flags.get("--require");
  if (value === undefined) return [];
  const names = [...GUARANTEES, ...REGISTER_LEVELS.map((l) => `register:${l}`)] as string[];
  return String(value).split(",").map((part) => {
    const name = part.trim();
    if (!names.includes(name)) throw new UsageError(`--require takes a comma separated list of ${names.join(", ")}, not "${name}"`);
    const [guarantee, level] = name.split(":") as [Requirement["guarantee"], Requirement["level"]];
    return { guarantee, ...(level ? { level } : {}) };
  });
}

/**
 * The temporary file of an output in its target directory (V62). It is removed unless `commit` renames it, also when the
 * process ends on a second interrupt. A device or a pipe cannot be renamed over and is written on `commit`.
 */
function stage(io: CliIo, target: string, bytes: Uint8Array | string) {
  const named = resolve(io.cwd, target);
  const stats = statOf(named);
  if (stats && !stats.isFile()) {
    return { path: named, bytes: (): Uint8Array => Buffer.from(bytes), commit: (): void => writeFileSync(named, bytes), discard: (): void => {} };
  }
  // The file that a symbolic link points to is replaced, not the link.
  const path = stats ? realpathSync(named) : named;
  const temporary = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
  let createdDirectory: string | undefined, pending = true;
  const discard = (): void => {
    process.removeListener("exit", discard);
    if (!pending) return;
    pending = false;
    rmSync(temporary, { force: true });
    if (!createdDirectory) return;
    // Another output may lie in a directory that was created for this one, so only empty directories are removed.
    for (let directory = dirname(path); directory.startsWith(createdDirectory); directory = dirname(directory)) {
      try { rmdirSync(directory); } catch { break; }
    }
  };
  process.on("exit", discard);
  try {
    createdDirectory = mkdirSync(dirname(path), { recursive: true });
    writeFileSync(temporary, bytes, { flag: "wx" });
    if (stats) chmodSync(temporary, stats.mode);
  } catch (error) {
    discard();
    throw new InterchangeUsageError(`cannot write ${path}: ${(error as Error).message}`);
  }
  return {
    path: named,
    bytes: (): Uint8Array => readFileSync(temporary),
    commit(): void {
      renameSync(temporary, path);
      pending = false;
      process.removeListener("exit", discard);
    },
    discard,
  };
}

async function convertCommand(args: string[], io: CliIo): Promise<number> {
  try { return await convertCommandInner(args, io); } catch (error) {
    // Every usage error of convert points to its help.
    if (error instanceof UsageError && !/--help|use --force/.test(error.message)) throw new UsageError(`${error.message} (see "sidsource convert --help")`);
    throw error;
  }
}

async function convertCommandInner(args: string[], io: CliIo): Promise<number> {
  if (wantsHelp(args)) { io.out(CONVERT_DETAIL); return EXIT_OK; }
  if (args.some((arg) => arg === "--max-version" || arg.startsWith("--max-version="))) {
    throw new UsageError("--max-version was removed in sidsource 0.13.0: the importer chooses the score version; use the archived npm release sidwave@0.12.1 for older versions");
  }
  const a = parseFlags(args, VALUED, BARE);
  if (a.positional.length < 1 || a.positional.length > 2) throw new UsageError("convert needs an input file and optionally an output file: sidsource convert <in> [<out>] [--to <format>]");
  const [file, out] = a.positional as [string, string | undefined];
  const outFlag = (a.flags.get("-o") ?? a.flags.get("--output")) as string | undefined;
  if (out !== undefined && outFlag !== undefined) throw new UsageError("name the output once: as the second argument or with -o");
  const outputName = out ?? outFlag;
  const json = a.flags.has("--json");
  const dryRun = a.flags.has("--dry-run");
  const force = a.flags.has("--force");
  const keepScore = a.flags.get("--keep-score") as string | undefined;
  const reportTarget = a.flags.get("--report") as string | undefined;
  const toStdout = outputName === "-";
  const required = requireList(a);
  const lossless = a.flags.has("--lossless");
  const verification = a.flags.has("--verify-native") || lossless || required.length > 0;
  const explain = a.flags.has("--explain");
  if (toStdout && (json || reportTarget === "-")) throw new UsageError("-o - writes the converted bytes to standard output; --json and --report - cannot share it");
  if (json && reportTarget === "-") throw new UsageError("--report - and --json both print to standard output; use --report <file> with --json");

  const to = a.flags.get("--to") as string | undefined;
  const target = resolveTarget(to, outputName);
  const extensionWarnings: string[] = [];
  if (to !== undefined && outputName !== undefined && !toStdout) {
    const ext = extname(outputName).toLowerCase();
    if (ext && !target.extensions.includes(ext)) extensionWarnings.push(`the output name ${outputName} does not have a ${target.id} extension (${target.extensions.join(", ")}); --to ${to} decides the format`);
  }
  const { bytes, path } = readBounded(io, file);
  const song = intFlag(a, "--song", 1);
  const voices = intFlag(a, "--voices", 1);
  const sids = intFlag(a, "--sids", 1);
  const grid = numberFlag(a, "--grid");
  if (grid !== undefined && !(grid > 0)) throw new UsageError("--grid needs a number above 0");
  const seconds = numberFlag(a, "--seconds");
  if (seconds !== undefined && !(seconds > 0)) throw new UsageError("--seconds needs a number above 0");
  const mode = choice(a, "--mode", ["PAL", "NTSC"] as const);
  const driverFile = a.flags.get("--driver");
  if (driverFile !== undefined && typeof driverFile !== "string") throw new UsageError("--driver needs a file");
  if (driverFile !== undefined && target.id !== "cheesecutter" && target.id !== "sf2") throw new UsageError("--driver applies to a cheesecutter or sf2 output only");
  const driver = typeof driverFile === "string" ? readBounded(io, driverFile).bytes : undefined;
  const model = choice(a, "--model", ["6581", "8580"] as const);
  const method = choice(a, "--method", ["auto", "decode", "trace"] as const);
  const from = a.flags.get("--from") as string | undefined;
  if (from !== undefined && !findFormat(from)) throw new InterchangeUsageError(`unknown format "${from}" for --from; run "sidsource formats"`);
  const title = typeof a.flags.get("--title") === "string" ? (a.flags.get("--title") as string) : undefined;

  const outputPath = toStdout ? undefined : outputName ?? `${stem(file)}${target.extensions[0]!}`;
  // Check every output before the chain runs, so a refusal leaves nothing partial and wastes no time.
  if (outputPath !== undefined && typeof driverFile === "string" && !dryRun) refuseDriverAsOutput(io, driverFile, outputPath);
  const targets: Target[] = [];
  if (outputPath !== undefined) targets.push({ flag: "output", name: outputPath, written: !dryRun });
  if (keepScore !== undefined) targets.push({ flag: "--keep-score", name: keepScore, written: !dryRun });
  if (reportTarget !== undefined && reportTarget !== "-") targets.push({ flag: "--report", name: reportTarget, written: true });
  // A dry run writes the report only, so only a report can collide with the names of the other outputs.
  if (targets.some((t) => t.written)) checkTargets(io, path, typeof driverFile === "string" ? driverFile : undefined, targets, force);

  const notices: string[] = [];
  const options = {
    inputName: file, ...(from === undefined ? {} : { from }), to: target.id,
    ...(song === undefined ? {} : { song }), ...(voices === undefined ? {} : { voices }), ...(sids === undefined ? {} : { sids }), ...(grid === undefined ? {} : { grid }),
    ...(mode ? { mode } : {}), ...(model ? { model } : {}), ...(seconds === undefined ? {} : { seconds }), ...(title === undefined ? {} : { title }),
    ...(driver ? { driver } : {}), ...(method ? { method } : {}),
    verify: a.flags.has("--verify"), timbre: a.flags.has("--verify"), keepScore: keepScore !== undefined,
    readOptions: confinedReadOptions(io.cwd, a.allowDirs, path),
    ...(io.createEngine ? { createEngine: io.createEngine } : {}), ...(io.signal ? { signal: io.signal } : {}),
    notice: (message: string) => { notices.push(message); if (!json) io.err(`notice: ${message}\n`); },
  };

  // A dry run of a .sid input shows the plan without tracing the tune.
  if (dryRun && !verification && !explain) {
    const probe = inputFormat(bytes, options);
    const decodes = probe.format.id === "sid" && method === "decode" && decodePacked(bytes, "sid", { unverifiedEntry: true }).ok;
    if (probe.format.readIsApproximate && !decodes && method !== "decode") {
      const plan = { dryRun: true, traced: false, from: probe.format.id, to: target.id, detected: { format: probe.format.id, by: probe.viaFrom ? "--from" : probe.detection.best?.by, candidates: probe.detection.candidates, warnings: probe.detection.warnings },
        chain: [`read:${probe.format.id}`, "normalise", `plan:${target.id}`, `write:${target.id}`],
        expectedLosses: [{ stage: "read", code: "reconstruct.approximate", severity: "approx", count: 1, message: "Reading a .sid recovers the score by tracing the tune: approximate, slow, limited to the horizon. The F-diff of the recovered score is part of the real report." }],
        output: outputPath === undefined ? null : resolve(io.cwd, outputPath) };
      io.out(json ? `${JSON.stringify(envelope("convert", true, { result: plan }), null, 2)}\n`
        : `dry run: ${file} is ${probe.format.id} (${probe.viaFrom ? "--from" : probe.detection.best?.by}); would write ${plan.output ?? "standard output"}\nchain: ${plan.chain.join(" > ")}\n  approx reconstruct.approximate         reading a .sid or a trace is approximate and slower (not run in a dry run)\n`);
      return EXIT_OK;
    }
  }

  const result = await convert(bytes, options);
  for (const w of [...result.detected.warnings, ...extensionWarnings]) io.err(`warning: ${w}\n`);

  const strictFailed = a.flags.has("--strict") && result.severity === "lost";
  const outputs: Array<{ kind: string; path: string | null; bytes: number; format: string }> = [];
  const score = result.score.endsWith("\n") ? result.score : `${result.score}\n`;
  const writing = !dryRun && !strictFailed;
  let report: VerificationReport | undefined;
  // Stage all files before publication. Publish the report only after the accepted output and score.
  const staged: ReturnType<typeof stage>[] = [];
  const add = (target: string, content: Uint8Array | string) => {
    const file = stage(io, target, content);
    staged.push(file);
    return file;
  };
  let summary: Record<string, unknown>;
  try {
    const main = writing && !toStdout ? add(outputPath!, result.output) : undefined;
    const scoreFile = writing && keepScore !== undefined ? add(keepScore, score) : undefined;
    let candidate: Uint8Array = result.output;
    if (verification || explain) {
      // The checks see exactly the bytes that will be written (V53).
      if (main) candidate = main.bytes();
      report = await verifyConversion(
        { bytes, format: result.from, name: file },
        { bytes: candidate, format: result.to, name: outputPath ?? `output${target.extensions[0]!}` },
        {
          env: io.env ?? process.env, require: required, lossless, losses: result.losses, explain, explainOnly: !verification,
          ...(io.nativeAdapters ? { adapters: io.nativeAdapters } : {}), ...(io.createEngine ? { createEngine: io.createEngine } : {}), ...(io.signal ? { signal: io.signal } : {}),
        },
      );
      // Lets an interrupt arrive before the output is committed.
      await yieldToEvents();
      io.signal?.throwIfAborted();
    }
    const accepted = writing && (!report || report.verdict === "PASS" || report.verdict === "NOT_RUN");
    if (accepted) {
      if (report) report.output.written = true;
      outputs.push({ kind: "output", path: main?.path ?? null, bytes: candidate.length, format: result.to });
      if (scoreFile) outputs.push({ kind: "score", path: scoreFile.path, bytes: Buffer.byteLength(result.score), format: "sidsource" });
    }
    summary = {
      dryRun, ...(dryRun ? { wouldWrite: outputPath === undefined ? null : resolve(io.cwd, outputPath) } : {}), ...(strictFailed ? { strictFailed: true, note: "--strict: a loss with severity lost was found; nothing was written" } : {}),
      from: result.from, to: result.to, ...(result.method ? { method: result.method } : {}), detected: result.detected, chain: result.chain, losses: result.losses, severity: result.severity,
      ...(result.metrics ? { metrics: result.metrics } : {}), notices: result.notices, plan: result.plan, outputs, defaults: result.defaults, timings: result.timings,
      reports: result.reports,
      ...(report && verification ? { verification: report } : {}), ...(report && !verification ? { explain: report.explain } : {}),
    };
    const reportText = reportTarget === undefined ? undefined
      : report && verification ? reportJson(report) : `${JSON.stringify(summary, null, 2)}\n`;
    const reportFile = reportText !== undefined && reportTarget !== "-" ? add(reportTarget!, reportText) : undefined;
    if (accepted) {
      if (main) main.commit();
      else io.outBytes(candidate);
      scoreFile?.commit();
    }
    if (reportFile) {
      reportFile.commit();
      outputs.push({ kind: "report", path: reportFile.path, bytes: Buffer.byteLength(reportText!), format: "json" });
    } else if (reportText !== undefined) {
      io.out(reportText);
    }
  } finally {
    for (const file of staged) file.discard();
  }
  const code = strictFailed || report?.verdict === "FAIL" ? EXIT_FAILED : report?.verdict === "INCONCLUSIVE" ? EXIT_INCONCLUSIVE : EXIT_OK;
  if (json) { io.out(`${JSON.stringify(envelope("convert", code === EXIT_OK, { result: summary }), null, 2)}\n`); return code; }
  if (reportTarget === "-") return code;
  const checks = !report ? "" : verification ? renderReport(report) : explanationLines(report);
  const text = humanSummary(file, result, outputs, dryRun, strictFailed, outputPath === undefined ? undefined : resolve(io.cwd, outputPath)) + checks;
  // With the converted bytes on standard output the summary goes to standard error so the two never mix.
  if (toStdout) io.err(text); else io.out(text);
  return code;
}

function explanationLines(report: VerificationReport): string {
  const { message, features } = report.explain!;
  const rows = features.map((f) => `  ${f.classification.padEnd(11)} ${f.element}${f.candidate && f.candidate !== f.element ? ` -> ${f.candidate}` : ""}`);
  const codes = [...new Set(report.losses.map(({ code }) => code))];
  const losses = codes.length ? `loss codes: ${codes.join(", ")}\n` : "";
  return `${losses}source features in the output:\n${message ? `  not classified: ${message}\n` : ""}${rows.map((r) => `${r}\n`).join("")}`;
}

function humanSummary(file: string, result: ConvertResult, outputs: Array<{ kind: string; path: string | null; bytes: number }>, dryRun: boolean, strictFailed: boolean, wouldWrite?: string): string {
  const lines: string[] = [];
  const where = dryRun ? `dry run, would write ${wouldWrite ?? "standard output"}; nothing written` : outputs.filter((o) => o.kind !== "report").map((o) => `${o.kind} ${o.path ?? "standard output"} (${o.bytes} bytes)`).join(", ");
  lines.push(`${file}: ${result.from} -> ${result.to}; ${where || "nothing written"}`);
  if (result.plan.dropped.length) lines.push(`voices dropped: ${result.plan.dropped.map((id) => `v${id}`).join(", ")}`);
  const losses = lossLines(result.losses);
  lines.push(...(losses.length ? ["losses:", ...losses] : ["losses: none"]));
  const m = result.metrics;
  const value = (n: number | null | undefined): string => (n === null || n === undefined ? "not compared" : String(n));
  if (m) {
    if (!m.available) lines.push(`quality: not measured (${m.reason})`);
    else {
      lines.push(`quality (reference: the score after the import, all voices): note F1 ${value(m.noteF1)} (precision ${value(m.precision)}, recall ${value(m.recall)}), pitch only ${value(m.noteF1PitchOnly)}, drum identity ${value(m.drumIdentity)}`);
      lines.push(`  onset error ${m.onsetError?.matched ? `mean ${m.onsetError.meanMs} ms, max ${m.onsetError.maxMs} ms` : "not compared"} (tolerance ${m.onsetToleranceMs} ms); duration overlap ${value(m.durationOverlap)}; voice agreement ${value(m.voiceAgreement)} (same voice number ${value(m.voiceAgreementIdentity)}); octave shifts ${m.octaveShifted}; voices dropped ${m.voicesDropped}; instruments mapped ${m.instruments?.mapped}/${m.instruments?.used}; length ${m.durationSeconds?.reference} s -> ${m.durationSeconds?.output} s`);
      const t = m.timbre;
      if (t?.available) lines.push(`  timbre: waveform ${value(t.waveform.agreement)}, pulse width ${value(t.pulse.agreement)}, cutoff ${value(t.cutoff.agreement)}; ${t.coverage.comparedCalls} of ${t.coverage.songCalls} player calls of the song compared${t.coverage.complete ? "" : " (incomplete)"}`);
      else if (t) lines.push(`  timbre: not compared (${t.reason})`);
      if (m.sourceVsOutput) lines.push(`  against the ${m.sourceVsOutput.source}: F1 ${value(m.sourceVsOutput.noteF1PitchOnly)} (precision ${value(m.sourceVsOutput.precision)}, recall ${value(m.sourceVsOutput.recall)}), duration overlap ${value(m.sourceVsOutput.durationOverlap)}`);
      if (m.fdiff) lines.push(`  F-diff ${m.fdiff.differingCalls} register-class differences over ${m.fdiff.comparedCalls} calls`);
    }
  }
  if (strictFailed) lines.push("--strict: a loss with severity lost was found; nothing was written");
  return `${lines.join("\n")}\n`;
}

function formatsCommand(args: string[], io: CliIo): number {
  if (wantsHelp(args)) { io.out("sidsource formats [--json]\n  List the formats of \"sidsource convert\": read and write support, how each is detected and what it loses.\n\nExample:\n  sidsource formats\n"); return EXIT_OK; }
  const a = parseFlags(args, [], ["--json"]);
  if (a.positional.length) throw new UsageError("formats takes no arguments");
  const list = listFormats();
  if (a.flags.has("--json")) { io.out(`${JSON.stringify(envelope("formats", true, { result: { formats: list } }), null, 2)}\n`); return EXIT_OK; }
  const w = (n: string, k: keyof (typeof list)[number]): number => Math.max(n.length, ...list.map((f) => String(f[k]).length));
  const idW = w("id", "id"), nameW = w("name", "name");
  const rows = [`${"id".padEnd(idW)}  ${"name".padEnd(nameW)}  read    write  extensions`];
  for (const f of list) rows.push(`${f.id.padEnd(idW)}  ${f.name.padEnd(nameW)}  ${(f.read ? (f.readApproximate ? "approx" : "yes") : "no").padEnd(6)}  ${(f.write ? "yes" : "no").padEnd(5)}  ${f.extensions.join(" ")}`);
  rows.push("", "Detection and losses:");
  for (const f of list) rows.push(`  ${f.id}: detected by ${f.detection}.`, `    ${f.lossSummary}.`);
  io.out(`${rows.join("\n")}\n`);
  return EXIT_OK;
}

function infoCommand(args: string[], io: CliIo): number {
  if (wantsHelp(args)) { io.out("sidsource info <file> [--from <format>] [--sidid <sidid.cfg>] [--json]\n  Detect the format of any supported file and describe it. For a SID file the player is named when SIDSource\n  recognises it, or with --sidid (or SIDID_CFG) when a SIDId signature matches.\n\nExample:\n  sidsource info song.sng\n"); return EXIT_OK; }
  const a = parseFlags(args, ["--from", "--sidid"], ["--json"]);
  if (a.positional.length !== 1) throw new UsageError("info needs exactly one file");
  const file = a.positional[0]!;
  const { bytes } = readBounded(io, file);
  const from = a.flags.get("--from") as string | undefined;
  const detection = detectFormat(bytes, file);
  const format = from !== undefined ? findFormat(from) : detection.best ? formatDefinitions().find((f) => f.id === detection.best!.id) : undefined;
  if (from !== undefined && !format) throw new InterchangeUsageError(`unknown format "${from}" for --from; run "sidsource formats"`);
  if (!format) throw new InterchangeUsageError(ambiguityMessage(file, detection, bytes.length));
  let details: Record<string, unknown> = {};
  try { details = format.describe ? format.describe(bytes) : {}; } catch (error) {
    if (error instanceof RangeError || error instanceof SyntaxError) throw new InterchangeUsageError(`${file} is not a valid ${format.id} file: ${error.message}`);
    throw error;
  }
  if (format.id === "sid") details = { player: sidPlayerName(io, bytes, a.flags.get("--sidid") as string | undefined), ...details };
  const result = {
    file, bytes: bytes.length, format: format.id, name: format.name, confidence: from !== undefined ? 1 : detection.best!.confidence, by: from !== undefined ? "--from" : detection.best!.by,
    readable: format.read !== undefined, writable: format.write !== undefined, details, warnings: detection.warnings, candidates: detection.candidates,
  };
  if (a.flags.has("--json")) { io.out(`${JSON.stringify(envelope("info", true, { result }), null, 2)}\n`); return EXIT_OK; }
  for (const w of detection.warnings) io.err(`warning: ${w}\n`);
  const facts = Object.entries(details).filter(([, v]) => v !== undefined).map(([k, v]) => `  ${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
  io.out(`${file}: ${format.name} (${result.by}, confidence ${result.confidence}), ${bytes.length} bytes\n  can be read: ${result.readable ? "yes" : "no"}; can be written: ${result.writable ? "yes" : "no"}\n${facts.join("\n")}${facts.length ? "\n" : ""}`);
  return EXIT_OK;
}

/** Commands of the convert hub; `cli.ts` merges them with the other interchange commands. */
export const HUB_COMMANDS: Record<string, (args: string[], io: CliIo) => number | Promise<number>> = {
  convert: convertCommand, formats: formatsCommand, info: infoCommand,
};
