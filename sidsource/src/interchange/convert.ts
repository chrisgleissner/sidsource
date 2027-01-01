// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The convert hub: detect, read, normalise, reduce (ScorePlan), write, and optionally verify by re-importing.

import { TARGET_CAPABILITIES } from "./project/capabilities.js";
import { translateProject } from "./project/translate/index.js";
import { performance } from "node:perf_hooks";
import type { SidEmulation, SidEngine } from "../engine/types.js";
import { parseSidSource, SidSourceValidationError, type ParsedSidSource } from "../sidsource.js";
import { preferredScoreVersion } from "../scoreVersion.js";
import type { SidSourceReadOptions } from "../sidSourcePcm.js";
import { SidSourceOperationError, UsageError } from "../cliCore.js";
import { parseSidFile } from "../sidFile.js";
import { InterchangeLimitError, InterchangeUsageError } from "./errors.js";
import { exportEvents, type ExportedScore } from "./events.js";
import { detectFormat, formatDefinitions, getFormat, resolveTarget, type Detection, type FormatDefinition } from "./registry.js";
import { groupLosses, LossCode, maxSeverity, type Loss, type LossSeverity } from "./loss.js";
import { planScore, type ScorePlanResult } from "./scorePlan.js";
import { verifyOutput, type ConvertMetrics } from "./convertMetrics.js";
import { classificationLosses } from "./project/classification.js";
import { selectSubtune, type TrackerProject } from "./project/model.js";
import { decodePacked, packedImage, recognisePacked, type PackedNote, type PackedSettings, type PackedSong } from "./packed/index.js";
import { moduleSettingNotes, scoreSpeed, settingNotes, speedNote, tunedScore } from "./packed/settings.js";
export type { ConvertMetrics } from "./convertMetrics.js";

export interface ConvertOptions {
  /** Format id or alias of the input; default: detected. */
  from?: string;
  /** Format id or alias of the output, else taken from `outputName`. */
  to?: string;
  /** File names, used for extension hints and messages only. */
  inputName?: string;
  outputName?: string;
  /** Song, 1-based; default: the first song (a PSID: its start song). */
  song?: number;
  /** Voice limit; the smaller of it and the target's own limit applies. */
  voices?: number;
  grid?: number;
  sids?: number;
  mode?: "PAL" | "NTSC";
  title?: string;
  /** Seconds: the horizon of a reconstruct and the length of a WAV render. */
  seconds?: number;
  model?: "6581" | "8580";
  /** Driver file for a target that embeds one (CheeseCutter, SID Factory II): an existing song of that format or a driver binary. */
  driver?: Uint8Array;
  /** The caller needs `ConvertResult.score`. A conversion through the tracker project works without one. */
  keepScore?: boolean;
  /** Re-import the output and compare it with the input score. */
  verify?: boolean;
  /**
   * With `verify`: also measure the agreement of waveform, pulse width and cutoff (`metrics.timbre`). The measurement compiles
   * and runs both scores on the player, which costs about as much as the rest of a verified conversion, so it is off by
   * default. `sidsource convert --verify` turns it on.
   */
  timbre?: boolean;
  /** Onset tolerance of the verification, in seconds. Default 0.075. */
  onsetToleranceSeconds?: number;
  /** Options for reading a SIDSource score (sample files, imports). */
  readOptions?: SidSourceReadOptions;
  createEngine?: (emulation: SidEmulation) => SidEngine;
  signal?: AbortSignal;
  notice?: (message: string) => void;
  /**
   * How a .sid or .prg input is read. `decode` reads the song data of a packed tune, or fails; `auto` (the default) and
   * `trace` recover a .sid by tracing it.
   */
  method?: InputMethod;
}

export type InputMethod = "auto" | "decode" | "trace";

/** `eventsMs` is the event export that every exporter needs; the hub computes it once and hands it to the plan and the exporter, so it counts as a stage. */
export interface ConvertTimings { detectMs: number; readMs: number; parseMs: number; eventsMs: number; planMs: number; writeMs: number; verifyMs: number; totalMs: number; overheadMs: number }

export interface ConvertResult {
  from: string;
  to: string;
  detected: { format: string; confidence: number; by: string; candidates: Detection["candidates"]; warnings: string[]; viaFrom: boolean };
  chain: string[];
  /** The output file content. */
  output: Uint8Array;
  /**
   * The intermediate score as SIDSource text. A conversion through the tracker project does not write its output from it, and
   * leaves it empty when the input cannot be expressed as a score and neither `keepScore` nor `verify` asks for one.
   */
  score: string;
  /** Losses grouped by stage and code. */
  losses: Loss[];
  severity: LossSeverity;
  metrics?: ConvertMetrics;
  notices: string[];
  plan: Pick<ScorePlanResult, "voices" | "dropped" | "summary">;
  reports: { read?: unknown; write?: unknown };
  timings: ConvertTimings;
  /** Values the caller did not choose and the hub filled in. */
  defaults: Record<string, string | number>;
  /** For a .sid or .prg input: whether the song was decoded from the packed data or recovered by tracing. */
  method?: "decode" | "trace";
}

/** Targets that reproduce the sound of a tune; `auto` keeps tracing for them. */
const PLAYBACK_TARGETS = new Set(["prg", "wav"]);

const now = (): number => performance.now();
const round = (n: number, digits = 3): number => Math.round(n * 10 ** digits) / 10 ** digits;

/** The message of an input that cannot be classified, with the exact fix. */
export function ambiguityMessage(name: string, detection: Detection, size?: number): string {
  const [first] = detection.candidates;
  if (!first) return `cannot tell the format of ${name}: no known format matches its content or extension. Pass --from <format>; run "sidsource formats" for the list.`;
  if (size !== undefined && size < 4) {
    return `${name} is ${size === 0 ? "empty" : `too short (${size} bytes)`} for ${first.id}; a ${first.id} file has a header of at least 4 bytes. Check the file, or pass --from ${first.id} to see the importer's message.`;
  }
  if (detection.candidates.length === 1) {
    return `${name} has the extension of ${first.id}, but its content does not look like ${first.id}. Pass --from ${first.id} to read it as ${first.id} anyway.`;
  }
  const list = detection.candidates.map((c) => `${c.id} (${c.confidence})`).join(", ");
  const fixes = detection.candidates.slice(0, 3).map((c) => `--from ${c.id}`).join(" or ");
  return `cannot tell the format of ${name} with confidence: candidates ${list}. Pass ${fixes}.`;
}

/** Pairs of different formats that convert through the translated tracker project. */
const TRANSLATED_PAIRS = new Set(["goattracker>sidwizard", "sidwizard>goattracker"]);

/** Importers that spread their voices over several SIDs. */
const SIDS_FORMATS = ["mod", "midi", "musicxml"];
const SIDS_FORMATS_TEXT = "MOD, MIDI and MusicXML";

function checkSids(sids: number | undefined, source: FormatDefinition): void {
  if (sids === undefined) return;
  if (!SIDS_FORMATS.includes(source.id)) throw new UsageError(`--sids is supported only for ${SIDS_FORMATS_TEXT} input; the input is ${source.id}`);
  if (!Number.isInteger(sids) || sids < 1 || sids > 10) throw new UsageError(`--sids must be from 1 to 10; it is ${sids}`);
}

export function inputFormat(bytes: Uint8Array, options: ConvertOptions): { format: FormatDefinition; detection: Detection; viaFrom: boolean } {
  const name = options.inputName ?? "the input";
  const detection = detectFormat(bytes, options.inputName);
  if (options.from !== undefined) {
    const format = getFormat(options.from);
    checkSids(options.sids, format);
    return { format, detection: { ...detection, warnings: [] }, viaFrom: true };
  }
  if (detection.ambiguous || !detection.best) throw new InterchangeUsageError(ambiguityMessage(name, detection, bytes.length));
  const format = getFormat(detection.best.id);
  checkSids(options.sids, format);
  return { format, detection, viaFrom: false };
}

function parseScore(yaml: string, options: ConvertOptions): ParsedSidSource {
  return parseSidSource(yaml, options.readOptions ?? {});
}

/** Detects, reads, plans and writes in memory. Does not touch the file system. */
export async function convert(bytes: Uint8Array, options: ConvertOptions = {}): Promise<ConvertResult> {
  const t0 = now();
  const notices: string[] = [];
  const notice = (message: string): void => { notices.push(message); options.notice?.(message); };
  const target = resolveTarget(options.to, options.outputName);
  if (!target.write) throw new UsageError(`${target.id} cannot be written; the target formats are ${writable()}`);
  const detectStart = now();
  const { format: source, detection, viaFrom } = inputFormat(bytes, options);
  const detectMs = now() - detectStart;
  const packed = unpack(bytes, options, source, target);
  if (packed) return decodedResult(packed, { bytes, options, source, target, songNumber: options.song, notice }, { detection, viaFrom, detectMs, t0, notices });
  const prgPacker = source.id === "prg" && !source.read ? packedBy(bytes, "prg") : undefined;
  if (prgPacker) throw new InterchangeUsageError(`${options.inputName ?? "the input"} is a tune packed by ${PACKERS[prgPacker]}, which cannot be traced; --method decode reads its song data`);
  const sidPacker = source.id === "sid" && (options.method ?? "auto") === "auto" && !PLAYBACK_TARGETS.has(target.id) && target.id !== "sid" ? packedBy(bytes, "sid") : undefined;
  if (sidPacker) {
    notice(`${options.inputName ?? "the input"} was packed by ${PACKERS[sidPacker]}; it is traced. --method decode reads its song data instead: a shorter score with the song's patterns and instruments, ${sidPacker === "goattracker" ? "usually a weaker sound match" : "whose sound match has not been measured"}`);
  }
  if (!source.read) {
    throw new InterchangeUsageError(`${source.id} cannot be read: ${source.lossSummary}. The readable formats are ${readable()}`);
  }
  if (source.id === target.id && (source.readIsApproximate || source.id === "sid")) {
    throw new InterchangeUsageError(`the input and the output are both ${source.id}; nothing to convert`);
  }
  const songNumber = options.song;
  if (songNumber !== undefined && (!Number.isInteger(songNumber) || songNumber < 1)) throw new UsageError(`--song is 1-based; ${songNumber} is not a song number`);
  if (songNumber !== undefined && songNumber > 1 && !source.songs) throw new UsageError(`--song ${songNumber}: ${source.name} holds one song; --song is 1-based`);

  const result = await convertSource({ bytes, options, source, target, songNumber, notice }, { detection, viaFrom, detectMs, t0, notices });
  return source.id === "sid" ? { ...result, method: "trace" } : result;
}

/** The packers of the formats that can be decoded, by the format of the decoded song. */
const PACKERS: Record<string, string> = { goattracker: "GoatTracker 2", sidwizard: "SID-Wizard" };

interface Unpacked { song: PackedSong; format: string }

/** The editor that packed the input, when its player is recognised. */
const packedBy = (bytes: Uint8Array, kind: "sid" | "prg"): string | undefined => {
  const attempt = decodePacked(bytes, kind);
  if (attempt.ok) return attempt.format.target;
  return attempt.recognised ? recognisePacked(packedImage(bytes, kind)!)?.format.target : undefined;
};

/** The decoded song of a .sid or .prg input, on request: `auto` reads the input in the usual way. */
function unpack(bytes: Uint8Array, options: ConvertOptions, source: FormatDefinition, target: FormatDefinition): Unpacked | undefined {
  if (source.id !== "sid" && source.id !== "prg") {
    if (options.method !== undefined) throw new UsageError(`--method applies to a .sid or .prg input; the input is ${source.id}`);
    return undefined;
  }
  if (options.method !== "decode" || source.id === target.id) return undefined;
  const attempt = decodePacked(bytes, source.id, { unverifiedEntry: true });
  if (attempt.ok) return { song: attempt.song, format: attempt.format.target };
  throw new InterchangeUsageError(`cannot decode ${options.inputName ?? "the input"}: ${attempt.reason}`);
}

/** Converts a decoded song as the editor's format, and reports it as the input it came from. */
async function decodedResult({ song, format: decodedFormat }: Unpacked, request: Request, done: Done): Promise<ConvertResult> {
  const { options, source, target, notice } = request;
  const format = getFormat(decodedFormat);
  const { settings } = song;
  // A SID-Wizard module holds its speed and its instruments' hard restart; only the pitches and the clock are settings.
  const gt = decodedFormat === "goattracker";
  const clamped = gt ? speedNote(settings) : undefined;
  const toLoss = (stage: "read") => ({ severity, code, message }: PackedNote): Loss => ({ stage, code, severity, count: 1, message });
  // "read": what the file holds; the settings that the output cannot store are the same stage, so the text output shows them.
  const notes: Loss[] = [...song.notes, ...(clamped ? [clamped] : []), ...(gt ? settingNotes(settings, { id: target.id, kind: target.caps.kind }) : moduleSettingNotes(settings, target.caps.kind))].map(toLoss("read"));
  const mode = options.mode ?? (settings.clock === "NTSC" ? "NTSC" : "PAL");
  if (options.seconds !== undefined && !["audio", "trace"].includes(target.caps.kind) && target.id !== "basic") notice("--seconds has no effect on a decoded tune: the whole song is converted");
  // The decoded .sng is only read: every output, another .sng included, is written from the score it imports as.
  const inner: Request = {
    ...request, bytes: song.bytes, source: format, options: { ...options, mode }, textOnly: true,
    // A score holds one song: the start song of the file.
    songNumber: request.songNumber,
    readSettings: { speed: scoreSpeed(settings), hardRestartAdsr: settings.hardRestartAdsr, pulseOptimization: settings.pulseOptimization, realtimeOptimization: settings.realtimeOptimization, packed: settings },
  };
  if (inner.songNumber === undefined) {
    const start = packedStartSong(request.bytes, source);
    if (start > 1) inner.songNumber = start;
  }
  const result = await convertSource(inner, done);
  notice(`decoded the ${song.player} song data: patterns and instruments as written, ${gt ? "but the score usually sounds less like the tune than a traced one" : "the sound match of the score has not been measured"}`);
  const losses = groupLosses([...notes, ...result.losses]);
  const chain = [`read:${source.id}`, `unpack:${decodedFormat}`, ...result.chain.filter((step) => !step.startsWith("read:"))];
  return {
    ...result, from: source.id, losses, severity: maxSeverity(losses), chain, method: "decode",
    detected: { ...result.detected, format: source.id }, reports: { ...result.reports, read: { ...song.facts, decoded: true } },
  };
}

const packedStartSong = (bytes: Uint8Array, source: FormatDefinition): number => (source.id === "sid" ? parseSidFile(bytes).startSong : 1);

async function convertSource(request: Request, done: Done): Promise<ConvertResult> {
  const { bytes, options, source, target, songNumber, notice } = request;
  // A tracker format that works on the tracker project keeps what a score cannot hold. A pair of different formats takes
  // this path once it is listed here: the project of the source is then translated into the terms of the target.
  let scoreFallbackSubtunes = 0;
  if (!request.textOnly && (source.id === target.id || TRANSLATED_PAIRS.has(`${source.id}>${target.id}`)) && source.readProject && target.writeProject) {
    const start = now();
    const project = source.readProject(bytes);
    if (project) {
      scoreFallbackSubtunes = project.subtunes.length;
      if (songNumber !== undefined && songNumber > scoreFallbackSubtunes) {
        throw new InterchangeUsageError(`--song ${songNumber} does not exist; ${options.inputName ?? "the input"} has ${scoreFallbackSubtunes} song${scoreFallbackSubtunes === 1 ? "" : "s"}`);
      }
      const voiceLimit = options.voices;
      if (voiceLimit !== undefined && project.subtunes.some((s) => s.channels.length > voiceLimit)) {
        notice("--voices: converted through the SIDSource score, which keeps the voices with the most notes");
      } else {
        const result = await convertProject(project, now() - start, request, done);
        if (result) return result;
      }
    }
  }

  const stage = await scoreStage(request);
  const { read, doc, yaml, plan, song0 } = stage;

  // Write.
  const writeStart = now();
  const written = await target.write!({
    doc, yaml, plan, song: song0,
    ...(options.readOptions ? { readOptions: options.readOptions } : {}),
    ...(options.seconds === undefined ? {} : { seconds: options.seconds }), ...(options.model ? { model: options.model } : {}), ...(options.driver ? { driver: options.driver } : {}),
    ...(options.createEngine ? { createEngine: options.createEngine } : {}), ...(options.signal ? { signal: options.signal } : {}),
  });
  const writeMs = now() - writeStart;
  const output = typeof written.bytes === "string" ? new Uint8Array(Buffer.from(written.bytes, "utf8")) : written.bytes;

  const all: Loss[] = [...read.losses, ...plan.losses, ...written.losses];
  const projectSubtunes = Math.max(scoreFallbackSubtunes, read.subtuneCount ?? 0);
  const sourceSubtunes = source.id === "sidsource" && target.caps.kind === "tracker" ? doc.songs?.length ?? 1 : projectSubtunes;
  if (sourceSubtunes > 1 && !all.some((loss) => loss.code === LossCode.SONGS_DROPPED)) {
    const count = sourceSubtunes - 1;
    all.push({ stage: "write", code: LossCode.SONGS_DROPPED, severity: "lost", count,
      message: `Conversion through the score keeps subtune ${songNumber ?? 1} and drops ${count} other subtune${count === 1 ? "" : "s"}.` });
  }
  const chain = [`read:${source.id}`, "normalise", `plan:${target.id}`, `write:${target.id}`];
  return finish(request, done, { stage, output, losses: all, chain, writeReport: written.report, writeMs, projectSubtunes });
}

interface Request {
  bytes: Uint8Array; options: ConvertOptions; source: FormatDefinition; target: FormatDefinition; songNumber: number | undefined; notice: (message: string) => void;
  /** Write from the score only, never from a tracker project of the input. */
  textOnly?: boolean;
  /** Player settings of a decoded song, which its file does not hold. */
  readSettings?: { speed: number; hardRestartAdsr: number; pulseOptimization: boolean; realtimeOptimization: boolean; packed: PackedSettings };
}
interface Done { detection: Detection; viaFrom: boolean; detectMs: number; t0: number; notices: string[] }

/** The source as a score: read, parsed, exported as events and planned for the target. */
async function scoreStage({ bytes, options, source, target, songNumber, notice, readSettings }: Request) {
  // Read.
  const readStart = now();
  const { packed, ...playerSettings } = readSettings ?? {};
  const imported = await source.read!(bytes, {
    name: options.inputName ?? "input",
    ...playerSettings,
    ...(songNumber === undefined ? {} : { song: songNumber }),
    ...(options.grid === undefined ? {} : { grid: options.grid }), ...(options.voices === undefined ? {} : { voices: options.voices }), ...(options.sids === undefined ? {} : { sids: options.sids }),
    ...(options.mode ? { mode: options.mode } : {}), ...(options.title === undefined ? {} : { title: options.title }),
    ...(options.seconds === undefined ? {} : { seconds: options.seconds }),
    ...(target.caps.drumHits === false ? { drumHits: false } : {}),
    ...(options.createEngine ? { createEngine: options.createEngine } : {}), ...(options.signal ? { signal: options.signal } : {}), notice,
  });
  const read = packed ? { ...imported, yaml: tunedScore(imported.yaml, packed, options.mode ?? "PAL") } : imported;
  const readMs = now() - readStart;

  // Normalise: the score must parse as SIDSource.
  const parseStart = now();
  // Approximate readers select and verify their own version. Exports use the version of the input score.
  const preferred = source.readIsApproximate || (source.id === "sidsource" && target.id !== "sidsource") ? { text: read.yaml }
    : preferredScoreVersion(read.yaml, options.readOptions ? { readOptions: options.readOptions } : {});
  const yaml = preferred.text;
  let doc: ParsedSidSource;
  try { doc = preferred.doc ?? parseScore(yaml, options); } catch (error) {
    // A score recovered from a tune or trace is produced by the tool, not by the user: an invalid one is a defect.
    if (source.readIsApproximate && error instanceof SidSourceValidationError) {
      throw new SidSourceOperationError("internal", `reconstruction produced an invalid score (internal): ${error.message}`, { path: error.path }, { cause: error });
    }
    throw error;
  }
  const parseMs = now() - parseStart;
  // The song to export: imported sources have one song (the chosen subsong is already read); a score picks by --song.
  const song0 = source.id === "sidsource" && songNumber !== undefined ? songNumber - 1 : 0;
  if (doc.songs ? song0 >= doc.songs.length : song0 !== 0) {
    throw new InterchangeUsageError(`--song ${songNumber} does not exist; ${options.inputName ?? "the score"} has ${doc.songs?.length ?? 1} song${(doc.songs?.length ?? 1) === 1 ? "" : "s"}`);
  }

  // Reduce to the target's capabilities.
  const eventsStart = now();
  const events: ExportedScore = rangeToUsage(() => exportEvents(doc, { song: song0 }));
  const eventsMs = now() - eventsStart;
  const planStart = now();
  const driverVoices = options.driver && target.driverVoices?.(options.driver);
  const caps = driverVoices ? { ...target.caps, maxVoices: driverVoices } : target.caps;
  const plan = planScore(doc, caps, { song: song0, ...(options.voices === undefined ? {} : { voices: options.voices }) }, events);
  const planMs = now() - planStart;

  return { read, doc, yaml, events, plan, song0, readMs, parseMs, eventsMs, planMs };
}

/** Writes from the tracker project. The score is extra information here: for --keep-score and --verify. */
async function convertProject(project: TrackerProject, projectMs: number, request: Request, done: Done): Promise<ConvertResult | undefined> {
  const { options, source, target, songNumber, notice } = request;
  let stage: Awaited<ReturnType<typeof scoreStage>> | undefined;
  try { stage = await scoreStage(request); } catch (error) {
    if (options.verify || options.keepScore) throw error;
    notice(`the input has no SIDSource score: ${(error as Error).message}`);
  }
  const writeStart = now();
  const dropped = songNumber === undefined ? 0 : project.subtunes.length - 1;
  const selected = songNumber === undefined ? project : selectSubtune(project, songNumber - 1);
  const named = { ...selected, ...(options.title === undefined ? {} : { texts: { ...project.texts, title: { text: options.title } } }) };
  let written: ReturnType<NonNullable<FormatDefinition["writeProject"]>>;
  if (source.id === target.id) written = target.writeProject!(named, options.driver ? { driver: options.driver } : {});
  else {
    try {
      const translation = translateProject(named, TARGET_CAPABILITIES[target.id]!);
      const output = target.writeProject!(translation.project, options.driver ? { driver: options.driver } : {});
      // The writer compares what it wrote with the translated project; the translator says what became of the source.
      const lost = output.classifications.filter((c) => c.classification !== "EXACT" && c.classification !== "EQUIVALENT");
      written = { bytes: output.bytes, classifications: [...translation.classifications, ...lost] };
    } catch (error) {
      if (!(error instanceof InterchangeUsageError) && !(error instanceof InterchangeLimitError)) throw error;
      notice(`converted through the SIDSource score: ${error.message}`);
      return undefined;
    }
  }
  const writeMs = now() - writeStart;
  const losses = classificationLosses(written.classifications);
  if (dropped) losses.push({ stage: "write", code: LossCode.SONGS_DROPPED, severity: "lost", count: dropped, message: `--song ${songNumber}: the other ${dropped} song${dropped === 1 ? " is" : "s are"} not written.` });
  if (stage) stage.readMs += projectMs;
  return finish(request, done, { stage, output: written.bytes, losses, chain: [`read:${source.id}`, "project", `write:${target.id}`], writeReport: { classification: written.classifications }, writeMs, readMs: projectMs, projectSubtunes: project.subtunes.length });
}

interface Written {
  stage: Awaited<ReturnType<typeof scoreStage>> | undefined;
  output: Uint8Array; losses: Loss[]; chain: string[]; writeReport: unknown; writeMs: number; readMs?: number; projectSubtunes?: number;
}

/** Verifies on request and builds the result. */
async function finish(request: Request, done: Done, written: Written): Promise<ConvertResult> {
  const { bytes, options, source, target } = request;
  const { stage, output, chain } = written;
  const { detection, viaFrom, detectMs, t0, notices } = done;
  const read = stage?.read;
  const plan = stage?.plan;
  const readMs = stage?.readMs ?? written.readMs ?? 0, parseMs = stage?.parseMs ?? 0, eventsMs = stage?.eventsMs ?? 0, planMs = stage?.planMs ?? 0, writeMs = written.writeMs;
  let metrics: ConvertMetrics | undefined;
  let verifyMs = 0;
  if (options.verify && stage) {
    const verifyStart = now();
    metrics = await verifyOutput({ target, source, sourceBytes: bytes, output, reference: stage.events, ...(options.timbre ? { referenceDoc: stage.doc } : {}), song: stage.song0, plan: stage.plan, options: { ...(options.mode ? { mode: options.mode } : {}), ...(options.grid === undefined ? {} : { grid: options.grid }), ...(options.onsetToleranceSeconds === undefined ? {} : { onsetToleranceSeconds: options.onsetToleranceSeconds }) }, parse: (yaml) => parseScore(yaml, options), writeReport: written.writeReport });
    if (metrics.available && written.projectSubtunes !== undefined && written.projectSubtunes > 1) {
      const sourceSubtune = request.songNumber ?? 1;
      metrics.subtunes = { source: sourceSubtune, output: 1, sourceCount: written.projectSubtunes };
      request.notice(`--verify compared source subtune ${sourceSubtune} of ${written.projectSubtunes} with output subtune 1. Use --verify-native to check the whole project.`);
    }
    if (stage.read.fdiff) metrics.fdiff = stage.read.fdiff;
    verifyMs = now() - verifyStart;
    chain.push(`verify:${target.id}`);
  }
  const totalMs = now() - t0;
  const grouped = groupLosses(written.losses);
  return {
    from: source.id, to: target.id,
    detected: {
      format: source.id, confidence: viaFrom ? 1 : detection.best?.confidence ?? 0, by: viaFrom ? "--from" : detection.best?.by ?? "magic",
      candidates: detection.candidates, warnings: detection.warnings, viaFrom,
    },
    chain, output, score: stage?.yaml ?? "", losses: grouped, severity: maxSeverity(grouped),
    ...(metrics ? { metrics } : {}), notices,
    plan: plan ? { voices: plan.voices, dropped: plan.dropped, summary: plan.summary }
      : { voices: [], dropped: [], summary: { song: 0, voicesWithNotes: 0, sids: 0, tempoEntries: 0, tempoRamps: false, instruments: 0, loop: false, durationSeconds: 0 } },
    reports: { ...(read?.report === undefined ? {} : { read: read.report }), ...(written.writeReport === undefined ? {} : { write: written.writeReport }) },
    timings: {
      detectMs: round(detectMs), readMs: round(readMs), parseMs: round(parseMs), eventsMs: round(eventsMs), planMs: round(planMs), writeMs: round(writeMs), verifyMs: round(verifyMs), totalMs: round(totalMs),
      overheadMs: round(totalMs - readMs - parseMs - eventsMs - writeMs - verifyMs),
    },
    defaults: defaultsOf(options, source, target),
  };
}

function defaultsOf(options: ConvertOptions, source: FormatDefinition, target: FormatDefinition): Record<string, string | number> {
  const d: Record<string, string | number> = {};
  if (options.song === undefined) d.song = 1;
  if (options.voices === undefined) d.voices = (target.driverVoices && options.driver && target.driverVoices(options.driver)) || (target.caps.maxVoices ?? "all");
  if (options.grid === undefined && (source.id === "midi" || source.id === "musicxml")) d.grid = 0.25;
  if (options.mode === undefined) d.mode = "PAL";
  if (options.model === undefined && target.id === "wav") d.model = "6581";
  return d;
}

const writable = (): string => listIds((f) => f.write !== undefined);
const readable = (): string => listIds((f) => f.read !== undefined);
function listIds(pred: (f: FormatDefinition) => boolean): string { return formatDefinitions().filter(pred).map((f) => f.id).join(", "); }

function rangeToUsage<T>(fn: () => T): T {
  try { return fn(); } catch (error) {
    if (error instanceof RangeError) throw new InterchangeUsageError(error.message);
    throw error;
  }
}

