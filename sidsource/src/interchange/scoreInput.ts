// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The one way a command that takes a score takes any other file: the format registry recognises the file (content first,
// then extension) and its importer turns it into SIDSource text. The command then works on that text alone. This module
// knows no single format, only the registry interface.

import { extname } from "node:path";
import { SidSourceOperationError, UsageError, classifyError, type CliIo } from "../cliCore.js";
import { ambiguityMessage } from "./convert.js";
import { chain, noteImport } from "./lazyScore.js";
import type { FormatDefinition, ReadContext } from "./formatTypes.js";
import type { Loss } from "./loss.js";
import { detectFormat, formatDefinitions, getFormat } from "./registry.js";

export { chain, importLine, noteImport } from "./lazyScore.js";

export type ScoreInputClass =
  /** SIDSource text, or a text that the score parser has to judge. */
  | { kind: "score" }
  /** A file whose importer gives its score. */
  | { kind: "import"; format: FormatDefinition }
  /** A compiled tune or a register trace: a score can only be recovered from its register writes. */
  | { kind: "recording"; format: FormatDefinition };

export interface ImportRecord {
  file: string;
  /** Registry id and name of the format of the file. */
  format: string;
  name: string;
  /** The imported song (from 1) and the number of songs in the file, when the importer reports one. */
  song: number;
  songs?: number;
  /** Every loss the importer reports. */
  losses: Loss[];
}

export interface LoadedScore {
  text: string;
  /** Present when the file was imported. */
  record?: ImportRecord;
}

export interface ScoreInputOptions {
  /** Song of a file with several songs, from 1. Applies to an imported file only. */
  song?: number;
  /** What to do with a tune or trace instead; follows its name in the message. */
  recording?: string;
  /** Input format, as for `convert --from`; default: detected. */
  from?: string;
  /** Read a register trace as well, which recovers an approximate score with the engine. A SID file is never read. */
  approximate?: boolean;
  /** What a slow reader needs. */
  context?: Pick<ReadContext, "createEngine" | "signal" | "notice">;
}

const inputError = (message: string, file: string, cause?: unknown): SidSourceOperationError =>
  new SidSourceOperationError("input", message, { file }, cause === undefined ? undefined : { cause });

/** Control characters of a file's content must not reach the terminal. */
const printable = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ");

const definition = (id: string): FormatDefinition => formatDefinitions().find((f) => f.id === id)!;

/** What `bytes` are for a command that takes a score. Throws for a file that is neither a score nor readable. */
export function classifyScoreInput(bytes: Uint8Array, file: string): ScoreInputClass {
  const head = Buffer.from(bytes.subarray(0, 4)).toString("latin1");
  // A PSID is a tune whatever else its data looks like, for example an editor's memory image.
  if (head === "PSID" || head === "RSID") return { kind: "recording", format: definition("sid") };
  const binary = bytes.includes(0);
  const detection = detectFormat(bytes, file);
  if (!binary && detection.candidates.some((c) => c.id === "sidsource" && c.by !== "extension")) return { kind: "score" };
  const [first] = detection.candidates;
  if (detection.best && detection.best.id !== "sidsource") {
    const format = definition(detection.best.id);
    if (!format.read) throw inputError(`${file} is a ${format.name} file, which SIDSource cannot read`, file);
    return { kind: format.readIsApproximate ? "recording" : "import", format };
  }
  // A text that no content check claims goes to the score parser, unless its name says it is a tracker or notation file.
  const claimed = first && ["tracker", "notation", "trace"].includes(definition(first.id).caps.kind);
  if (claimed && (binary || first.by === "extension" || detection.ambiguous)) throw inputError(ambiguityMessage(file, detection, bytes.length), file);
  if (binary) throw inputError(`${file} is neither a SIDSource score nor a file that SIDSource reads (${extname(file) || "no extension"}); "sidsource formats" lists the formats`, file);
  return { kind: "score" };
}

function named(format: FormatDefinition, file: string): ScoreInputClass {
  if (format.id === "sidsource") return { kind: "score" };
  if (!format.read) throw inputError(`${file}: ${format.name} cannot be read; "sidsource formats" lists the formats that can`, file);
  return { kind: format.readIsApproximate ? "recording" : "import", format };
}

function importWith(format: FormatDefinition, bytes: Uint8Array, file: string, { song, context }: ScoreInputOptions): LoadedScore | Promise<LoadedScore> {
  if (song !== undefined && song > 1 && !format.songs) throw inputError(`--song ${song}: a ${format.name} file holds one song (1 is the first)`, file);
  const failed = (error: unknown): never => {
    const report = classifyError(error);
    if (report.category === "usage" || report.category === "limit_exceeded" || report.category === "aborted") throw error;
    throw inputError(`cannot import ${file} as ${format.name}: ${printable(report.message)}`, file, error);
  };
  const done = (read: { yaml: string; losses: Loss[]; subtuneCount?: number }): LoadedScore => ({
    text: read.yaml,
    record: { file, format: format.id, name: format.name, song: song ?? 1, ...(read.subtuneCount === undefined ? {} : { songs: read.subtuneCount }), losses: read.losses },
  });
  try {
    const read = format.read!(bytes, { ...context, name: file, ...(song === undefined ? {} : { song }) });
    return read instanceof Promise ? read.then(done, failed) : done(read);
  } catch (error) {
    return failed(error);
  }
}

/**
 * The SIDSource text of `bytes`: the file itself when it is a score, else what its importer makes of it. The result is a
 * promise only when the importer of the format is asynchronous.
 */
export function loadScore(bytes: Uint8Array, file: string, options: ScoreInputOptions = {}): LoadedScore | Promise<LoadedScore> {
  const input = options.from === undefined ? classifyScoreInput(bytes, file) : named(getFormat(options.from), file);
  if (input.kind === "score") return { text: Buffer.from(bytes).toString("utf8") };
  if (input.kind === "recording" && !(options.approximate && input.format.id !== "sid")) {
    throw inputError(`${file} is a ${input.format.name}, not a score; ${options.recording ?? `"sidsource reconstruct" (SID files) or "sidsource convert" recovers an approximate score from it`}`, file);
  }
  return importWith(input.format, bytes, file, options);
}

/** The text a command works on; says on standard error when it comes from an import. */
export function scoreOf(io: CliIo, bytes: Uint8Array, file: string, options: ScoreInputOptions = {}): string | Promise<string> {
  return chain(loadScore(bytes, file, options), (loaded) => {
    noteImport(io, loaded.record);
    return loaded.text;
  });
}

/** For commands that change or lock a score file: a file of another format is refused, never rewritten. */
export function requireScoreFile(bytes: Uint8Array, file: string, command: string, instead: string): void {
  const input = classifyScoreInput(bytes, file);
  if (input.kind !== "score") throw inputError(`${command} works on a SIDSource score file; ${file} is a ${input.format.name}; ${instead}`, file);
}

/**
 * `--song` for the files of a command after their import: an imported score holds the chosen song only, so the number is
 * used up. Files that were imported and files that were not cannot share a number above 1.
 */
export function songAfterImport(imported: readonly boolean[], song: number | undefined): number | undefined {
  if (song === undefined || !imported.includes(true)) return song;
  if (!imported.includes(false)) return undefined;
  if (song === 1) return song;
  throw new UsageError(`--song ${song} cannot choose in an imported file and in a score or SID file at once; make a score of the song first: sidsource convert <file> score.yaml --song ${song}`);
}

/** Follows the import line of a command that compares: what the comparison is against. */
export const COMPARES_IMPORT = "note: the comparison is with SIDSource's playback of the imported score, not with the tracker's own player\n";
