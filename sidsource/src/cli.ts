// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseSidSource } from "./sidsource.js";
import { bundleCommand, lockCommand } from "./cliAssets.js";
import { runRetarget } from "./retargetCli.js";
import { SIDSOURCE_SYMBOL_FORMATS, compileSidSource, sidSourceGamePsid, type SidSourceSymbolFormat } from "./sidSourceGame.js";
import { SIDSOURCE_ASSEMBLERS, renderSidSourceGameInclude, sidSourceRelocationTable, type SidSourceAssembler, type SidSourceRelocationTable } from "./sidSourceGameDeveloper.js";
import {
  classifyError, envelope, EXIT_CODES, EXIT_FAILED, EXIT_OK, EXIT_USAGE, SidSourceOperationError, UsageError, withFile,
  relativePaths, type CliIo,
} from "./cliCore.js";
import { ANALYZE_COMMANDS, takeAnalyzeFlag, type AnalyzeFlags } from "./cliAnalyze.js";
import { reconstructCommand } from "./cliReconstruct.js";
import { INTERCHANGE_COMMANDS as BASE_INTERCHANGE_COMMANDS } from "./interchange/cli.js";
import { HUB_COMMANDS } from "./interchange/convertCli.js";

const INTERCHANGE_COMMANDS = { ...BASE_INTERCHANGE_COMMANDS, ...HUB_COMMANDS };
import { runCompleteCli } from "./cliComplete.js";
import { runSidCli, sidInfoCommand } from "./cliSid.js";
import { runSonglengthsCli } from "./cliSonglengths.js";
import { runStilCli } from "./cliStil.js";
import { isTraceInput, reconstructFromTraceCommand } from "./interchange/traceCli.js";
import { AUTHORING_COMMANDS } from "./cliAuthoringCommands.js";
import { isAdvice } from "./sidSourceLint.js";
import { fileMessage, plainMessage, unknownCommandMessage, usageHint } from "./cliAuthoring.js";
import { SID_PAN_LAYOUTS, SID_PAN_MODES, type SidExportOptions } from "./sidV5.js";
import { runLiveCli } from "./cliLive.js";
import { chain, loadScore, noteImport, scoreOf } from "./interchange/scoreInput.js";
import { recordImports } from "./interchange/lazyScore.js";
import { runPlayCli, runWatchCli } from "./cliPlay.js";
import { RUN_COMMANDS, flagName, takeRunFlag, type RunFlags } from "./cliVerify.js";
import {
  compileSidSourceBytes, confinedReadOptions, describeSidSource, isExampleName, lintSidSource, listSidSourceExamples,
  readExampleScore, type SidSourceOutputFormat,
} from "./sidSourceOps.js";

import { COMMAND_HELP, HELP } from "./cliHelp.js";

export * from "./cliCore.js";
export { HELP };

interface Options {
  positional: string[];
  output?: string;
  format?: string;
  loop?: boolean;
  json: boolean;
  strict: boolean;
  force: boolean;
  help: boolean;
  version: boolean;
  allowDirs: string[];
  target?: string;
  origin?: number;
  dataOrigin?: number;
  /** `compile --song n`: the song the PRG plays and the PSID starts with (0-based). */
  song?: number;
  zeroPage?: number;
  /** `compile --sid-*`: how the SIDs of the score map to a SID file. */
  sid?: SidExportOptions;
  symbols: string[];
  symbolsAll: boolean;
  noMeasure: boolean;
  asm?: string;
  reloc: boolean;
  maxCycles?: number;
  /** `compile --no-sampler`: leave the Ultimate Audio sampler voices out (the SID-only program). */
  noSampler?: boolean;
  /** Flags of verify, render, trace and sid-info. */
  run: RunFlags;
  /** Flags of analyze, compare, isolate, preserve and extract-instruments. */
  analyze: AnalyzeFlags;
}

const VALUE_FLAGS = new Set(["-o", "--output", "--format", "--allow-dir", "--target", "--origin", "--data-origin", "--zp", "--symbols", "--song", "--asm", "--max-cycles", "--sid-version", "--sid-model", "--sid-pan", "--sid-layout"]);

/** Options that only apply to `compile --target game`. */
const GAME_FLAGS: Array<[keyof Options, string]> = [
  ["target", "--target"], ["origin", "--origin"], ["dataOrigin", "--data-origin"], ["zeroPage", "--zp"],
  ["symbols", "--symbols"], ["symbolsAll", "--symbols-all"], ["noMeasure", "--no-measure"], ["asm", "--asm"], ["reloc", "--reloc"], ["maxCycles", "--max-cycles"],
];

function parseAddress(flag: string, text: string): number {
  const match = /^(?:0x([0-9a-f]+)|\$([0-9a-f]+)|([0-9]+))$/i.exec(text.trim());
  if (!match) throw new UsageError(`${flag} needs an address such as 0x1000, $1000 or 4096, not "${text}"`);
  const value = match[3] !== undefined ? Number.parseInt(match[3], 10) : Number.parseInt((match[1] ?? match[2])!, 16);
  if (value > 0xffff) throw new UsageError(`${flag} ${text} is outside $0000-$FFFF`);
  return value;
}

function parseSidFlag(flag: string, value: string): SidExportOptions {
  const pick = <T extends string>(allowed: readonly T[], text: string): T => {
    if (!allowed.includes(text as T)) throw new UsageError(`${flag} needs one of ${allowed.join(", ")}, not "${text}"`);
    return text as T;
  };
  if (flag === "--sid-version") {
    const version = pick(["auto", "4", "5"], value);
    return { version: version === "auto" ? version : version === "4" ? 4 : 5 };
  }
  if (flag === "--sid-model") return { model: pick(["6581", "8580"] as const, value) };
  if (flag === "--sid-layout") return { addressLayout: Number(pick(["0", "1", "2", "3", "4", "5", "6"], value)) };
  const [layout, mode] = value.split("/", 2);
  return { panLayout: pick(SID_PAN_LAYOUTS, layout!), ...(mode === undefined ? {} : { panMode: pick(SID_PAN_MODES, mode) }) };
}

function parseArgs(args: string[], command: string): Options {
  const options: Options = { positional: [], json: false, strict: false, force: false, help: false, version: false, allowDirs: [], symbols: [], symbolsAll: false, noMeasure: false, reloc: false, run: {}, analyze: {} };
  for (let i = 0; i < args.length; i++) {
    let arg = args[i]!;
    let inline: string | undefined;
    if (arg.startsWith("--") && arg.includes("=")) {
      inline = arg.slice(arg.indexOf("=") + 1);
      arg = arg.slice(0, arg.indexOf("="));
    }
    if (arg === "--") { options.positional.push(...args.slice(i + 1)); break; }
    if (takeAnalyzeFlag(command, options.analyze, arg, inline, () => args[++i])) continue;
    if (!(command === "compile" && (arg === "--song" || arg === "--no-sampler")) && takeRunFlag(options.run, arg, inline, () => args[++i])) continue;
    if (VALUE_FLAGS.has(arg)) {
      const value = inline ?? args[++i];
      if (value === undefined) throw new UsageError(`${arg} needs a value`);
      if (arg === "--format") options.format = value;
      else if (arg === "--allow-dir") options.allowDirs.push(value);
      else if (arg === "--target") options.target = value;
      else if (arg === "--origin") options.origin = parseAddress(arg, value);
      else if (arg === "--data-origin") options.dataOrigin = parseAddress(arg, value);
      else if (arg === "--zp") options.zeroPage = parseAddress(arg, value);
      else if (arg === "--song") {
        if (!/^\d+$/.test(value.trim())) throw new UsageError(`--song needs a song index such as 0 or 2, not "${value}"`);
        options.song = Number(value);
      }
      else if (arg.startsWith("--sid-")) options.sid = { ...options.sid, ...parseSidFlag(arg, value) };
      else if (arg === "--asm") options.asm = value;
      else if (arg === "--max-cycles") { if (!/^\d+$/.test(value)) throw new UsageError("--max-cycles needs a nonnegative integer"); options.maxCycles = Number(value); }
      else if (arg === "--symbols") options.symbols.push(...value.split(",").map((name) => name.trim()).filter(Boolean));
      else options.output = value;
    } else if (inline !== undefined) throw new UsageError(`${arg} does not take a value`);
    else if (arg === "--loop") options.loop = true;
    else if (arg === "--audible") options.run.audible = true;
    else if (arg === "--no-loop") options.loop = false;
    else if (arg === "--no-sampler" && command === "compile") options.noSampler = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--force") options.force = true;
    else if (arg === "--symbols-all") options.symbolsAll = true;
    else if (arg === "--no-measure") options.noMeasure = true;
    else if (arg === "--reloc") options.reloc = true;
    else if (arg === "-h" || arg === "--help") options.help = true;
    else if (arg === "-V" || arg === "--version") options.version = true;
    else if (arg !== "-" && arg.startsWith("-")) throw new UsageError(`unknown option ${arg}`);
    else options.positional.push(arg);
  }
  return options;
}

function packageVersion(): string {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  return manifest.version;
}

function pickFile(options: Options, command: string): string {
  if (options.positional.length !== 1) throw new UsageError(`${command} needs exactly one score file`);
  return options.positional[0]!;
}

function rejectOptions(options: Options, command: string, unsupported: Array<[keyof Options, string]>): void {
  for (const [key, flag] of unsupported) {
    const value = options[key];
    if (value !== undefined && value !== false && !(Array.isArray(value) && value.length === 0)) {
      throw new UsageError(`${flag} does not apply to ${command}`);
    }
  }
}

function rejectRunFlags(options: Options, command: string): void {
  const used = Object.keys(options.run);
  if (used.length > 0) throw new UsageError(`${flagName(used[0]!)} does not apply to ${command}`);
}

function readBytes(io: CliIo, file: string): { bytes: Buffer; path: string } {
  const path = resolve(io.cwd, file);
  try {
    return { bytes: readFileSync(path), path };
  } catch (error) {
    throw new SidSourceOperationError("input", `cannot read ${file}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, { file });
  }
}

const RECOVERY = '"sidsource reconstruct" recovers an approximate score from a SID file; "sidsource info" describes the file';

/** Prints a result: the JSON envelope with --json, else the text line. */
function emit(io: CliIo, options: Options, command: string, result: unknown, text: string, ok = true): void {
  io.out(options.json ? `${JSON.stringify(envelope(command, ok, { result }), null, 2)}\n` : `${text}\n`);
}

function validate(io: CliIo, options: Options): number | Promise<number> {
  rejectOptions(options, "validate", [["output", "-o"], ["format", "--format"], ["loop", "--loop/--no-loop"], ["strict", "--strict"], ["force", "--force"], ...GAME_FLAGS]);
  const file = pickFile(options, "validate");
  const { bytes, path } = readBytes(io, file);
  return chain(scoreOf(io, bytes, file, { recording: RECOVERY }), (text) => {
    const description = withFile(file, () => describeSidSource(parseSidSource(text, confinedReadOptions(io.cwd, options.allowDirs, path))));
    emit(io, options, "validate", { file, ...description }, `${file}: valid SIDSOURCE ${description.version}, ${description.voices} voices, ${description.sids} SID${description.sids === 1 ? "" : "s"}`);
    return EXIT_OK;
  });
}

function pickFormat(options: Options): SidSourceOutputFormat {
  if (options.format !== undefined) {
    if (options.format !== "prg" && options.format !== "sid") throw new UsageError(`--format must be prg or sid, not ${options.format}`);
    return options.format;
  }
  return options.output !== undefined && extname(options.output).toLowerCase() === ".sid" ? "sid" : "prg";
}

function sameFile(a: string, b: string): boolean {
  const real = (p: string) => (existsSync(p) ? realpathSync(p) : resolve(p));
  return real(a) === real(b);
}

function compile(io: CliIo, options: Options): number | Promise<number> {
  rejectOptions(options, "compile", [["force", "--force"]]);
  const file = pickFile(options, "compile");
  if (options.target !== undefined && options.target !== "prg" && options.target !== "game") {
    throw new UsageError(`--target must be prg or game, not ${options.target}`);
  }
  if (options.target === "game") {
    rejectOptions(options, "compile --target game", [["strict", "--strict"], ["sid", "a --sid-* option"]]);
    if (options.song !== undefined) throw new UsageError("--song is not available with --target game; the game passes the song to init in A");
    return compileGame(io, options, file);
  }
  rejectOptions(options, "compile without --target game", GAME_FLAGS.filter(([key]) => key !== "target"));
  const format = pickFormat(options);
  if (format !== "sid") rejectOptions(options, "PRG output", [["strict", "--strict"], ["sid", "a --sid-* option"]]);
  if (options.sid?.version === 4 && Object.keys(options.sid).length > 1) throw new UsageError("--sid-model, --sid-pan and --sid-layout belong to version 5");
  const { bytes: input, path } = readBytes(io, file);
  // --song counts from 0 here and from 1 in an importer.
  return chain(loadScore(input, file, { recording: RECOVERY, ...(options.song === undefined ? {} : { song: options.song + 1 }) }), ({ text, record }) => {
    noteImport(io, record);
    return writeCompiled(io, record ? { ...options, song: undefined } : options, file, format, text, path);
  });
}

function writeCompiled(io: CliIo, options: Options, file: string, format: SidSourceOutputFormat, text: string, path: string): number {
  const toStdout = options.output === "-";
  const stem = basename(file, extname(file)).replace(/\.(?:sidsource|sidwave)$/i, "");
  const outPath = toStdout ? undefined : resolve(io.cwd, options.output ?? `${stem}.${format}`);
  if (outPath !== undefined && sameFile(outPath, path)) throw new UsageError("the output file is the input file; refusing to overwrite it");
  const compiled = withFile(file, () => compileSidSourceBytes(parseSidSource(text, confinedReadOptions(io.cwd, options.allowDirs, path)), { format, ...(options.loop === undefined ? {} : { loop: options.loop }), ...(options.song === undefined ? {} : { song: options.song }), ...(options.noSampler ? { sampler: "off" as const } : {}), ...(format === "sid" ? { sid: { ...options.sid, strict: options.strict } } : {}) }));
  const { summary, bytes } = compiled;
  // SIDSource 1.7, bank.load: external: the sampler bank and its manifest go next to the program, for the host that loads the REU.
  const ua = compiled.result.sampler;
  const bankFiles = outPath && ua && ua.load === "external" ? { bin: outPath.replace(/\.[^./]+$/, "") + ".ua.bin", json: outPath.replace(/\.[^./]+$/, "") + ".ua.json" } : undefined;
  if (outPath === undefined) io.outBytes(bytes);
  else {
    try {
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, bytes);
      if (bankFiles && ua) {
        writeFileSync(bankFiles.bin, ua.bank.bytes);
        writeFileSync(bankFiles.json, `${JSON.stringify({ base: ua.base, load: ua.load, target: ua.target, size: ua.bank.bytes.length, entries: ua.bank.entries }, null, 2)}\n`);
      }
    } catch (error) {
      throw new SidSourceOperationError("input", `cannot write ${outPath}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, { file: outPath });
    }
  }
  if (bankFiles) io.err(`sampler bank: ${bankFiles.bin} (${ua!.bank.bytes.length} bytes at REU offset $${ua!.base.toString(16).toUpperCase()}), manifest ${bankFiles.json}\n`);
  const where = outPath ?? "standard output";
  const line = `${where}: ${summary.format.toUpperCase()} ${summary.outputBytes} bytes, ${summary.durationSeconds.toFixed(1)} s, ${summary.sidCount} SID${summary.sidCount === 1 ? "" : "s"}`;
  const report = options.json ? `${JSON.stringify(envelope("compile", true, { result: { file, output: outPath ?? null, ...summary } }), null, 2)}\n` : `${line}\n`;
  // With bytes on standard output the summary goes to standard error so the two never mix.
  if (toStdout) io.err(report); else io.out(report);
  for (const warning of summary.warnings) if (!isAdvice(warning)) io.err(`warning: ${warning}\n`);
  for (const lib of summary.libraries ?? []) io.err(`library ${lib.namespace}: ${lib.name} ${lib.version}, ${lib.licence}, sha256 ${lib.sha256}\n`);
  return EXIT_OK;
}

const SYMBOL_EXTENSIONS: Record<SidSourceSymbolFormat, string> = {
  "64tass": ".64tass", acme: ".acme", kickass: ".kickass", ca65: ".ca65", vice: ".vice", json: ".symbols.json",
};

/** `compile --target game`: raw binaries at the origin, symbol files and the contract. */
function compileGame(io: CliIo, options: Options, file: string): number | Promise<number> {
  if (options.origin === undefined) throw new UsageError("--target game needs --origin");
  const format = options.format ?? (options.output !== undefined && extname(options.output).toLowerCase() === ".sid" ? "sid" : "bin");
  if (format !== "bin" && format !== "sid" && format !== "asm") throw new UsageError(`--format for --target game must be bin, sid or asm, not ${format}`);
  const asm = (options.asm ?? "64tass") as SidSourceAssembler;
  if (!SIDSOURCE_ASSEMBLERS.includes(asm)) throw new UsageError(`--asm must be ${SIDSOURCE_ASSEMBLERS.join(", ")}, not ${asm}`);
  if (options.asm !== undefined && format !== "asm") throw new UsageError("--asm needs --format asm");
  if (options.reloc && format === "sid") throw new UsageError("--reloc describes the player and data bytes; use --format bin or asm");
  if (options.output === "-") throw new UsageError("-o - is not available with --target game (the build has several files)");
  const symbols = options.symbols.map((name) => {
    if (!SIDSOURCE_SYMBOL_FORMATS.includes(name as SidSourceSymbolFormat)) {
      throw new UsageError(`--symbols takes ${SIDSOURCE_SYMBOL_FORMATS.join(", ")}, not ${name}`);
    }
    return name as SidSourceSymbolFormat;
  });
  const { bytes, path } = readBytes(io, file);
  return chain(scoreOf(io, bytes, file, { recording: RECOVERY }), (text) => writeGame(io, options, file, format, asm, symbols, text, path));
}

function writeGame(io: CliIo, options: Options & { origin?: number }, file: string, format: "bin" | "sid" | "asm", asm: SidSourceAssembler, symbols: SidSourceSymbolFormat[], text: string, path: string): number {
  const stem = basename(file, extname(file)).replace(/\.(?:sidsource|sidwave)$/i, "");
  const base = options.output === undefined ? resolve(io.cwd, stem)
    : resolve(io.cwd, options.output).replace(format === "asm" ? /\.(inc|asm|a|s)$/i : /\.(bin|sid)$/i, "");
  // An include keeps the name given with -o when it has a source extension.
  const includePath = options.output !== undefined && /\.(inc|asm|a|s)$/i.test(options.output) ? resolve(io.cwd, options.output) : `${base}.inc`;
  const outputs: Array<{ kind: string; path: string; bytes: number; address?: number }> = [];
  const write = (target: string, bytes: Uint8Array | string, kind: string, address?: number) => {
    if (sameFile(target, path)) throw new UsageError("an output file is the input file; refusing to overwrite it");
    try {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes);
    } catch (error) {
      throw new SidSourceOperationError("input", `cannot write ${target}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, { file: target });
    }
    outputs.push({ kind, path: target, bytes: typeof bytes === "string" ? Buffer.byteLength(bytes) : bytes.length, ...(address === undefined ? {} : { address }) });
  };
  let build;
  let doc;
  // Everything that can fail is computed before the first file is written.
  let include: string | undefined;
  let psid: Uint8Array | undefined;
  let relocation: SidSourceRelocationTable | undefined;
  try {
    doc = parseSidSource(text, confinedReadOptions(io.cwd, options.allowDirs, path));
    const gameOptions = {
      target: "game" as const, origin: options.origin!, dataOrigin: options.dataOrigin, zeroPage: options.zeroPage,
      symbols, symbolsAll: options.symbolsAll, measure: !options.noMeasure, maxCycles: options.maxCycles, ...(options.loop === undefined ? {} : { loop: options.loop }),
    };
    build = compileSidSource(doc, gameOptions);
    if (format === "asm") include = renderSidSourceGameInclude(build, asm, doc.song.title);
    if (format === "sid") psid = sidSourceGamePsid(doc, build);
    if (options.reloc) relocation = sidSourceRelocationTable(doc, gameOptions);
  } catch (error) {
    return withFile(file, (): number => { throw error; });
  }
  try {
    if (include !== undefined) write(includePath, include, `include-${asm}`, build.combinedOrigin);
    else if (psid) write(`${base}.sid`, psid, "psid", build.combinedOrigin);
    else if (build.data) {
      write(`${base}.bin`, build.player, "player", build.contract.memory.player.start);
      write(`${base}.data.bin`, build.data, "data", build.contract.memory.data!.start);
    } else write(`${base}.bin`, build.player, "player", build.contract.memory.player.start);
    if (relocation) write(`${base}.reloc.json`, `${JSON.stringify(relocation)}\n`, "relocation");
  } catch (error) {
    return withFile(file, (): number => { throw error; });
  }
  for (const [name, content] of Object.entries(build.symbols)) write(`${base}${SYMBOL_EXTENSIONS[name as SidSourceSymbolFormat]}`, content!, `symbols-${name}`);
  const { cycles, contract } = build;
  const cycleText = cycles.worst === null ? `upper bound ${cycles.estimatedWorst} cycles per play call (not measured)`
    : `worst ${cycles.worst} cycles per play call (measured over ${cycles.measuredOverSeconds!.toFixed(0)} s), upper bound ${cycles.estimatedWorst}`;
  const line = `${outputs[0]!.path}: game build, player $${contract.memory.player.start.toString(16).toUpperCase()}-$${(contract.memory.player.end - 1).toString(16).toUpperCase()}`
    + `${contract.memory.data ? `, data $${contract.memory.data.start.toString(16).toUpperCase()}-$${(contract.memory.data.end - 1).toString(16).toUpperCase()}` : ""}, ${cycleText}`;
  const report = options.json
    ? `${JSON.stringify(envelope("compile", true, { result: {
      file, target: "game", format, outputs, origin: contract.memory.player.start, dataOrigin: options.dataOrigin ?? null,
      zeroPage: options.zeroPage ?? 0xfb, contract, cycles, labels: build.labels, totalFrames: build.totalFrames,
      durationSeconds: build.durationSeconds, warnings: build.warnings,
      ...(doc.libraries ? { libraries: doc.libraries } : {}),
    } }), null, 2)}\n`
    : `${line}\n`;
  io.out(report);
  for (const warning of build.warnings) if (!isAdvice(warning)) io.err(`warning: ${warning}\n`);
  return EXIT_OK;
}

function lint(io: CliIo, options: Options): number | Promise<number> {
  rejectOptions(options, "lint", [["output", "-o"], ["format", "--format"], ["force", "--force"], ...GAME_FLAGS]);
  const file = pickFile(options, "lint");
  const { bytes, path } = readBytes(io, file);
  return chain(scoreOf(io, bytes, file, { recording: RECOVERY }), (text) => {
  const report = withFile(file, () => lintSidSource(parseSidSource(text, confinedReadOptions(io.cwd, options.allowDirs, path)), options.loop === undefined ? {} : { loop: options.loop }));
  const failed = options.strict && report.actionable > 0;
  emit(io, options, "lint", { file, findings: report.findings, actionable: report.actionable },
    report.findings.length === 0 ? `${file}: no lint findings` : report.formatted.map((line) => `${file}: ${line}`).join("\n"), !failed);
  return failed ? EXIT_FAILED : EXIT_OK;
  });
}

function examples(io: CliIo, options: Options): number {
  rejectOptions(options, "examples", [["format", "--format"], ["loop", "--loop/--no-loop"], ["strict", "--strict"], ["allowDirs", "--allow-dir"], ...GAME_FLAGS]);
  if (options.positional.length > 1) throw new UsageError("examples takes at most one name");
  const name = options.positional[0];
  if (name === undefined) {
    rejectOptions(options, "examples without a name", [["output", "-o"], ["force", "--force"]]);
    const list = listSidSourceExamples();
    emit(io, options, "examples", list, [...list.map((e) => `${e.name.padEnd(18)} ${e.title}: ${e.style}`), "Write and play one: sidsource examples arp_ballad -o . && sidsource play arp_ballad.yaml"].join("\n"));
    return EXIT_OK;
  }
  if (!isExampleName(name)) throw new UsageError(`unknown example "${name}"; run "sidsource examples" for the list`);
  const score = readExampleScore(name);
  if (options.output === undefined) {
    io.out(score);
    return EXIT_OK;
  }
  const target = join(resolve(io.cwd, options.output), `${name}.yaml`);
  if (existsSync(target) && !options.force) throw new UsageError(`${target} exists; use --force to overwrite it`);
  try {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, score);
  } catch (error) {
    throw new SidSourceOperationError("input", `cannot write ${target}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, { file: target });
  }
  emit(io, options, "examples", { name, output: target, bytes: Buffer.byteLength(score) }, `wrote ${target}`);
  return EXIT_OK;
}

type Command = (io: CliIo, options: Options) => number | Promise<number>;
const assetArgs = (options: Options, command: string) => ({ file: pickFile(options, command), ...(options.output === undefined ? {} : { output: options.output }), force: options.force, json: options.json, allowDirs: options.allowDirs });
const lock: Command = (io, options) => lockCommand(io, assetArgs(options, "lock"));
const bundle: Command = (io, options) => bundleCommand(io, assetArgs(options, "bundle"));

const COMMANDS: Record<string, Command> = { validate, compile, lint, examples, lock, bundle, ...RUN_COMMANDS, reconstruct: reconstructCommand, ...ANALYZE_COMMANDS };

/** Every command that the command line accepts, without the old name "sid-info". */
export const commandNames = (): string[] => [...Object.keys(COMMANDS), ...Object.keys(INTERCHANGE_COMMANDS), ...Object.keys(AUTHORING_COMMANDS), "retarget", "complete", "sid", "songlengths", "stil", "play", "watch", "live"];

/** Reports a failure in the form the caller asked for and returns the exit code of its category. */
function fail(io: CliIo, json: boolean, command: string, error: unknown): number {
  const report = classifyError(error);
  if (json) {
    io.out(`${JSON.stringify(envelope(command, false, { error: report }), null, 2)}\n`);
  } else if (report.category === "usage") {
    io.err(`sidsource: ${report.message}\n${usageHint(report.message, command)}`);
  } else if (report.category === "validation" && typeof report.details.file === "string") {
    io.err(`${fileMessage(report.details.file, report.message)}\n`);
  } else {
    io.err(`sidsource: ${plainMessage(report.message)}\n`);
  }
  return EXIT_CODES[report.category];
}

/**
 * Runs the command line. `args` excludes the node binary and script path. The commands validate, compile, lint,
 * examples, sid, songlengths and stil finish synchronously; verify, render and trace return a promise.
 */
export function runCli(args: string[], caller: CliIo): number | Promise<number> {
  const io = caller.imports ? relativePaths(caller, args) : recordImports(relativePaths(caller, args));
  const json = args.includes("--json");
  const [first, ...rest] = args;
  const interchange = first !== undefined && Object.prototype.hasOwnProperty.call(INTERCHANGE_COMMANDS, first) ? INTERCHANGE_COMMANDS[first] : undefined;
  const hvsc = first === "sid" || first === "sid-info" || first === "songlengths" || first === "stil";
  const authoring = first !== undefined && Object.prototype.hasOwnProperty.call(AUTHORING_COMMANDS, first) ? AUTHORING_COMMANDS[first] : undefined;
  const name = first !== undefined && (first === "retarget" || hvsc || interchange || authoring || Object.prototype.hasOwnProperty.call(COMMANDS, first)) ? first : "sidsource";
  try {
    if (first === undefined) { io.err(HELP); return EXIT_USAGE; }
    if (first === "help" && rest[0] !== undefined && !rest[0].startsWith("-")) return runCli([rest[0], "--help"], io);
    if (first === "-h" || first === "--help" || first === "help") { io.out(HELP); return EXIT_OK; }
    const separator = rest.indexOf("--");
    const own = Object.prototype.hasOwnProperty.call(COMMAND_HELP, first) ? COMMAND_HELP[first] : undefined;
    if (own !== undefined && (separator < 0 ? rest : rest.slice(0, separator)).some((arg) => arg === "-h" || arg === "--help")) { io.out(own); return EXIT_OK; }
    if (first === "-V" || first === "--version") { io.out(`${packageVersion()}\n`); return EXIT_OK; }
    if (first === "retarget") return runRetarget(io, rest);
    if (interchange) { const outcome = interchange(rest, io); return outcome instanceof Promise ? outcome.catch((error: unknown) => fail(io, json, name, error)) : outcome; }
    if (first === "complete") return runCompleteCli(rest, io);
    if (first === "sid") return runSidCli(rest, io);
    if (first === "sid-info") return rest.includes("-h") || rest.includes("--help") ? runSidCli(["info", "--help"], io) : sidInfoCommand(io, rest, "sid-info");
    if (first === "songlengths") return runSonglengthsCli(rest, io);
    if (first === "stil") return runStilCli(rest, io);
    if (first === "reconstruct" && (rest.some((arg) => arg === "--from" || arg.startsWith("--from=")) || isTraceInput(rest, io.cwd))) return reconstructFromTraceCommand(rest, io).catch((error: unknown) => fail(io, json, name, error));
    if (authoring) return authoring(rest, io);
    if (first === "play") return runPlayCli(rest, io);
    if (first === "watch") return runWatchCli(rest, io);
    if (first === "live") return runLiveCli(rest, io);
    const command = name === "sidsource" ? undefined : COMMANDS[name];
    if (!command) throw new UsageError(unknownCommandMessage(first, commandNames()));
    const options = parseArgs(rest, name);
    if (options.help) { io.out(HELP); return EXIT_OK; }
    if (options.version) { io.out(`${packageVersion()}\n`); return EXIT_OK; }
    if (!Object.prototype.hasOwnProperty.call(RUN_COMMANDS, name) && name !== "reconstruct" && !Object.prototype.hasOwnProperty.call(ANALYZE_COMMANDS, name)) rejectRunFlags(options, name);
    const outcome = command(io, options);
    return outcome instanceof Promise ? outcome.catch((error: unknown) => fail(io, json, name, error)) : outcome;
  } catch (error) {
    return fail(io, json, name, error);
  }
}
