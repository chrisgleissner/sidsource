// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// `sidsource live`: plays a score without a break and replaces the version that plays on every save, at the same bar and
// beat. This thread watches the files, renders and feeds the output; worker.ts compiles.

import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { type ErrorCategory } from "../../cliCore.js";
import type { SidEmulation } from "../../engine/types.js";
import type { ImportRecord } from "../../interchange/scoreInput.js";
import { watchFiles } from "../files.js";
import type { ScoreSelection } from "../select.js";
import type { WatchFinding } from "../watch.js";
import type { LiveOutput } from "./output.js";
import { SidPump, chipKey, loadEngine, registerChanges } from "./pump.js";
import { VersionLog, callAt, positionAt, rankOf, type MusicalPosition } from "./version.js";
import type { FromWorker, ToWorker, VersionMessage, WorkerSetup } from "./worker.js";

export type LiveEvent =
  /** A version plays. `latencyMs` runs from the moment the save was seen until its first sound leaves the output. */
  | { type: "playing"; title: string; voices: number; sids: number; seconds: number; bar: number; beat: number; latencyMs?: number; buildMs: number; notes: string[] }
  /** The whole score was compiled, after `playing`. */
  | { type: "checked"; findings: WatchFinding[]; buildMs: number }
  | { type: "error"; file: string; message: string; category: ErrorCategory; path?: string; line?: number; column?: number; keptPlaying: boolean }
  | { type: "missing"; file: string }
  /** The file is of another format and was imported into SIDSource text. */
  | { type: "imported"; record: ImportRecord }
  /** A score with an end was played to its end. */
  | { type: "finished" };

export interface LiveOptions extends ScoreSelection {
  file: string;
  /** Registry id of the format of a file that is not a score: it is imported at every save. */
  from?: string;
  cwd?: string;
  allowDirs?: readonly string[];
  output: LiveOutput;
  emulation?: SidEmulation;
  model?: "6581" | "8580";
  /** Default true. A score with `end` plays once. */
  loop?: boolean;
  signal: AbortSignal;
  onEvent(event: LiveEvent): void;
}

/** Sound that is rendered ahead of what is heard. It grows when the sound runs out. */
const LEAD_SECONDS = 0.05, LEAD_MAX = 0.3, LEAD_STEP = 0.02;
const SLICE_SECONDS = 0.01;
const TICK_MS = 4;
/** An invalid text is reported when no other save followed for this long: an editor may write a file in parts. */
const SETTLE_MS = 80;
/** More calls are asked for when fewer than this are left. */
const AHEAD_SECONDS = 4;

interface Version { message: VersionMessage; log: VersionLog; callsPerSecond: number; asked: boolean }

export interface LiveSummary { versions: number; errors: number; underruns: number }

/** Runs until `signal` aborts. The caller closes the output. */
export async function playLive(options: LiveOptions): Promise<LiveSummary> {
  const cwd = options.cwd ?? process.cwd();
  const path = resolve(cwd, options.file);
  const { output } = options;
  const engine = await loadEngine(options.emulation ?? "residfp");
  const summary: LiveSummary = { versions: 0, errors: 0, underruns: 0 };
  const { song, solo, mute, fromBar, loopSection } = options;
  const setup: WorkerSetup = { path, name: options.file, ...(options.from === undefined ? {} : { from: options.from }), cwd, allowDirs: [...options.allowDirs ?? []], loop: options.loop ?? true,
    selection: { ...(song === undefined ? {} : { song }), ...(solo ? { solo } : {}), ...(mute ? { mute } : {}), ...(fromBar === undefined ? {} : { fromBar }), ...(loopSection === undefined ? {} : { loopSection }) } };
  const worker = new Worker(new URL(import.meta.url.endsWith(".ts") ? "./worker.ts" : "./worker.js", import.meta.url), { workerData: setup });
  const post = (message: ToWorker) => worker.postMessage(message);

  let fail!: (error: unknown) => void;
  const failed = new Promise<never>((_, reject) => { fail = reject; });
  let pump: SidPump | undefined;
  let chips = "";
  let current: Version | undefined;
  /** The last version that was compiled whole; it returns when a later one fails after its first part has started. */
  let valid: Version | undefined;
  /** The writes that make the registers those of a version that takes over. */
  let turn: number[] | undefined;
  /** The last request, the last one with an answer, and the last one that was a change. */
  let build = 0, answered = 0, latest = 0;
  let seen: number | undefined;
  let finished = false;
  let failure: NodeJS.Timeout | undefined;
  let lead = LEAD_SECONDS;
  let underruns = output.underruns;
  let shown = "";
  let status: Record<string, unknown> = { rate: output.sampleRate };

  const position = (): MusicalPosition | undefined => current && positionAt(current.message.map, current.log.call);
  const show = (more: Record<string, unknown>) => {
    status = { ...status, ...more };
    output.show?.(status);
  };

  const next = (): ArrayLike<number> | undefined => {
    if (!current) return undefined;
    const { log, message, callsPerSecond } = current;
    if (!current.asked && log.ahead < AHEAD_SECONDS * callsPerSecond) {
      current.asked = true;
      post({ type: "more", key: message.key });
    }
    if (message.map.loopCall === undefined && log.call >= message.map.calls + callsPerSecond) {
      if (!finished && message.stage === "whole") {
        finished = true;
        options.onEvent({ type: "finished" });
      }
      return undefined;
    }
    const events = log.next();
    if (!events || !turn) return events;
    const all = [...turn, ...events];
    turn = undefined;
    return all;
  };

  /** Lets `version` play on from `at`. False when it does not reach that position. */
  const take = (version: Version, at: MusicalPosition | undefined): boolean => {
    const { map, sid, clock } = version.message;
    let call = at && callAt(map, at);
    if (call === undefined) {
      call = Math.max(version.log.call, version.message.start);
      if (!version.log.skipTo(call)) return false;
    } else {
      // A version that has played before may be in a later pass.
      if (map.loopCall !== undefined && call < version.log.call - 2) call += Math.ceil((version.log.call - 2 - call) / (map.calls - map.loopCall)) * (map.calls - map.loopCall);
      call = Math.max(call, version.log.call);
      if (!version.log.skipTo(call)) return false;
    }
    const key = `${clock} ${chipKey(sid)}`;
    if (!pump || key !== chips) {
      const old = pump;
      pump = new SidPump(engine, { sid, clock, sampleRate: output.sampleRate, ...(options.model ? { model: options.model } : {}) });
      old?.dispose();
      chips = key;
    }
    turn = registerChanges(pump.registers, version.log.registers);
    current = version;
    return true;
  };

  const keep = (newest: number) => post({ type: "keep", keys: [...new Set([current, valid].flatMap((v) => (v ? [v.message.key] : [])))], newest });

  const start = (message: VersionMessage) => {
    const log = new VersionLog(message.log.first, message.state);
    log.add(message.log);
    const version: Version = { message, log, callsPerSecond: message.map.calls / message.seconds, asked: false };
    const again = finished;
    finished = false;
    const first = message.id !== current?.message.id;
    if (!take(version, again ? undefined : position())) {
      // The tune has moved on past what this compile covers: compile again for where it is now.
      if (message.stage === "whole") request();
      return;
    }
    if (message.stage === "whole") valid = version;
    keep(rankOf(message));
    if (first) {
      summary.versions++;
      const at = position() ?? { bar: 1, beat: 0 };
      const held = output.pending();
      const latency = seen === undefined || held === undefined ? undefined : Math.round(performance.now() - seen + (held / output.sampleRate + output.deviceDelay) * 1000);
      seen = undefined;
      const { title, voices, sids, seconds, buildMs, notes } = message;
      show({ title, error: undefined });
      options.onEvent({ type: "playing", title, voices, sids, seconds, bar: at.bar, beat: at.beat, ...(latency === undefined ? {} : { latencyMs: latency }), buildMs, notes });
    }
    if (message.stage === "whole") options.onEvent({ type: "checked", findings: message.findings, buildMs: message.buildMs });
  };

  const request = () => {
    const at = position();
    post({ type: "build", id: ++build, ...(at ? { at } : {}) });
  };

  const files = watchFiles(path, () => {
    seen ??= performance.now();
    request();
  }, fail);

  worker.on("error", fail);
  worker.on("message", (message: FromWorker) => {
    try {
      if (message.type === "imported") {
        options.onEvent(message);
        return;
      }
      if (message.type === "files") files.follow(message.files);
      else if (message.type === "gone") {
        if (message.key === current?.message.key) throw new Error(`live lost the calls of version ${message.key}`);
        return;
      } else if (message.type === "log") {
        const version = [current, valid].find((v) => v?.message.key === message.key);
        if (version) {
          version.log.add(message.log);
          version.asked = false;
        }
        return;
      }
      if (message.type === "files" || message.id < latest) return;
      answered = Math.max(answered, message.id);
      if (message.type === "same") {
        if (answered === build) seen = undefined;
        return;
      }
      latest = message.id;
      clearTimeout(failure);
      if (message.type === "version") start(message);
      else {
        const report = () => {
          // Another save is being read; its answer replaces this one unless the text is the same.
          if (answered < build) {
            failure = setTimeout(report, SETTLE_MS);
            return;
          }
          seen = undefined;
          // Only the first part of a version may play, of this one or of one before it, and it does not repeat. The
          // last version that was compiled whole returns; without one there is nothing to go on with.
          if (current?.message.stage === "part") {
            if (!valid) {
              current = undefined;
              pump?.dispose();
              pump = undefined;
              chips = "";
            } else if (!take(valid, position())) take(valid, undefined);
          }
          if (message.type === "missing") return options.onEvent({ type: "missing", file: options.file });
          const { id: _id, type: _type, ...rest } = message;
          summary.errors++;
          const place = message.line === undefined ? options.file : `${options.file}:${message.line}:${message.column}`;
          show({ error: `${place}: ${message.message}`, keptPlaying: current !== undefined });
          options.onEvent({ type: "error", file: options.file, ...rest, keptPlaying: current !== undefined });
        };
        failure = setTimeout(report, SETTLE_MS);
      }
    } catch (error) {
      fail(error);
    }
  });

  const tick = () => {
    try {
      if (output.underruns !== underruns) {
        underruns = output.underruns;
        summary.underruns++;
        lead = Math.min(LEAD_MAX, lead + LEAD_STEP);
      }
      if (!pump) return;
      for (let slices = 0; slices < 8; slices++) {
        const held = output.pending();
        if (held === undefined || held >= lead * output.sampleRate) break;
        output.write(pump.render(SLICE_SECONDS, next));
      }
      const at = position();
      const text = at && !finished ? `${at.bar}.${Math.floor(at.beat) + 1}` : "";
      if (at && text !== shown) {
        shown = text;
        show({ bar: at.bar, beat: Math.floor(at.beat) + 1 });
      }
    } catch (error) {
      fail(error);
    }
  };
  const timer = setInterval(tick, TICK_MS);
  const aborted = new Promise<void>((done) => {
    if (options.signal.aborted) done();
    else options.signal.addEventListener("abort", () => done(), { once: true });
  });
  try {
    files.follow([path]);
    request();
    await Promise.race([aborted, failed, output.failed]);
  } finally {
    clearInterval(timer);
    clearTimeout(failure);
    files.close();
    await worker.terminate();
    pump?.dispose();
  }
  return summary;
}
