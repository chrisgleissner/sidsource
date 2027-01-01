// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Command line for the interchange formats: `sidsource export` and `sidsource import`. `sidsource render` is in renderCli.ts.

import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, resolve } from "node:path";
import { UsageError, envelope, withFile, type CliIo, SidSourceOperationError } from "../cliCore.js";
import { parseSidSource } from "../sidsource.js";
import { chain, loadScore, noteImport } from "./scoreInput.js";
import { confinedReadOptions } from "../sidSourceOps.js";
import { InterchangeUsageError, InterchangeInputError } from "./errors.js";
import { exportEvents } from "./events.js";
import { exportGoatTracker } from "./goattrackerExport.js";
import { unheldLosses } from "./unheld.js";
import { exportMidi } from "./midiExport.js";
import { exportCheeseCutter } from "./cheesecutterExport.js";
import { importCheeseCutter } from "./cheesecutterImport.js";
import { exportSf2 } from "./sf2Export.js";
import { importSf2 } from "./sf2Import.js";
import { exportFurnace } from "./furnaceExport.js";
import { importFurnace } from "./furnaceImport.js";
import { importGoatTracker } from "./goattrackerImport.js";
import { decodePacked, packedImage, recognisePacked, type PackedNote } from "./packed/index.js";
import { loss, type LossCode } from "./loss.js";
import { scoreSpeed, settingNotes, speedNote, tunedScore } from "./packed/settings.js";
import { parseSidFile } from "../sidFile.js";
import { importMod } from "./modImport.js";
import { looksLikeMod } from "./mod.js";
import { looksLikeJch } from "./jch.js";
import { importJch } from "./jchImport.js";
import { importMidi } from "./midiImport.js";
import { exportMusicXml } from "./musicxmlExport.js";
import { exportLosses, lossLines } from "./lossLines.js";
import { lossesFromText } from "./loss.js";
import { warningLosses, type ReportedLoss } from "./builtinFormats.js";
import { findFormat } from "./registry.js";
import { importMusicXml } from "./musicxmlImport.js";
import { importSwi, importSwm } from "./swmImport.js";
import { exportSwi, exportSwm } from "./swmExport.js";

export { InterchangeUsageError };
/** Largest score or interchange file the command line reads. */
export const MAX_INPUT_BYTES = 16 * 1024 * 1024;

export interface InterchangeArgs {
  positional: string[];
  flags: Map<string, string | true>;
  allowDirs: string[];
}

/** Flags with a value, then flags without one. Unknown flags are usage errors. */
export function parseFlags(args: string[], valued: string[], bare: string[]): InterchangeArgs {
  const out: InterchangeArgs = { positional: [], flags: new Map(), allowDirs: [] };
  for (let i = 0; i < args.length; i++) {
    let arg = args[i]!;
    let inline: string | undefined;
    if (arg.startsWith("--") && arg.includes("=")) { inline = arg.slice(arg.indexOf("=") + 1); arg = arg.slice(0, arg.indexOf("=")); }
    if (arg === "--") { out.positional.push(...args.slice(i + 1)); break; }
    if (valued.includes(arg)) {
      const value = inline ?? args[++i];
      if (value === undefined) throw new UsageError(`${arg} needs a value`);
      if (arg === "--allow-dir") out.allowDirs.push(value);
      else if (arg === "--require" && out.flags.has(arg)) throw new UsageError("combine required checks in one comma-separated --require");
      else out.flags.set(arg, value);
    } else if (inline !== undefined) throw new UsageError(`${arg} does not take a value`);
    else if (bare.includes(arg)) out.flags.set(arg, true);
    else if (arg !== "-" && arg.startsWith("-")) throw new UsageError(`unknown option ${arg}`);
    else out.positional.push(arg);
  }
  return out;
}

export function numberFlag(args: InterchangeArgs, flag: string): number | undefined {
  const value = args.flags.get(flag);
  if (value === undefined) return undefined;
  const n = typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) throw new UsageError(`${flag} needs a number, not "${String(value)}"`);
  return n;
}

export function readBounded(io: CliIo, file: string): { bytes: Buffer; path: string } {
  const path = resolve(io.cwd, file);
  try {
    const size = statSync(path).size;
    if (size > MAX_INPUT_BYTES) throw new InterchangeUsageError(`${file} has ${size} bytes; the limit is ${MAX_INPUT_BYTES}`);
    return { bytes: readFileSync(path), path };
  } catch (error) {
    if (error instanceof InterchangeUsageError) throw error;
    throw new InterchangeUsageError(fileProblem("read", file, error));
  }
}

/** A plain sentence for a failed file operation, with the path. */
export function fileProblem(action: "read" | "write", file: string, error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code;
  const reasons: Record<string, string> = {
    ENOENT: action === "read" ? "the file does not exist" : "a directory of the path does not exist", EISDIR: "it is a directory, not a file", ENOTDIR: "a part of the path is a file, not a directory",
    EACCES: "permission denied", EPERM: "operation not permitted", ENOSPC: "no space left on the device", EROFS: "the file system is read only",
  };
  return `cannot ${action} ${file}: ${(code && reasons[code]) ?? code ?? (error as Error).message}`;
}

function sameFile(a: string, b: string): boolean {
  const real = (p: string) => (existsSync(p) ? realpathSync(p) : resolve(p));
  return real(a) === real(b);
}

/** The driver of a CheeseCutter or SID Factory II output is usually a song of the user: it is never overwritten. */
export function refuseDriverAsOutput(io: CliIo, driver: string, target: string): void {
  if (sameFile(resolve(io.cwd, target), resolve(io.cwd, driver))) throw new UsageError(`the output file ${target} is the driver file; refusing to overwrite it. Pass -o <file> with another name`);
}

export function writeOutput(io: CliIo, input: string, target: string, bytes: Uint8Array | string): string {
  const path = resolve(io.cwd, target);
  if (sameFile(path, input)) throw new UsageError("the output file is the input file; refusing to overwrite it");
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  } catch (error) {
    throw new InterchangeUsageError(fileProblem("write", path, error));
  }
  return path;
}

const EXPORT_RECORDING = '"sidsource convert" writes another format from a SID file through a recovered score';
const stem = (file: string): string => basename(file, extname(file)).replace(/\.(?:sidsource|sidwave)$/i, "");

function swmExportCommand(format: "swm" | "swi", file: string, a: InterchangeArgs, io: CliIo): number | Promise<number> {
  const { bytes: input, path } = readBounded(io, file);
  const asked = numberFlag(a, "--song");
  return chain(loadScore(input, file, { recording: EXPORT_RECORDING, ...(asked === undefined ? {} : { song: asked }) }), ({ text, record }) => {
  noteImport(io, record);
  const song = record ? undefined : asked;
  const json = a.flags.has("--json");
  const output = (a.flags.get("-o") ?? a.flags.get("--output")) as string | undefined ?? `${stem(file)}.${format}`;
  try {
    const doc = withFile(file, () => parseSidSource(text, confinedReadOptions(io.cwd, a.allowDirs)));
    const common = song === undefined ? {} : { song };
    let out: Uint8Array;
    let result: Record<string, unknown>;
    if (format === "swi") {
      const which = a.flags.get("--instrument");
      if (typeof which !== "string") throw new UsageError("--format swi needs --instrument <name or index>");
      const r = exportSwi(doc, /^\d+$/.test(which) ? Number(which) : which, common);
      out = r.bytes; result = { losses: r.losses };
    } else {
      const patternRows = numberFlag(a, "--pattern-rows");
      const r = exportSwm(doc, { ...common, ...(patternRows === undefined ? {} : { patternRows }) });
      out = r.bytes; result = { ...r.report };
    }
    const lines = json ? [] : lossLines(exportLosses(doc, format, song, { losses: result.losses as ReportedLoss[] }));
    if (output === "-") { io.outBytes(out); printLines(io, lines, "err"); return 0; }
    const written = writeOutput(io, path, output, out);
    const full = { file, format, output: written, bytes: out.length, ...result };
    io.out(json ? `${JSON.stringify(envelope("export", true, { result: full }), null, 2)}\n` : `${written}: SID-Wizard ${format === "swi" ? "instrument" : "module"}, ${out.length} bytes\n`);
    printLines(io, lines);
    return 0;
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message);
    throw error;
  }
  });
}

function printLines(io: CliIo, lines: readonly string[], stream: "out" | "err" = "out"): void {
  if (lines.length) io[stream](`${lines.join("\n")}\n`);
}

/** Exporters that need the engine and are therefore asynchronous (see traceCli.ts). */
export type AsyncExporter = (file: string, args: InterchangeArgs, io: CliIo, json: boolean) => Promise<number>;
const asyncExporters = new Map<string, AsyncExporter>();
export function registerAsyncExporter(format: string, handler: AsyncExporter): void { asyncExporters.set(format, handler); }

function exportCommand(args: string[], io: CliIo): number | Promise<number> {
  const a = parseFlags(args, ["-o", "--output", "--format", "--song", "--ppq", "--seconds", "--instrument", "--pattern-rows", "--driver", "--allow-dir"], ["--bend", "--json"]);
  if (a.positional.length !== 1) throw new UsageError("export needs exactly one score file");
  const file = a.positional[0]!;
  const output = (a.flags.get("-o") ?? a.flags.get("--output")) as string | undefined;
  const ext = output === undefined ? "" : extname(output).toLowerCase();
  const format = (a.flags.get("--format") as string | undefined) ?? (ext === ".dump" ? "vice-dump" : ext === ".swm" ? "swm" : ext === ".swi" ? "swi" : ext === ".mid" || ext === ".midi" ? "midi" : ext === ".musicxml" || ext === ".xml" ? "musicxml" : ext === ".sng" ? "goattracker" : ext === ".fur" ? "furnace" : ext === ".ct" ? "cheesecutter" : ext === ".sf2" ? "sf2" : "events");
  if (format === "swm" || format === "swi") return swmExportCommand(format, file, a, io);
  const asyncExporter = asyncExporters.get(format);
  if (asyncExporter) return asyncExporter(file, a, io, a.flags.has("--json"));
  if (!["events", "midi", "musicxml", "goattracker", "furnace", "cheesecutter", "sf2"].includes(format)) throw new UsageError(`--format must be events, midi, musicxml, goattracker, furnace, cheesecutter, sf2${[...asyncExporters.keys()].map((k) => `, ${k}`).join("")}, not ${format}`);
  if (a.flags.has("--seconds")) throw new UsageError("--seconds applies to --format vice-dump only");
  if (a.flags.has("--instrument") || a.flags.has("--pattern-rows")) throw new UsageError("--instrument and --pattern-rows apply to --format swi and swm only");
  if (a.flags.has("--driver") && format !== "cheesecutter" && format !== "sf2") throw new UsageError("--driver applies to --format cheesecutter and --format sf2 only");
  if (format !== "midi" && a.flags.has("--bend")) throw new UsageError("--bend applies to --format midi only");
  const { bytes: input, path } = readBounded(io, file);
  const asked = numberFlag(a, "--song");
  return chain(loadScore(input, file, { recording: EXPORT_RECORDING, ...(asked === undefined ? {} : { song: asked }) }), ({ text: scoreText, record }) => {
  noteImport(io, record);
  const song = record ? undefined : asked;
  const ppq = numberFlag(a, "--ppq");
  const json = a.flags.has("--json");
  let lines: string[] = [];
  const done = (result: unknown, text: string): number => {
    io.out(json ? `${JSON.stringify(envelope("export", true, { result }), null, 2)}\n` : `${text}\n`);
    if (!json) printLines(io, lines);
    return 0;
  };
  try {
    const doc = withFile(file, () => parseSidSource(scoreText, confinedReadOptions(io.cwd, a.allowDirs)));
    const common = { ...(song === undefined ? {} : { song }), ...(ppq === undefined ? {} : { ppq }) };
    if (format === "events") {
      const events = exportEvents(doc, common);
      lines = lossLines(exportLosses(doc, "events", song, { losses: [...events.losses, ...unheldLosses(doc, "events", events)] }));
      if (output === undefined || output === "-") {
        if (!json) printLines(io, lines, "err");
        io.out(json ? `${JSON.stringify(envelope("export", true, { result: events }), null, 2)}\n` : `${JSON.stringify(events, null, 2)}\n`);
        return 0;
      }
      const text = `${JSON.stringify(events, null, 2)}\n`;
      const written = writeOutput(io, path, output, text);
      return done({ file, format, output: written, bytes: text.length }, `${written}: ${text.length} bytes of events`);
    }
    if (format === "midi") {
      const result = exportMidi(doc, { ...common, bend: a.flags.has("--bend") });
      const target = output ?? `${stem(file)}.mid`;
      lines = lossLines(exportLosses(doc, "midi", song, { ...result, losses: [...result.losses, ...result.typed] }, a.flags.has("--bend")));
      if (target === "-") { io.outBytes(result.bytes); printLines(io, lines, "err"); return 0; }
      const written = writeOutput(io, path, target, result.bytes);
      return done({ file, format, output: written, bytes: result.bytes.length, ppq: result.ppq, tracks: result.tracks, losses: [...result.losses, ...result.typed.map((l) => l.message)], warnings: result.warnings },
        `${written}: MIDI, ${result.tracks.length} voice tracks, ${result.bytes.length} bytes`);
    }
    if (format === "goattracker") {
      const result = exportGoatTracker(doc, common);
      const target = output ?? `${stem(file)}.sng`;
      lines = lossLines(exportLosses(doc, "goattracker", song, result));
      if (target === "-") { io.outBytes(result.bytes); printLines(io, lines, "err"); return 0; }
      const written = writeOutput(io, path, target, result.bytes);
      const { bytes: _bytes, ...info } = result;
      return done({ file, format, output: written, bytes: result.bytes.length, ...info }, `${written}: GoatTracker GTS5, ${result.voices} channel${result.voices === 1 ? "" : "s"}, ${result.rows} rows, ${result.ticksPerRow} calls per row`);
    }
    if (format === "cheesecutter") {
      const driverFile = a.flags.get("--driver");
      if (typeof driverFile !== "string") throw new UsageError("--format cheesecutter needs --driver <file>: a .ct file or the CheeseCutter player binary (SIDSource does not ship the player)");
      const driver = readBounded(io, driverFile).bytes;
      const result = exportCheeseCutter(doc, { ...common, driver });
      const target = output ?? `${stem(file)}.ct`;
      lines = lossLines(exportLosses(doc, "cheesecutter", song, result));
      if (target === "-") { io.outBytes(result.bytes); printLines(io, lines, "err"); return 0; }
      refuseDriverAsOutput(io, driverFile, target);
      const written = writeOutput(io, path, target, result.bytes);
      const { bytes: _bytes, ...info } = result;
      return done({ file, format, output: written, bytes: result.bytes.length, ...info }, `${written}: CheeseCutter song, ${result.voices} voices, ${result.rows} rows, ${result.framesPerRow} frames per row`);
    }
    if (format === "sf2") {
      const driverFile = a.flags.get("--driver");
      if (typeof driverFile !== "string") throw new UsageError("--format sf2 needs --driver <file>: an .sf2 file or a driver file such as sf2driver11_05.prg from the SID Factory II distribution (SIDSource does not ship the driver)");
      const driver = readBounded(io, driverFile).bytes;
      const result = exportSf2(doc, { ...common, driver });
      const target = output ?? `${stem(file)}.sf2`;
      lines = lossLines(exportLosses(doc, "sf2", song, result));
      if (target === "-") { io.outBytes(result.bytes); printLines(io, lines, "err"); return 0; }
      refuseDriverAsOutput(io, driverFile, target);
      const written = writeOutput(io, path, target, result.bytes);
      const { bytes: _bytes, ...info } = result;
      return done({ file, format, output: written, bytes: result.bytes.length, ...info }, `${written}: SID Factory II song (driver ${result.driver}), ${result.voices} tracks, ${result.rows} rows, ${result.framesPerRow} frames per row`);
    }
    if (format === "furnace") {
      const result = exportFurnace(doc, common);
      const target = output ?? `${stem(file)}.fur`;
      lines = lossLines(exportLosses(doc, "furnace", song, result));
      if (target === "-") { io.outBytes(result.bytes); printLines(io, lines, "err"); return 0; }
      const written = writeOutput(io, path, target, result.bytes);
      const { bytes: _bytes, ...info } = result;
      return done({ file, format, output: written, bytes: result.bytes.length, ...info }, `${written}: Furnace module, ${result.voices} channels, ${result.rows} rows, ${result.ticksPerRow} ticks per row`);
    }
    return musicXmlExport(doc, common, output, path, io, json);
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message);
    throw error;
  }
  });
}

function musicXmlExport(doc: ReturnType<typeof parseSidSource>, common: { song?: number; ppq?: number }, output: string | undefined, input: string, io: CliIo, json: boolean): number {
  const result = exportMusicXml(doc, common);
  const target = output ?? `${stem(input)}.musicxml`;
  const lines = json ? [] : lossLines(exportLosses(doc, "musicxml", common.song, { ...result, losses: [...result.losses, ...result.typed] }));
  if (target === "-") { io.out(result.xml); printLines(io, lines, "err"); return 0; }
  const written = writeOutput(io, input, target, result.xml);
  const summary = { file: input, format: "musicxml", output: written, bytes: Buffer.byteLength(result.xml), divisions: result.divisions, bars: result.bars, parts: result.parts, losses: [...result.losses, ...result.typed.map((l) => l.message)], warnings: result.warnings };
  io.out(json ? `${JSON.stringify(envelope("export", true, { result: summary }), null, 2)}\n` : `${written}: MusicXML, ${result.parts.length} parts, ${result.bars} bars\n`);
  printLines(io, lines);
  return 0;
}

export interface ImportResultLike { yaml: string; report: unknown }
export type ImportHandler = (bytes: Buffer, args: InterchangeArgs) => ImportResultLike;
const importers = new Map<string, ImportHandler>();
export function registerImporter(format: string, handler: ImportHandler): void { importers.set(format, handler); }
/** Importer flags registered by other modules (valued, bare). */
export const IMPORT_VALUED = ["--report", "-o", "--output", "--format", "--grid", "--voices", "--title", "--mode", "--song", "--subtune", "--allow-dir", "--sids", "--transpose", "--speed", "--hard-restart-adsr", "--rows-per-beat"];
export const IMPORT_BARE = ["--no-drums", "--no-bend", "--no-validate", "--json", "--force", "--quality"];

importers.set("musicxml", (bytes, a) => {
  const grid = numberFlag(a, "--grid");
  const voices = numberFlag(a, "--voices");
  const sids = numberFlag(a, "--sids");
  const mode = a.flags.get("--mode") as string | undefined;
  if (mode !== undefined && mode !== "PAL" && mode !== "NTSC") throw new UsageError("--mode must be PAL or NTSC");
  try {
    return importMusicXml(bytes, {
      ...(grid === undefined ? {} : { grid }), ...(voices === undefined ? {} : { voices }), ...(sids === undefined ? {} : { sids }),
      ...(typeof a.flags.get("--title") === "string" ? { title: a.flags.get("--title") as string } : {}),
      ...(mode ? { mode } : {}), drums: !a.flags.has("--no-drums"), validate: !a.flags.has("--no-validate"),
    });
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message);
    throw error;
  }
});

importers.set("goattracker", (bytes, a) => {
  const song = numberFlag(a, "--song");
  const mode = a.flags.get("--mode") as string | undefined;
  if (mode !== undefined && mode !== "PAL" && mode !== "NTSC") throw new UsageError("--mode must be PAL or NTSC");
  const speed = numberFlag(a, "--speed");
  const rowsPerBeat = numberFlag(a, "--rows-per-beat");
  const hr = a.flags.get("--hard-restart-adsr");
  if (hr !== undefined && (typeof hr !== "string" || !/^\$?[0-9a-f]{1,4}$/i.test(hr))) throw new UsageError("--hard-restart-adsr needs a hex value such as 0F00 (GoatTracker -A)");
  try {
    return importGoatTracker(bytes, {
      ...(speed === undefined ? {} : { speed }), ...(rowsPerBeat === undefined ? {} : { rowsPerBeat }), ...(typeof hr === "string" ? { hardRestartAdsr: parseInt(hr.replace("$", ""), 16) } : {}),
      ...(song === undefined ? {} : { song }), ...(typeof a.flags.get("--title") === "string" ? { title: a.flags.get("--title") as string } : {}),
      ...(mode ? { mode } : {}), validate: !a.flags.has("--no-validate"),
    });
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message);
    throw error;
  }
});

for (const kind of ["sid", "prg"] as const) {
  importers.set(kind, (bytes, a) => {
    const attempt = decodePacked(bytes, kind);
    if (!attempt.ok) throw new UsageError(`cannot decode this .${kind} (${attempt.reason}). import reads a tune packed by GoatTracker 2, SID-Wizard or SID Factory II only${kind === "sid" ? "; \"sidsource convert\" recovers other tunes by tracing them" : ""}`);
    const { settings, notes } = attempt.song;
    const header = kind === "sid" ? parseSidFile(bytes) : undefined;
    const song = numberFlag(a, "--song") ?? header?.startSong;
    const mode = (a.flags.get("--mode") as string | undefined) ?? (settings.clock === "NTSC" ? "NTSC" : "PAL");
    if (mode !== "PAL" && mode !== "NTSC") throw new UsageError("--mode must be PAL or NTSC");
    try {
      if (attempt.format.target === "sf2") {
        // The rebuilt file selects song 1; the start song of the header is reported by the decoder.
        const chosen = numberFlag(a, "--song"), title = a.flags.get("--title") ?? header?.name;
        const result = importSf2(attempt.song.bytes, {
          mode, validate: !a.flags.has("--no-validate"),
          ...(chosen === undefined ? {} : { song: chosen }), ...(typeof title === "string" && title ? { title } : {}),
        });
        const said: PackedNote[] = [...notes, { severity: "approx", code: "unpack.sound", message: `Decoded song data: the sound match of the score has not been measured.${kind === "sid" ? " \"sidsource convert\" traces it." : ""}` }];
        result.report.warnings.push(...said.map((note) => loss(note.code as LossCode, note.severity, note.message) as unknown as string));
        return result;
      }
      if (attempt.format.target === "sidwizard") {
        const title = a.flags.get("--title") ?? header?.name;
        const result = importSwm(attempt.song.bytes, {
          mode, validate: !a.flags.has("--no-validate"),
          ...(song === undefined ? {} : { subtune: song }), ...(typeof title === "string" && title ? { title } : {}),
        });
        const said: PackedNote[] = [...notes, { severity: "approx", code: "unpack.sound", message: "Decoded song data: the sound match of the score has not been measured." }];
        result.report.warnings.push(...said.map((note) => loss(note.code as LossCode, note.severity, note.message) as unknown as string));
        return { ...result, yaml: tunedScore(result.yaml, settings, mode) };
      }
      const result = importGoatTracker(attempt.song.bytes, {
        speed: scoreSpeed(settings), hardRestartAdsr: settings.hardRestartAdsr, mode, validate: !a.flags.has("--no-validate"),
        ...(song === undefined ? {} : { song }), ...(typeof a.flags.get("--title") === "string" ? { title: a.flags.get("--title") as string } : {}),
      });
      const clamped = speedNote(settings);
      // Each note keeps its code, so the text output shows every one of them.
      const said: PackedNote[] = [
        ...(clamped ? [clamped] : []), ...settingNotes(settings, { id: "sidsource", kind: "score" }), ...notes,
        { severity: "approx", code: "unpack.sound", message: "Decoded song data: the score usually sounds less like the tune than a traced one. \"sidsource convert\" traces it." },
      ];
      result.report.warnings.push(...said.map((note) => loss(note.code as LossCode, note.severity, note.message) as unknown as string));
      return { ...result, yaml: tunedScore(result.yaml, settings, mode) };
    } catch (error) {
      if (kind === "sid" && error instanceof InterchangeInputError) throw new InterchangeInputError(`the song was decoded, but it cannot become a score (${error.message}); "sidsource convert" traces it instead`);
      if (error instanceof RangeError) throw new UsageError(error.message);
      throw error;
    }
  });
}

importers.set("mod", (bytes, a) => {
  const sids = numberFlag(a, "--sids");
  const transpose = numberFlag(a, "--transpose");
  const mode = a.flags.get("--mode") as string | undefined;
  if (mode !== undefined && mode !== "PAL" && mode !== "NTSC") throw new UsageError("--mode must be PAL or NTSC");
  try {
    const result = importMod(bytes, {
      ...(sids === undefined ? {} : { sids }), ...(transpose === undefined ? {} : { transpose }),
      ...(typeof a.flags.get("--title") === "string" ? { title: a.flags.get("--title") as string } : {}), ...(mode ? { mode } : {}), validate: !a.flags.has("--no-validate"), quality: a.flags.has("--quality"),
    });
    return { yaml: result.yaml, report: result.report };
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message);
    throw error;
  }
});

importers.set("jch", (bytes, a) => {
  const mode = a.flags.get("--mode") as string | undefined;
  if (mode !== undefined && mode !== "PAL" && mode !== "NTSC") throw new UsageError("--mode must be PAL or NTSC");
  return importJch(bytes, { ...(typeof a.flags.get("--title") === "string" ? { title: a.flags.get("--title") as string } : {}), ...(mode ? { mode } : {}), validate: !a.flags.has("--no-validate") });
});

importers.set("furnace", (bytes, a) => {
  const mode = a.flags.get("--mode") as string | undefined;
  if (mode !== undefined && mode !== "PAL" && mode !== "NTSC") throw new UsageError("--mode must be PAL or NTSC");
  const song = numberFlag(a, "--song");
  return importFurnace(bytes, { ...(song === undefined ? {} : { song }), ...(typeof a.flags.get("--title") === "string" ? { title: a.flags.get("--title") as string } : {}), ...(mode ? { mode } : {}), validate: !a.flags.has("--no-validate") });
});

importers.set("cheesecutter", (bytes, a) => {
  const song = numberFlag(a, "--song");
  const mode = a.flags.get("--mode") as string | undefined;
  if (mode !== undefined && mode !== "PAL" && mode !== "NTSC") throw new UsageError("--mode must be PAL or NTSC");
  try {
    return importCheeseCutter(bytes, {
      ...(song === undefined ? {} : { song }), ...(typeof a.flags.get("--title") === "string" ? { title: a.flags.get("--title") as string } : {}),
      ...(mode ? { mode } : {}), validate: !a.flags.has("--no-validate"),
    });
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message);
    throw error;
  }
});

importers.set("sf2", (bytes, a) => {
  const song = numberFlag(a, "--song");
  const mode = a.flags.get("--mode") as string | undefined;
  if (mode !== undefined && mode !== "PAL" && mode !== "NTSC") throw new UsageError("--mode must be PAL or NTSC");
  try {
    return importSf2(bytes, {
      ...(song === undefined ? {} : { song }), ...(typeof a.flags.get("--title") === "string" ? { title: a.flags.get("--title") as string } : {}),
      ...(mode ? { mode } : {}), validate: !a.flags.has("--no-validate"),
    });
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message);
    throw error;
  }
});

/** A .sid or .prg is a packed tune when a packer's player is in it; else it may still be another importer's, such as JCH. */
const detect = (file: string, bytes: Buffer): string | undefined => {
  const kind = ["PSID", "RSID"].includes(bytes.subarray(0, 4).toString("latin1")) ? "sid" : extname(file).toLowerCase() === ".prg" ? "prg" : undefined;
  if (kind) {
    const image = packedImage(bytes, kind);
    if (image && recognisePacked(image)) return kind;
  }
  return detectByContent(file, bytes) ?? kind;
};

const detectByContent = (file: string, bytes: Buffer): string | undefined => {
  if ((bytes[2] === 0x37 && bytes[3] === 0x13) || extname(file).toLowerCase() === ".sf2") return "sf2";
  if (bytes.subarray(0, 3).toString("latin1") === "CC2" || extname(file).toLowerCase() === ".ct") return "cheesecutter";
  if (bytes.subarray(0, 4).toString("latin1") === "MThd") return "midi";
  const ext = extname(file).toLowerCase();
  const id = bytes.subarray(2, 6).toString("latin1");
  if (ext === ".swi") return "swi";
  if (id === "SWM1" || id === "SWMS" || ext === ".swm" || ext === ".sws") return "swm";
  if (ext === ".musicxml" || ext === ".xml") return "musicxml";
  if (ext === ".mxl") return "musicxml";
  if (bytes.subarray(0, 4).toString("latin1") === "GTS5" || bytes.subarray(0, 4).toString("latin1") === "GTS4" || bytes.subarray(0, 4).toString("latin1") === "GTS3" || bytes.subarray(0, 4).toString("latin1") === "GTS2" || ext === ".sng") return "goattracker";
  if (ext === ".mod" || looksLikeMod(bytes)) return "mod";
  if (looksLikeJch(bytes)) return "jch";
  if (ext === ".fur" || bytes[0] === 0x78 || bytes.subarray(0, 16).toString("latin1").startsWith("-Furnace module-")) return "furnace";
  return undefined;
};

importers.set("midi", (bytes, a) => {
  const grid = numberFlag(a, "--grid");
  const voices = numberFlag(a, "--voices");
  const sids = numberFlag(a, "--sids");
  const mode = a.flags.get("--mode") as string | undefined;
  if (mode !== undefined && mode !== "PAL" && mode !== "NTSC") throw new UsageError("--mode must be PAL or NTSC");
  try {
    return importMidi(bytes, {
      ...(grid === undefined ? {} : { grid }), ...(voices === undefined ? {} : { voices }), ...(sids === undefined ? {} : { sids }),
      ...(typeof a.flags.get("--title") === "string" ? { title: a.flags.get("--title") as string } : {}),
      ...(mode ? { mode } : {}), drums: !a.flags.has("--no-drums"), bend: !a.flags.has("--no-bend"), validate: !a.flags.has("--no-validate"),
    });
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message);
    throw error;
  }
});

for (const format of ["swm", "swi"]) {
  importers.set(format, (bytes, a) => {
    const subtune = numberFlag(a, "--subtune");
    const mode = a.flags.get("--mode") as string | undefined;
    if (mode !== undefined && mode !== "PAL" && mode !== "NTSC") throw new UsageError("--mode must be PAL or NTSC");
    try {
      return (format === "swi" ? importSwi : importSwm)(bytes, {
        ...(subtune === undefined ? {} : { subtune }), ...(typeof a.flags.get("--title") === "string" ? { title: a.flags.get("--title") as string } : {}),
        ...(mode ? { mode } : {}), validate: !a.flags.has("--no-validate"),
      });
    } catch (error) {
      if (error instanceof RangeError) throw new UsageError(error.message);
      throw error;
    }
  });
}

function importCommand(args: string[], io: CliIo): number {
  const a = parseFlags(args, IMPORT_VALUED, IMPORT_BARE);
  if (a.positional.length !== 1) throw new UsageError("import needs exactly one input file");
  const file = a.positional[0]!;
  const { bytes, path } = readBounded(io, file);
  const magic = bytes.subarray(0, 4).toString("latin1");
  const explicit = a.flags.get("--format") as string | undefined;
  if ((magic === "PSID" || magic === "RSID") && explicit === undefined) {
    const image = packedImage(bytes, "sid");
    if (!image || !recognisePacked(image)) throw new SidSourceOperationError("input", `${file} is a SID file without a player that "import" reads (GoatTracker 2, SID-Wizard, SID Factory II); "sidsource reconstruct ${file} -o score.yaml" recovers an approximate score`, { file });
  }
  const format = explicit ?? detect(file, bytes);
  if (format === undefined) throw new UsageError(`cannot tell the format of ${file}; pass --format midi, musicxml, goattracker, furnace, cheesecutter, sf2, mod, jch, swm, swi, sid or prg`);
  if (a.flags.get("-o") === "-" || a.flags.get("--output") === "-") {
    if (a.flags.has("--json")) throw new UsageError("import -o - writes the YAML to stdout; --json cannot be combined with it");
  }
  const handler = importers.get(format);
  if (!handler) throw new UsageError(`unknown or unavailable import format "${format}"`);
  const output = (a.flags.get("-o") ?? a.flags.get("--output")) as string | undefined ?? `${stem(file)}.yaml`;
  const result = withFile(file, () => handler(bytes, a));
  const json = a.flags.has("--json");
  const reportTarget = a.flags.get("--report") as string | undefined;
  if (reportTarget === "-" && (json || output === "-")) throw new UsageError("--report - prints to standard output; use --report <file> here");
  const summary = (where: string): string => importSummary(file, format, bytes, where, result);
  const writeReport = (): void => {
    const text = `${JSON.stringify(result.report, null, 2)}\n`;
    if (reportTarget === "-") io.out(text);
    else if (reportTarget !== undefined) writeOutput(io, path, reportTarget, text);
  };
  if (reportTarget !== undefined && reportTarget !== "-" && existsSync(resolve(io.cwd, reportTarget)) && !a.flags.has("--force")) throw new UsageError(`${resolve(io.cwd, reportTarget)} exists; use --force to overwrite it`);
  if (output === "-") {
    io.out(result.yaml);
    writeReport();
    io.err(summary("standard output"));
    return 0;
  }
  const target = resolve(io.cwd, output);
  if (existsSync(target) && !a.flags.has("--force")) throw new UsageError(`${target} exists; use --force to overwrite it`);
  const written = writeOutput(io, path, output, result.yaml);
  writeReport();
  if (json) io.out(`${JSON.stringify(envelope("import", true, { result: { file, format, output: written, report: result.report } }), null, 2)}\n`);
  else if (reportTarget !== "-") io.out(summary(written));
  return 0;
}

/** At most 8 lines: what was read and written, the songs, the length and the losses. */
function importSummary(file: string, format: string, bytes: Buffer, written: string, result: ImportResultLike): string {
  const definition = findFormat(format);
  const report = result.report as { losses?: ReportedLoss[]; warnings?: ReportedLoss[] };
  let songs = 1;
  let length = "";
  try {
    const found = definition?.describe?.(bytes).songs;
    if (typeof found === "number") songs = found;
  } catch { /* a file without a song directory, such as an instrument */ }
  try {
    const events = exportEvents(parseSidSource(result.yaml));
    length = `, ${events.durationSeconds.toFixed(1)} s, ${events.voices.length} voice${events.voices.length === 1 ? "" : "s"}`;
  } catch { /* --no-validate, or a score that needs files of --allow-dir */ }
  const losses = lossLines([...lossesFromText("read", report.losses ?? []), ...warningLosses("read", report.warnings ?? [])]);
  const shown = losses.length > 6 ? [...losses.slice(0, 5), `  and ${losses.length - 5} more: --report <file> lists all`] : losses;
  return [
    `${file}: ${definition?.name ?? format} -> ${written}`,
    `${songs === 1 ? "1 song" : `${songs} songs (one imported)`}${length}${shown.length ? "" : ", no losses"}`,
    ...shown, "",
  ].join("\n");
}

/** Commands handled here; `cli.ts` hands the arguments after the command name to the matching function. */
export const INTERCHANGE_COMMANDS: Record<string, (args: string[], io: CliIo) => number | Promise<number>> = {
  export: exportCommand,
  import: importCommand,
};
