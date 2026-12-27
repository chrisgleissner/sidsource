// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDWave Player Exception.

import { traceDocument } from "./compose/trace.js";
import { parseSidwave, SIDWAVE_LATEST_VERSION, SIDWAVE_VERSION, type ParsedSidwave } from "./sidwave.js";
import type { SidwaveReadOptions } from "./sidwavePcm.js";
import { compileSidwaveToPrg, type CompileResult } from "./sidwaveCompiler.js";

function equal<T extends Uint8Array | Uint32Array | Int32Array>(a: T | undefined, b: T | undefined): boolean {
  if (!a || !b) return a === b;
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

interface ScoreVersionOptions {
  readOptions?: SidwaveReadOptions;
  loop?: boolean;
  baseline?: CompileResult;
}

/** Prefer the latest header only when the old and new players produce the same writes on every call. */
export function upgradeScoreVersion(text: string, options?: ScoreVersionOptions): string {
  return preferredScoreVersion(text, options).text;
}

/** Return the parsed score and reuse the checked player when the version changes. */
export function preferredScoreVersion(text: string, options: ScoreVersionOptions = {}): {
  text: string;
  doc?: ParsedSidwave;
  compiled?: CompileResult;
} {
  const header = /^sidwave:[ \t]*(["']?)1\.7\1(?=[ \t]*(?:#|\r?$))/m;
  const candidate = text.replace(header, (_header, quote: string) => `sidwave: ${quote}${SIDWAVE_LATEST_VERSION}${quote}`);
  if (candidate === text) return { text };
  let before: ParsedSidwave | undefined;
  try {
    before = parseSidwave(text, options.readOptions);
    if (before.version !== SIDWAVE_VERSION) return { text, doc: before };
    const after = parseSidwave(candidate, options.readOptions);
    const compileOptions = options.loop === undefined ? {} : { loop: options.loop };
    const a = options.baseline ?? compileSidwaveToPrg(before, compileOptions);
    const b = compileSidwaveToPrg(after, compileOptions);
    if (equal(a.prg, b.prg) && equal(a.sampler?.bank.bytes, b.sampler?.bank.bytes)) return { text: candidate, doc: after, compiled: b };
    if (a.sampler || b.sampler || before.songs) return { text, doc: before };
    const left = traceDocument(before, { compiled: a });
    const right = traceDocument(after, { compiled: b });
    if (a.durationSeconds === b.durationSeconds && equal(left.initWrites, right.initWrites) &&
      equal(left.starts, right.starts) && equal(left.writes, right.writes)) return { text: candidate, doc: after, compiled: b };
  } catch {
    // A score that cannot be compiled in both versions cannot be checked here.
  }
  return before ? { text, doc: before } : { text };
}
