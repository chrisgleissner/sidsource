// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Turns a file into something a target can play: a SIDSource score is compiled, a PSID or RSID is played as it is, and any
// other input that `sidsource convert` reads is imported into a score first.

import { extname } from "node:path";
import { SidSourceOperationError, UsageError, withFile } from "../cliCore.js";
import type { SidClock, SidEmulation, SidEngine } from "../engine/types.js";
import { fmHint, parseSidFile } from "../sidFile.js";
import { parseSidSource, SidSourceValidationError, type ParsedSidSource } from "../sidsource.js";
import { compileSidSourceToPrg, compileSidSourceToSid, planSidSourceSidExport, type CompileResult } from "../sidSourceCompiler.js";
import type { SidSourceReadOptions } from "../sidSourcePcm.js";
import { selectScore, type ScoreSelection } from "./select.js";
import type { PlayTarget } from "./types.js";

export type PlaySource =
  /** `songChosen`: the importer already took the song asked for, so the score holds that song only. */
  | { kind: "score"; format: string; doc: ParsedSidSource; notes: string[]; songChosen?: boolean }
  | { kind: "sid"; format: "sid"; bytes: Uint8Array; notes: string[] };

export interface SourceOptions {
  name: string;
  /** Input format, as for `sidsource convert --from`; default: detected. */
  from?: string;
  /** Song of an imported file with several songs, 1-based. For scores and SID files it is chosen by buildPlayTune. */
  song?: number;
  readOptions?: SidSourceReadOptions;
  createEngine?: (emulation: SidEmulation) => SidEngine;
  signal?: AbortSignal;
  notice?: (message: string) => void;
}

const SCORE_EXTENSIONS = new Set([".yaml", ".yml", ".sidsource", ".sidwave"]);

const magic = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(0, 4));

/** Reads a score, a SID file or a convertible input. */
export async function readPlaySource(bytes: Uint8Array, options: SourceOptions): Promise<PlaySource> {
  const text = () => Buffer.from(bytes).toString("utf8");
  const parse = (yaml: string) => withFile(options.name, () => parseSidSource(yaml, options.readOptions ?? {}));
  const from = options.from?.toLowerCase();
  const isSid = magic(bytes) === "PSID" || magic(bytes) === "RSID";
  if (isSid && (from === undefined || from === "sid" || from === "psid" || from === "rsid")) {
    parseSidFile(bytes);
    return { kind: "sid", format: "sid", bytes, notes: [] };
  }
  if (from === undefined && SCORE_EXTENSIONS.has(extname(options.name).toLowerCase())) {
    return { kind: "score", format: "sidsource", doc: parse(text()), notes: [] };
  }
  // The importers are loaded only for inputs that need them.
  const { inputFormat } = await import("../interchange/convert.js");
  const { format } = inputFormat(bytes, { inputName: options.name, ...(from === undefined ? {} : { from }) });
  if (format.id === "sidsource") return { kind: "score", format: "sidsource", doc: parse(text()), notes: [] };
  if (format.id === "sid") {
    parseSidFile(bytes);
    return { kind: "sid", format: "sid", bytes, notes: [] };
  }
  if (!format.read) throw new SidSourceOperationError("input", `${options.name} is ${format.id}, which cannot be read; "sidsource formats" lists the formats that can be played`);
  const { song } = options;
  if (song !== undefined && song > 1 && !format.songs) throw new SidSourceOperationError("input", `--song ${song}: a ${format.name} file holds one song (1 is the first)`);
  const notes: string[] = [];
  const read = await format.read(bytes, {
    name: options.name, ...(song === undefined ? {} : { song }), notice: (message) => options.notice?.(message),
    ...(options.createEngine ? { createEngine: options.createEngine } : {}), ...(options.signal ? { signal: options.signal } : {}),
  });
  const lost = read.losses.reduce((sum, loss) => sum + (loss.severity === "info" ? 0 : 1), 0);
  if (lost) notes.push(`imported from ${format.id} with ${lost} kind${lost === 1 ? "" : "s"} of loss ("sidsource convert" lists them)`);
  else notes.push(`imported from ${format.id}`);
  return { kind: "score", format: format.id, doc: parse(read.yaml), notes, ...(song === undefined ? {} : { songChosen: true }) };
}

/** A compiled tune, ready for a target. */
export interface PlayTune {
  title: string;
  /** The PSID; absent when the score cannot be one (see sidUnavailable). */
  sid?: Uint8Array;
  /** Why there is no PSID. */
  sidUnavailable?: string;
  /** The PRG of a score; a SID file has none. */
  prg?: Uint8Array;
  /** A device must run the PRG, not play the SID file: the PRG switches the CPU to turbo speed. */
  needsPrg?: boolean;
  /** 1-based song of the SID file; absent for the song of the header. */
  song?: number;
  /** Length of one pass from the start of the compiled tune; unknown for a SID file. */
  seconds?: number;
  /** Seconds between the start of the compiled tune and --from-bar. */
  skipSeconds: number;
  startBar: number;
  loop: boolean;
  clock?: SidClock;
  sids: Array<{ address: number; model?: string }>;
  notes: string[];
  /** The result of the compiler, with its lint findings. */
  compiled?: CompileResult;
  /** The part of the score that was compiled, and the number of each of its bars in the whole score. */
  score?: { doc: ParsedSidSource; bars: number[] };
}

export interface TuneOptions extends ScoreSelection {
  loop?: boolean;
  target: PlayTarget;
  file?: string;
  /** Leave out digi samples, whose player has an interrupt of its own. */
  noSamples?: boolean;
}

/** The score without its digi voices and sample triggers. */
function withoutSamples(doc: ParsedSidSource): ParsedSidSource {
  const digi = new Set((doc.digiVoices ?? []).map((v) => v.id));
  return {
    ...doc, samples: undefined, digiVoices: [],
    timeline: doc.timeline.map((section) => ({ ...section, layers: Object.fromEntries(Object.entries(section.layers).filter(([key]) => !digi.has(key))) })),
  };
}

/** Compiles the selected part of a score, or checks the selection of a SID file. */
export function buildPlayTune(source: PlaySource, options: TuneOptions): PlayTune {
  if (source.kind === "sid") {
    const flag = options.solo?.length ? "--solo" : options.mute?.length ? "--mute" : options.fromBar !== undefined ? "--from-bar" : options.loopSection !== undefined ? "--loop-section" : undefined;
    if (flag) throw new UsageError(`${flag} needs a score; a SID file has no voices or bars to select (see "sidsource isolate" for single voices, or "sidsource reconstruct")`);
    const file = parseSidFile(source.bytes);
    if (options.song !== undefined && options.song > file.songs) throw new SidSourceOperationError("input", `--song ${options.song}: the file has ${file.songs} song${file.songs === 1 ? "" : "s"} (1 is the first)`);
    const notes = [...source.notes];
    if (file.magic === "RSID" && options.target === "local") notes.push("an RSID tune may need C64 ROMs, which the local engine does not have; if it stays silent, use --target vice");
    const fm = fmHint(file);
    if (fm) {
      const uses = `the tune ${fm === "flag" ? "uses" : "may use"} the FM chip of an SFX Sound Expander or FM-YAM at $DF00`;
      notes.push(options.target !== "local" ? `${uses}; without that hardware only the SID part sounds`
        : fm === "flag" ? `${uses}, which the local engine plays` : `${uses}; the local engine adds the chip when a run shows a write to it`);
    }
    return {
      title: file.name, sid: source.bytes, ...(options.song === undefined ? {} : { song: options.song }), skipSeconds: 0, startBar: 1, loop: true,
      ...(file.clock === "PAL" || file.clock === "NTSC" ? { clock: file.clock as SidClock } : {}),
      sids: [{ address: 0xd400 }], notes,
    };
  }
  const run = <T>(fn: () => T): T => (options.file === undefined ? fn() : withFile(options.file, fn));
  const selection: TuneOptions = source.songChosen ? { ...options, song: undefined } : options;
  let selected = selectScore(source.doc, selection, options.loop ?? false);
  const silenced = options.noSamples && selected.doc.samples !== undefined;
  if (silenced) selected = { ...selected, doc: withoutSamples(selected.doc) };
  const compile = (score: ParsedSidSource) => compileSidSourceToPrg(score, { loop: selected.loop });
  let compiled: CompileResult;
  try {
    compiled = run(() => compile(selected.doc));
  } catch (error) {
    // A section that ends on a very short note cannot be followed by its own first note; a bar of rest makes room.
    if (options.loopSection === undefined || !/hard restart calls after the preceding note/.test((error as Error).message)) throw error;
    selected = selectScore(source.doc, selection, options.loop ?? false, 1);
    if (silenced) selected = { ...selected, doc: withoutSamples(selected.doc) };
    compiled = run(() => compile(selected.doc));
  }
  const { doc, loop } = selected;
  const notes = [...source.notes, ...selected.notes];
  if (silenced) notes.push("digi samples are not heard here; the other voices are");
  const tune: PlayTune = {
    title: doc.song.title, prg: compiled.prg, seconds: compiled.durationSeconds, skipSeconds: selected.skipSeconds, startBar: selected.startBar,
    loop, clock: doc.song.mode, sids: doc.sids.map(({ address, model }) => ({ address, ...(model ? { model } : {}) })), notes, compiled,
    score: { doc, bars: selected.bars },
  };
  const toSid = (score: ParsedSidSource, prg: Uint8Array) => {
    const plan = planSidSourceSidExport(score);
    if (!plan.v5) return new Uint8Array(compileSidSourceToSid(score, prg, { plan }).sid);
    // VICE and the Ultimate play the PRG of such a score, which needs no support for version 5.
    if (options.target !== "local") throw new SidSourceValidationError("$.sids", "a score with more than three SIDs, or without a SID at $D400, plays as a PRG here");
    return new Uint8Array(compileSidSourceToSid(plan.doc, run(() => compileSidSourceToPrg(plan.doc, { loop: selected.loop })).prg, { plan }).sid);
  };
  try {
    tune.sid = toSid(doc, compiled.prg);
  } catch (error) {
    if (!(error instanceof Error && error.name === "SidSourceValidationError")) throw error;
    tune.sidUnavailable = error.message;
    // The local engine plays SID files only. Digi samples need a PRG, so the engine plays the score without them.
    if (options.target === "local" && doc.samples) {
      const silent = withoutSamples(doc);
      try {
        tune.sid = toSid(silent, run(() => compile(silent)).prg);
        notes.push("the local engine does not play digi samples; the other voices are played (use --target vice or u64 to hear the samples)");
      } catch (again) {
        if (!(again instanceof Error && again.name === "SidSourceValidationError")) throw again;
      }
    }
    // The Ultimate Audio sampler needs the PRG on a device; the local engine plays the SID-only program.
    if (options.target === "local" && doc.sampler && !doc.samples) {
      tune.sid = toSid({ ...doc, sampler: undefined }, run(() => compileSidSourceToPrg(doc, { loop: selected.loop, sampler: "off" })).prg);
      notes.push("the local engine does not play the Ultimate Audio sampler; the SID voices are played (\"sidsource render\" mixes the sampler in, and a C64 Ultimate or Ultimate 64 with the sampler enabled plays the PRG)");
    }
  }
  if (doc.sampler && options.target === "vice") notes.push("VICE has no Ultimate Audio sampler: the PRG finds no sampler and plays the SID voices only");
  if (doc.sampler && options.target === "u64") notes.push("the sampler voices need Ultimate Audio enabled with the sampler mapped at $DF20 and a REU of at least the bank's size; without them the PRG plays the SID voices only");
  if (selected.skipSeconds > 0 && options.target !== "local") {
    notes.push(`playback starts at bar ${selected.startBar}, the start of the section that contains bar ${options.fromBar}; only the local target starts inside a section`);
    tune.skipSeconds = 0;
  } else if (options.fromBar !== undefined) tune.startBar = options.fromBar;
  if (doc.cpu === "turbo") {
    tune.needsPrg = true;
    notes.push(options.target === "u64"
      ? "the score needs a turbo CPU: set Turbo Control of the device to its Turbo Registers mode; the PRG selects the speed"
      : "the score needs a turbo CPU; at 1 MHz it may not play at the right speed");
  }
  if (doc.sids.length > 4 && options.target === "vice") notes.push(`VICE plays at most 4 SIDs; the score has ${doc.sids.length}`);
  if (doc.sids.length > 1 && options.target === "u64") notes.push(`set the SID addresses of the device to ${doc.sids.map((s) => `$${s.address.toString(16).toUpperCase()}`).join(", ")} before playing`);
  return tune;
}
