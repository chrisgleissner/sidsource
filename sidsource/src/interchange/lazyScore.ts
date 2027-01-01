// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The part of scoreInput.ts that the commands which start fast (bin.ts) load at once. The format registry is loaded only
// for a file that is not plainly a score.

import { extname } from "node:path";
import { SidSourceOperationError, type CliIo } from "../cliCore.js";
import type { ImportRecord, LoadedScore, ScoreInputOptions } from "./scoreInput.js";

const SCORE_EXTENSIONS = new Set([".yaml", ".yml", ".sidsource", ".sidwave"]);

/** Text with the keys of a score, or text in a file named as a score: nothing to import. */
export function isPlainScore(bytes: Uint8Array, file: string): boolean {
  if (bytes.includes(0)) return false;
  const text = Buffer.from(bytes.subarray(0, 8192)).toString("latin1");
  if (/^[PR]SID/.test(text)) return false;
  return /^[ \t]*["']?(?:sidsource|sidwave)["']?[ \t]*:/m.test(text) || (/^song[ \t]*:/m.test(text) && /^voices[ \t]*:/m.test(text))
    || SCORE_EXTENSIONS.has(extname(file).toLowerCase());
}

/** Runs `next` with the value, at once when it is there already, so that a command on a score stays synchronous. */
export function chain<T, U>(value: T | Promise<T>, next: (value: T) => U): U | Promise<Awaited<U>> {
  return value instanceof Promise ? (value.then(next) as Promise<Awaited<U>>) : next(value);
}

/** `loadScore` of scoreInput.ts, at once for a plain score. */
export function loadScore(bytes: Uint8Array, file: string, options: ScoreInputOptions = {}): LoadedScore | Promise<LoadedScore> {
  if (options.from === undefined && isPlainScore(bytes, file)) return { text: Buffer.from(bytes).toString("utf8") };
  return import("./scoreInput.js").then((m) => m.loadScore(bytes, file, options));
}

/** For commands that change or lock a score file: a file of another format is refused, never rewritten. */
export function requireScoreFile(bytes: Uint8Array, file: string, command: string, instead: string): void {
  if (isPlainScore(bytes, file)) return;
  const message = `not a SIDSource score file, and ${command} works on one; ${instead}`;
  // A text file that is not a score is an invalid score; a binary file is the wrong input.
  if (bytes.includes(0) || /^[PR]SID/.test(Buffer.from(bytes.subarray(0, 4)).toString("latin1"))) throw new SidSourceOperationError("input", `${file}: ${message}`, { file });
  throw new SidSourceOperationError("validation", message, { file });
}

const SHOWN_LOSSES = 3, SHOWN_LENGTH = 90;
const ORDER = { lost: 0, approx: 1, info: 2 } as const;

/** One line for standard error: that the file was imported, how many losses the importer reports and the first ones. */
export function importLine(record: ImportRecord): string {
  const losses = record.losses.filter((loss) => loss.severity !== "info").sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  const short = (text: string): string => (text.length > SHOWN_LENGTH ? `${text.slice(0, SHOWN_LENGTH - 3)}...` : text);
  const which = record.songs !== undefined && record.songs > 1 ? ` (song ${record.song} of ${record.songs})` : "";
  const what = `note: ${record.file}: imported from ${record.name}${which} into SIDSource text`;
  const more = losses.length - SHOWN_LOSSES;
  const line = losses.length === 0 ? `${what}; the importer reports no losses`
    : `${what}; ${losses.length} loss${losses.length === 1 ? "" : "es"}: ${losses.slice(0, SHOWN_LOSSES).map((l) => short(l.message)).join(" | ")}${more > 0 ? ` | and ${more} more (--json lists all)` : ""}`;
  // Control characters of a file's content must not reach the terminal.
  return line.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ");
}

/** Says once per run and file that it was imported; --json output gets the records. */
export function noteImport(io: CliIo, record: ImportRecord | undefined): void {
  if (!record) return;
  if (io.imports?.some((r) => r.file === record.file && r.format === record.format && r.song === record.song)) return;
  io.imports?.push(record);
  io.err(`${importLine(record)}\n`);
}

/** Adds `imports`, with every loss, to a JSON envelope of a run that imported a file. */
export function recordImports(io: CliIo): CliIo {
  const imports: ImportRecord[] = [];
  return { ...io, imports, out: (text) => io.out(imports.length ? withImports(text, imports) : text) };
}

function withImports(text: string, imports: readonly ImportRecord[]): string {
  if (!text.startsWith("{")) return text;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return text; }
  const report = value as { ok?: unknown; command?: unknown };
  if (typeof report.ok !== "boolean" || typeof report.command !== "string") return text;
  return `${JSON.stringify({ ...report, imports }, null, text.startsWith("{\n") ? 2 : undefined)}\n`;
}
