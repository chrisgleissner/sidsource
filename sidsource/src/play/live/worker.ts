// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The thread of `sidsource live` that compiles, so that the sound goes on meanwhile. A changed score is compiled twice:
// first the sections around the position, which is quick, then the whole score, which also checks the rest of it.

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { classifyError, type ErrorCategory } from "../../cliCore.js";
import { chain, loadScore } from "../../interchange/lazyScore.js";
import type { ImportRecord, LoadedScore } from "../../interchange/scoreInput.js";
import { isInfoCode } from "../../sidSourceLint.js";
import { confinedReadOptions } from "../../sidSourceOps.js";
import { parseSidSource, type ParsedSidSource } from "../../sidsource.js";
import type { SidClock } from "../../engine/types.js";
import { libraryFiles } from "../files.js";
import { scoreLocator } from "../positions.js";
import { buildPlayTune } from "../source.js";
import type { ScoreSelection } from "../select.js";
import type { WatchFinding } from "../watch.js";
import { PlayerTrace, type CallLog } from "./trace.js";
import { barMap, callAt, rankOf, type BarMap, type MusicalPosition } from "./version.js";

export interface WorkerSetup { path: string; name: string; from?: string; cwd: string; allowDirs: string[]; selection: ScoreSelection; loop: boolean }

export type ToWorker =
  | { type: "build"; id: number; at?: MusicalPosition }
  /** More calls of a version. */
  | { type: "more"; key: string }
  /**
   * The versions that are still needed, among those up to `newest`, the rank of the last one that arrived. A version
   * with a higher rank was posted while this message was on its way, and is kept.
   */
  | { type: "keep"; keys: string[]; newest: number };

export interface VersionMessage {
  type: "version"; id: number; key: string; stage: "part" | "whole";
  title: string; voices: number; sids: number; seconds: number; notes: string[]; findings: WatchFinding[];
  /** The call at the position asked for. */
  start: number;
  map: BarMap; sid: Uint8Array; clock: SidClock; state: Uint32Array; log: CallLog; buildMs: number;
}

export type FromWorker =
  | VersionMessage
  | { type: "files"; files: string[] }
  | { type: "imported"; record: ImportRecord }
  | { type: "log"; key: string; log: CallLog }
  /** More calls were asked for of a version that is not there, which is a defect. */
  | { type: "gone"; key: string }
  | { type: "same"; id: number }
  | { type: "missing"; id: number }
  | { type: "error"; id: number; message: string; category: ErrorCategory; path?: string; line?: number; column?: number };

/** Sections of the quick compile: the one that plays and the next. */
const PART_SECTIONS = 2;
/** Pause before the whole score is compiled, in which another save is taken first. */
const WHOLE_DELAY_MS = 120;
/** Seconds of calls that are sent at a time. */
const LOG_SECONDS = 6;
/** The same for the first message about a part, which the sound waits for. */
const FIRST_LOG_SECONDS = 1.5;
/** Compiles after the start that nobody hears: the first ones of a process are several times slower. */
const WARM_ROUNDS = 20;

const setup = workerData as WorkerSetup;
/** The selection of the score: an imported score holds the chosen song only. */
const selected: ScoreSelection = setup.from === undefined ? setup.selection : { ...setup.selection, song: undefined };
const port = parentPort!;
const send = (message: FromWorker) => port.postMessage(message);
const traces = new Map<string, { trace: PlayerTrace; calls: number; rank: number }>();
let read = new Map<string, string>();
/** The compile of the whole score that is still to come, and the timer for it or for a round of warming up. */
let unfinished: (() => void) | undefined;
let pending: NodeJS.Timeout | undefined;
let warmed = 0;

/**
 * Compiles the whole of a version whose part was posted, if that is still to come. A request that cannot be played calls
 * this before it answers, so that the last valid version is there as a whole and not only as the part.
 */
function finish(): void {
  const whole = unfinished;
  unfinished = undefined;
  if (whole) {
    clearTimeout(pending);
    whole();
  }
}

const hash = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const contentOf = (path: string): string => {
  try { return statSync(path).isFile() ? hash(readFileSync(path)) : "not a file"; } catch { return "missing"; }
};

function parse(text: string, files: Map<string, string>): ParsedSidSource {
  const options = confinedReadOptions(setup.cwd, setup.allowDirs, setup.path);
  const readFile = options.readFile!;
  return parseSidSource(text, { ...options, readFile: (name) => {
    const path = resolve(setup.cwd, name);
    files.set(path, contentOf(path));
    return readFile(name);
  } });
}

function compile(doc: ParsedSidSource, text: string, stage: "part" | "whole", at: MusicalPosition): Omit<VersionMessage, "id" | "buildMs"> & { trace: PlayerTrace; calls: number } {
  const { fromBar: _start, ...selection } = selected;
  const part = stage === "part" ? { fromBar: at.bar, sections: PART_SECTIONS } : {};
  const tune = buildPlayTune({ kind: "score", format: "sidsource", doc, notes: [] }, { ...selection, ...part, target: "local", loop: setup.loop, noSamples: true });
  if (!tune.sid) throw new Error(tune.sidUnavailable ?? "the score cannot be a SID file");
  const { doc: played, bars } = tune.score!;
  const map = barMap(played, bars, tune.loop);
  const clock = played.song.mode as SidClock;
  const trace = new PlayerTrace(tune.sid, clock);
  const callsPerSecond = map.calls / tune.seconds!;
  // Two calls early: a time that is rounded differently in the two compiles is then still there.
  const start = callAt(map, at) ?? 0;
  trace.skipTo(Math.max(0, start - 2));
  const state = trace.state();
  const calls = Math.ceil(LOG_SECONDS * callsPerSecond);
  const lint = stage === "whole" ? tune.compiled!.lint ?? [] : [];
  const locator = lint.length && setup.from === undefined ? scoreLocator(text) : undefined;
  return {
    type: "version", key: "", stage, title: doc.song.title, voices: doc.voices.length, sids: doc.sids.length, seconds: tune.seconds!, notes: tune.notes,
    findings: lint.map((f) => ({ ...f, info: isInfoCode(f.code), ...(locator?.finding(f.first, doc) ?? {}) })),
    start, map, sid: tune.sid, clock, state, trace,
    log: trace.log(stage === "part" ? Math.ceil(FIRST_LOG_SECONDS * callsPerSecond) : calls), calls,
  };
}

function build(id: number, wanted: MusicalPosition | undefined): void {
  const begun = performance.now();
  let bytes: Buffer;
  try {
    bytes = readFileSync(setup.path);
  } catch (error) {
    finish();
    if ((error as NodeJS.ErrnoException).code === "ENOENT") send({ type: "missing", id });
    else send({ type: "error", id, message: `cannot read the score: ${(error as Error).message}`, category: "input" });
    return;
  }
  if (read.get(setup.path) === hash(bytes) && [...read].every(([path, content]) => path === setup.path || contentOf(path) === content)) {
    send({ type: "same", id });
    return;
  }
  const files = new Map([[setup.path, hash(bytes)]]);
  let text = "";
  const failed = (error: unknown) => {
    finish();
    const report = classifyError(error);
    const path = typeof report.details.path === "string" ? report.details.path : undefined;
    const place = report.category === "validation" && setup.from === undefined ? scoreLocator(text).path(path ?? "$") : undefined;
    // The mistake may be in a file that only the last valid version reached.
    for (const known of read.keys()) if (!files.has(known)) files.set(known, contentOf(known));
    read = files;
    send({ type: "files", files: [...files.keys()] });
    send({ type: "error", id, message: report.message, category: report.category, ...(path === undefined ? {} : { path }), ...(place ?? {}) });
  };
  const post = (stage: "part" | "whole", doc: ParsedSidSource, at: MusicalPosition, since: number) => {
    const { trace, calls, ...message } = compile(doc, text, stage, at);
    const key = `${id}${stage}`;
    traces.set(key, { trace, calls, rank: rankOf({ id, stage }) });
    // Only now does this version replace what was still to be done for an earlier one.
    clearTimeout(pending);
    unfinished = undefined;
    send({ ...message, key, id, buildMs: Math.round(performance.now() - since) });
  };
  const compileText = () => {
    for (const library of libraryFiles(text, setup.path, setup.allowDirs)) files.set(library, contentOf(library));
    const doc = parse(text, files);
    const chosen = doc.songs?.[(selected.song ?? 1) - 1];
    const bars = chosen?.length_bars ?? doc.song.length_bars;
const { timeline, loopTo } = chosen ?? doc;
    // A score that became shorter than the position goes on where it would repeat.
    const repeat = timeline.slice(0, loopTo ?? 0).reduce((sum, section) => sum + section.bars, 1);
    const at = !wanted ? { bar: Math.min(setup.selection.fromBar ?? 1, bars), beat: 0 } : wanted.bar <= bars ? wanted : { bar: repeat, beat: 0 };
    const whole = (since: number) => {
      post("whole", doc, at, since);
      warm(doc, text, at);
    };
    read = files;
    send({ type: "files", files: [...files.keys()] });
    if (setup.selection.loopSection !== undefined || timeline.length <= PART_SECTIONS) return whole(begun);
    post("part", doc, at, begun);
    unfinished = () => {
      try { whole(performance.now()); } catch (error) { failed(error); }
    };
    pending = setTimeout(finish, WHOLE_DELAY_MS);
  };
  const loaded = ({ text: score, record }: LoadedScore) => {
    text = score;
    if (record) send({ type: "imported", record });
    compileText();
  };
  try {
    if (setup.from === undefined) loaded({ text: bytes.toString("utf8") });
    else void Promise.resolve(chain(loadScore(bytes, setup.name, { from: setup.from, ...(setup.selection.song === undefined ? {} : { song: setup.selection.song }) }), loaded)).catch(failed);
  } catch (error) {
    failed(error);
  }
}

/** Repeats the work of a save until the JavaScript engine has optimised it. */
function warm(doc: ParsedSidSource, text: string, at: MusicalPosition): void {
  if (warmed >= WARM_ROUNDS) return;
  pending = setTimeout(() => {
    warmed++;
    try { compile(parse(text, new Map()), text, setup.selection.loopSection === undefined ? "part" : "whole", at); } catch { return; }
    warm(doc, text, at);
  }, 30);
}

port.on("message", (message: ToWorker) => {
  if (message.type === "build") {
    build(message.id, message.at);
  } else if (message.type === "more") {
    const found = traces.get(message.key);
    send(found ? { type: "log", key: message.key, log: found.trace.log(found.calls) } : { type: "gone", key: message.key });
  } else for (const [key, { rank }] of traces) if (rank <= message.newest && !message.keys.includes(key)) traces.delete(key);
});
