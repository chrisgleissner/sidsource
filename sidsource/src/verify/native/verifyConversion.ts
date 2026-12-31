// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Runs the checks of `doc/conversion-guarantees.md` on a source file and the bytes a conversion is about to write. Each
 * guarantee gets its status from its own comparison. An error that no reason code of section 6 describes is not caught:
 * it ends the command (V50), so no check can turn it into a PASS.
 */

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { setImmediate as yieldToEvents } from "node:timers/promises";

import { convert } from "../../interchange/convert.js";
import type { Loss } from "../../interchange/loss.js";
import { createLibsidplayfpEngine } from "../../engine/libsidplayfp.js";
import { SidEngineError, type SidEmulation, type SidEngine } from "../../engine/types.js";
import { compareAudioA1, loadA1Rules } from "../a1.js";
import type { NativeProject, NativeSubtune, NativeFailure } from "./adapters/adapter.js";
import type { FurnaceProject, FurnaceSubtune } from "./adapters/furnace.js";
import { sha256 } from "./adapters/pinnedTool.js";
import { AUDIO_SAMPLE_RATE, AudioFailure, renderExecution, renderSeconds } from "./audio.js";
import { compareMusical } from "./compareMusical.js";
import { compareRegister, REGISTER_LEVELS, type RunPair } from "./compareRegister.js";
import { hardwareMismatch } from "./pairDifference.js";
import { captureExecution, CLOCK_HZ, DEFAULT_LIMIT_CALLS, FRAME_CYCLES, MAX_ALIGNMENT } from "./execution.js";
import { findAdapter, NATIVE_ADAPTERS, type RegisteredAdapter } from "./adapters/registry.js";
import { compareBinary, compareProject, PROJECT_READERS, type Probe, type ProjectResult } from "./project/compare.js";
import type { ProjectFormat } from "./project/model.js";
import {
  requirementName, type AudioResult, type Explanation, type Guarantee, type Guarantees, type PerceptualResult, type Requirement,
  type VerificationReport, type Verdict,
} from "./report.js";
import type { InconclusiveReason, SubtunePair, SubtuneSummary } from "./types.js";

export const DEFAULT_TIME_LIMIT_MS = 600_000;

export type VerifyFile = { bytes: Uint8Array; format: string; name: string };

export type VerifyOptions = {
  env: Readonly<Record<string, string | undefined>>;
  require?: readonly Requirement[];
  /** Requires `project` and `musical`, and no loss of severity `approx` or `lost` (V64). */
  lossless?: boolean;
  /** The losses of the conversion plan. */
  losses?: readonly Loss[];
  explain?: boolean;
  /** Only classify, for `--explain` without any check. */
  explainOnly?: boolean;
  limitCalls?: number;
  timeLimitMs?: number;
  signal?: AbortSignal;
  adapters?: readonly RegisteredAdapter[];
  createEngine?: (emulation: SidEmulation) => SidEngine;
};

/** `--lossless` requires these two; `--require` adds to them (V60, section 8). */
export function requirements(options: Pick<VerifyOptions, "require" | "lossless">): Requirement[] {
  const list: Requirement[] = [...(options.lossless ? [{ guarantee: "project" as const }, { guarantee: "musical" as const }] : []), ...(options.require ?? [])];
  return list.filter((r, i) => list.findIndex((o) => requirementName(o) === requirementName(r)) === i);
}

/** Messages of tools name files by absolute path, which a report does not contain (V72). */
const relative = (message: string): string => message.replace(/(?:[A-Za-z]:)?[\\/](?:[^\s\\/:'"]+[\\/])+/g, "");

const notRun = () => ({ status: "NOT_RUN" as const });

const emptyGuarantees = (): Guarantees =>
  ({ binary: notRun(), project: notRun(), musical: notRun(), register: notRun(), audio: notRun(), perceptual: { ...notRun(), approximate: true } });

const version = (): string => (JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string }).version;

type Loaded = NativeProject | FurnaceProject;
type Subtune = NativeSubtune | FurnaceSubtune;

const isFailure = (loaded: Loaded | NativeFailure): loaded is NativeFailure => "reason" in loaded;
/** Clock and SIDs of a subtune, from its machine image or, without one, from its execution. */
const machineOf = (subtune: Subtune) => ("image" in subtune ? subtune.image : subtune.execution);

function projectCheck(source: VerifyFile, output: VerifyFile, probe?: Probe): ProjectResult {
  if (!(source.format in PROJECT_READERS) || !(output.format in PROJECT_READERS)) {
    const format = source.format in PROJECT_READERS ? output.format : source.format;
    return { status: "INCONCLUSIVE", reason: "no-adapter", message: `there is no project reader for ${format}`, compared: 0, elements: {}, classifications: [], differences: [], differenceCount: 0 };
  }
  return compareProject({ format: source.format as ProjectFormat, bytes: source.bytes }, { format: output.format as ProjectFormat, bytes: output.bytes },
    probe ? { probe } : {});
}

/** Probes of one conversion at most; an element behind them stays `UNKNOWN`. */
const MAX_PROBES = 200;
const PROBE_LIMIT_CALLS = 30_000;

type ProbeAnswer = ReturnType<Probe>;

/**
 * V15: plays the copy of each project that the readers build for one element, with the editors' own players, and
 * compares the first subtune by `musical` over its complete horizon.
 */
async function playProbe(source: VerifyFile, output: VerifyFile, request: Parameters<Probe>[0], options: VerifyOptions, deadline: number): Promise<ProbeAnswer> {
  const copy = (file: VerifyFile, bytes: Uint8Array, id: string) => {
    const probed = PROJECT_READERS[file.format as ProjectFormat](bytes).probe?.(id);
    return probed ? { ...file, bytes: probed } : undefined;
  };
  const a = copy(source, request.source, request.element);
  const b = copy(output, request.candidate, request.candidateElement ?? request.element);
  if (!a || !b) return "unavailable";
  const bounded = { ...options, limitCalls: Math.min(PROBE_LIMIT_CALLS, options.limitCalls ?? PROBE_LIMIT_CALLS) };
  const x = await loadSide("reference", a, bounded, deadline);
  const y = await loadSide("candidate", b, bounded, deadline);
  if (isFailure(x) || isFailure(y)) return "unavailable";
  const first = (p: Loaded): Loaded => ({ ...p, subtunes: p.subtunes.slice(0, 1) } as Loaded);
  const reference = first(withModels(x, y, "reference")), candidate = first(withModels(y, x, "candidate"));
  const captured = await capture(reference, candidate, bounded, deadline);
  const windows = (side: "reference" | "candidate") => (call: Parameters<Subtune["restartWindow"]>[0], subtune: number) =>
    captured.subtunes[subtune - 1]![side]!.restartWindow(call, subtune);
  const result = compareMusical(captured.pairs, { restartWindows: { reference: windows("reference"), candidate: windows("candidate") } });
  if (result.status === "FAIL") return "different";
  return result.status === "PASS" && result.subtunes[0]?.horizon?.complete ? "confirmed" : "unavailable";
}

/** `project`, then again with the answers for the elements that asked for a probe. */
async function probedProject(source: VerifyFile, output: VerifyFile, options: VerifyOptions, deadline: number): Promise<ProjectResult> {
  const requests: Parameters<Probe>[0][] = [];
  const key = (r: Parameters<Probe>[0]) => `${r.element}\n${r.candidateElement ?? ""}`;
  const project = projectCheck(source, output, (request) => (requests.push(request), "unavailable"));
  // A probe can only confirm, so it cannot change a FAIL that other elements caused. Across formats a probe would not
  // play the element in the context of the song, so none runs (V17).
  if (!requests.length || project.status === "FAIL" || source.format !== output.format) return project;
  const answers = new Map<string, ProbeAnswer>();
  for (const request of [...new Map(requests.map((r) => [key(r), r])).values()].slice(0, MAX_PROBES)) {
    await yieldToEvents();
    options.signal?.throwIfAborted();
    if (Date.now() >= deadline) break;
    answers.set(key(request), await playProbe(source, output, request, options, deadline));
  }
  return projectCheck(source, output, (request) => answers.get(key(request)) ?? "unavailable");
}

type Models = readonly string[];
const DEFAULT_MODEL = "6581";

/** The models that a subtune stores, or nothing when its file does not define them. */
const storedModels = (project: Loaded, subtune: Subtune | undefined): Models | undefined =>
  (project.assumptions.some((a) => a.field === "sidModel") || !subtune ? undefined : machineOf(subtune).sidModels);

/**
 * One SID model for the two sides of a subtune where a file does not store it (V24): the model that the other file stores,
 * else the model assumed for the reference. A side whose model was chosen here lists it in its assumptions.
 */
function withModels(project: Loaded, other: Loaded | undefined, side: "reference" | "candidate"): Loaded {
  let chosen: { models: Models; reason: string } | undefined;
  const subtunes = project.subtunes.map((subtune, i) => {
    if (storedModels(project, subtune)) return subtune;
    const machine = machineOf(subtune);
    const partner = other?.subtunes[i] ?? other?.subtunes[0];
    const theirs = other && storedModels(other, partner);
    // The reference keeps its own assumption unless the candidate stores a model.
    const assumed = !theirs && side === "candidate" && partner ? machineOf(partner).sidModels?.[0] ?? DEFAULT_MODEL : machine.sidModels?.[0] ?? DEFAULT_MODEL;
    const models = machine.sidAddresses.map((_, chip) => theirs?.[chip] ?? theirs?.[0] ?? assumed);
    chosen ??= {
      models,
      reason: theirs ? `${reasonValue}; taken from the ${side === "reference" ? "output" : "source"} file, which stores it`
        : `${reasonValue}; both sides use the same assumed model`,
    };
    return "image" in subtune
      ? { ...subtune, image: { ...subtune.image, sidModels: models } }
      : { ...subtune, execution: { ...subtune.execution, sidModels: models } };
  });
  if (!chosen) return project;
  const value = [...new Set(chosen.models)].length === 1 ? chosen.models[0]! : chosen.models.join(", ");
  return {
    ...project, subtunes,
    assumptions: [...project.assumptions.filter((a) => a.field !== "sidModel"), { field: "sidModel", value, reason: chosen.reason }],
  } as Loaded;
}

async function loadSide(side: string, file: VerifyFile, options: VerifyOptions, deadline: number): Promise<Loaded | NativeFailure> {
  const adapter = findAdapter(file.format, options.adapters ?? NATIVE_ADAPTERS);
  if (!adapter) return { reason: "no-adapter", message: `${side}: there is no native adapter for ${file.format}` };
  const common = { env: options.env, ...(options.signal ? { signal: options.signal } : {}) };
  const loaded = "capture" in adapter
    ? await adapter.capture(file.bytes, { ...common, maxCalls: maxCalls(options), timeoutMs: Math.max(1, Math.min(120_000, deadline - Date.now())) })
    : await adapter.load(file.bytes, common);
  return isFailure(loaded) ? { reason: loaded.reason, message: `${side}: ${loaded.message}` } : loaded;
}

const maxCalls = (options: VerifyOptions): number => (options.limitCalls ?? DEFAULT_LIMIT_CALLS) + MAX_ALIGNMENT;

type Captured = { pairs: SubtunePair[]; subtunes: { reference?: Subtune; candidate?: Subtune }[]; failure?: string };

/** One pair for every subtune that either side has (V40). */
async function capture(reference: Loaded | NativeFailure, candidate: Loaded | NativeFailure, options: VerifyOptions, deadline: number): Promise<Captured> {
  const a = isFailure(reference) ? [] : reference.subtunes, b = isFailure(candidate) ? [] : candidate.subtunes;
  const count = Math.max(a.length, b.length, 1);
  const result: Captured = { pairs: [], subtunes: [] };
  const run = (subtune: Subtune) => ("image" in subtune ? captureExecution(subtune.image, { maxCalls: maxCalls(options), deadline }) : subtune.execution);
  for (let i = 0; i < count; i++) {
    // Lets an interrupt arrive between two captures.
    await yieldToEvents();
    options.signal?.throwIfAborted();
    const x = a[i], y = b[i];
    result.subtunes.push({ ...(x ? { reference: x } : {}), ...(y ? { candidate: y } : {}) });
    const unrun = (reason: InconclusiveReason, message: string) => {
      result.pairs.push({ index: i + 1, alignment: 0, reason });
      result.failure ??= message;
    };
    if (isFailure(reference)) { unrun(reference.reason, reference.message); continue; }
    if (isFailure(candidate)) { unrun(candidate.reason, candidate.message); continue; }
    if (!x || !y) { unrun("empty-comparison", `subtune ${i + 1} exists only in the ${x ? "source" : "output"}`); continue; }
    const alignment = y.startupCalls - x.startupCalls;
    if (Math.abs(alignment) > MAX_ALIGNMENT) { unrun("no-adapter", `subtune ${i + 1} would need an alignment of ${alignment} calls; at most ${MAX_ALIGNMENT} are allowed`); continue; }
    const assumed = [reference, candidate].some((p) => p.assumptions.some((a) => a.field === "sidAddresses"));
    result.pairs.push({
      index: i + 1, alignment, ...(assumed ? { sidAddressesAssumed: true } : {}),
      reference: run(x),
      candidate: run(y),
    });
  }
  return result;
}

/** Audio and perceptual share the two renders of each subtune; perceptual leaves silent subtunes out. */
async function audioChecks(captured: Captured, subtunes: readonly SubtuneSummary[], wanted: ReadonlySet<Guarantee>, options: VerifyOptions, deadline: number) {
  const audio: AudioResult = { status: "NOT_RUN" };
  const perceptual: PerceptualResult = { status: "NOT_RUN", approximate: true };
  const checks = [wanted.has("audio") ? audio : undefined, wanted.has("perceptual") ? perceptual : undefined].filter((c) => c !== undefined);
  let engine: SidEngine | undefined;
  let reason: InconclusiveReason | undefined, message: string | undefined;
  let samples = 0, windows = 0, badWindows = 0, rulesSha256: string | undefined;
  let difference: AudioResult["firstDifference"];
  let perceptualFail = false;
  let differs: string | undefined;
  for (const [i, pair] of captured.pairs.entries()) {
    const summary = subtunes[i];
    const run = captured.subtunes[i]!;
    // Another clock, call rate or SID address is a difference without a render (V24).
    const mismatch = pair.reference && pair.candidate ? hardwareMismatch(pair as RunPair) : undefined;
    if (mismatch) {
      differs = mismatch;
      continue;
    }
    const failure = pair.reason ?? pair.reference?.failure?.reason ?? pair.candidate?.failure?.reason;
    if (failure || !pair.reference || !pair.candidate || !summary?.horizon) {
      reason ??= failure ?? "player-failed";
      message ??= captured.failure ?? `subtune ${pair.index} was not run`;
      continue;
    }
    if (summary.silent && !wanted.has("audio")) continue;
    const x6502 = run.reference!, y6502 = run.candidate!;
    if (!("image" in x6502) || !("image" in y6502)) {
      reason ??= "no-adapter";
      message ??= "there is no audio renderer for a Furnace side";
      continue;
    }
    const calls = summary.horizon.calls;
    const seconds = Math.max(renderSeconds(pair.reference, calls), renderSeconds(pair.candidate, calls + pair.alignment));
    const signal = AbortSignal.any([...(options.signal ? [options.signal] : []), AbortSignal.timeout(Math.max(0, deadline - Date.now()))]);
    try {
      engine ??= options.createEngine ? options.createEngine("residfp") : createLibsidplayfpEngine({ emulation: "residfp" });
      const x = await renderExecution(engine, x6502.image, pair.reference, calls, seconds, signal);
      const y = await renderExecution(engine, y6502.image, pair.candidate, calls + pair.alignment, seconds, signal);
      samples += x.length;
      for (let n = 0; wanted.has("audio") && !difference && n < Math.max(x.length, y.length); n++) {
        if (x[n] !== y[n]) difference = { subtune: pair.index, sample: n, seconds: n / AUDIO_SAMPLE_RATE, ...(n < x.length ? { expected: x[n]! } : {}), ...(n < y.length ? { observed: y[n]! } : {}) };
      }
      if (wanted.has("perceptual") && !summary.silent) {
        const rules = loadA1Rules();
        const a1 = compareAudioA1(x, y, rules);
        windows += a1.windows;
        badWindows += a1.badWindows;
        rulesSha256 = a1.rulesSha256;
        perceptualFail ||= a1.verdict !== "pass";
      }
    } catch (error) {
      options.signal?.throwIfAborted();
      if (error instanceof AudioFailure) { reason ??= error.reason; message ??= error.message; }
      else if (error instanceof SidEngineError) {
        reason ??= error.code === "engine_unavailable" ? "player-unavailable" : error.code === "aborted" ? "timeout" : "player-failed";
        message ??= error.message;
      } else throw error;
    }
  }
  if (!samples) { reason ??= "empty-comparison"; }
  for (const check of checks) {
    const failed = check === audio ? difference !== undefined || differs !== undefined : perceptualFail;
    // Perceptual does not compare hardware, so a mismatch leaves it without a result.
    const open = check === audio ? reason : reason ?? (differs ? "environment-mismatch" : undefined);
    const checkReason = check === audio ? open : windows ? open : open ?? "empty-comparison";
    check.status = failed ? "FAIL" : checkReason ? "INCONCLUSIVE" : "PASS";
    if (!failed && checkReason) {
      check.reason = checkReason;
      if (message) check.message = relative(message);
    }
  }
  if (wanted.has("audio") && differs && !difference) audio.message = differs;
  if (wanted.has("audio")) {
    audio.compared = samples;
    if (difference) audio.firstDifference = difference;
  }
  if (wanted.has("perceptual")) Object.assign(perceptual, { compared: windows, badWindows, ...(rulesSha256 ? { rulesSha256 } : {}) });
  return { audio, perceptual, engine };
}

/** `--require` and the horizon turn the result of a check into the result of the requirement (V30, V42). */
function applyRequirements(guarantees: Guarantees, required: readonly Requirement[], limited: boolean): Verdict {
  if (!required.length) return "NOT_RUN";
  for (const { level } of required) {
    if (!level) continue;
    const check = guarantees.register as Guarantees["register"] & { level?: typeof level; firstDivergence?: Record<string, unknown> };
    const reached = check.level && REGISTER_LEVELS.slice(0, REGISTER_LEVELS.indexOf(level) + 1).includes(check.level);
    if (reached) continue;
    if (check.firstDivergence?.[level]) {
      // A witnessed difference is a counterexample even when the horizon is limited (V06).
      Object.assign(check, { status: "FAIL", message: `the level ${level} was required` });
      delete check.reason;
    } else if (check.status === "PASS") {
      Object.assign(check, { status: "INCONCLUSIVE", reason: "unsupported-runtime", message: `the player timing cannot establish ${level} agreement` });
    }
  }
  const names = new Set(required.map((r) => r.guarantee));
  for (const name of names) {
    const check = guarantees[name];
    if (limited && check.status === "PASS" && name !== "project" && name !== "binary") {
      Object.assign(check, { status: "INCONCLUSIVE", reason: "horizon-limited", message: "the horizon is not complete" });
    }
  }
  const statuses = [...names].map((name) => guarantees[name].status);
  return statuses.includes("FAIL") ? "FAIL" : statuses.every((s) => s === "PASS") ? "PASS" : "INCONCLUSIVE";
}

const reasonValue = "the source file does not define it";

function environment(reference: Loaded | NativeFailure | undefined, candidate: Loaded | NativeFailure | undefined,
  captured: Captured | undefined, engine: SidEngine | undefined, options: VerifyOptions): Record<string, unknown> {
  const loaded = [reference, candidate].filter((p): p is Loaded => p !== undefined && !isFailure(p));
  const first = loaded[0]?.subtunes[0] ? machineOf(loaded[0].subtunes[0]) : undefined;
  const runs = captured?.pairs.flatMap((p) => [p.reference, p.candidate]).filter((r) => r !== undefined) ?? [];
  // The register comparison names the 6502 environment unless both sides come without one.
  const run = runs.find((r) => r.timing !== "call") ?? runs[0];
  const assumptions = ([["reference", reference], ["candidate", candidate]] as const)
    .flatMap(([side, p]) => (p && !isFailure(p) ? p.assumptions.map((a) => ({ side, ...a })) : []));
  const players = {
    ...(reference && !isFailure(reference) ? { reference: reference.player } : {}),
    ...(candidate && !isFailure(candidate) ? { candidate: candidate.player } : {}),
  };
  return {
    ...(first ? {
      clock: {
        clock: first.clock, frequency: CLOCK_HZ[first.clock], cyclesPerCall: first.cyclesPerCall,
        callSource: run?.timing === "call" ? "engine-tick" : first.cyclesPerCall === FRAME_CYCLES[first.clock] && !runs.some((r) => r.ciaTimer) ? "frame" : "cia",
      },
      sids: first.sidAddresses.map((address, i) => ({ address, model: first.sidModels?.[i] ?? "6581", placement: "mono" })),
    } : {}),
    players,
    emulator: {
      ...(run ? {
        register: run.timing === "call" ? run.environment.emulator
          : { ...(run.environment.emulator as object), version: version(), emulation: "6502 with banking, no VIC, CIA or interrupts" },
      } : {}),
      ...(engine ? { audio: { name: engine.id, version: engine.version, emulation: "residfp", videoDma: true } } : {}),
    },
    ...(engine ? { audio: { sampleRate: AUDIO_SAMPLE_RATE, bitDepth: 16, channels: 1, filterModel: "engine default", resampling: "engine default" } } : {}),
    ...(run?.environment.startup ? { startup: run.environment.startup } : {}),
    limits: { calls: options.limitCalls ?? DEFAULT_LIMIT_CALLS, timeMs: options.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS },
    sidsource: version(),
    assumptions,
  };
}

/** The classification of each source element for the planned output (`--explain`). */
function explain(project: ProjectResult): Explanation {
  return { ...(project.classifications.length ? {} : { message: project.message ?? "no element is classified" }), features: project.classifications };
}

export async function verifyConversion(source: VerifyFile, output: VerifyFile, options: VerifyOptions): Promise<VerificationReport> {
  const required = requirements(options);
  const losses = [...(options.losses ?? [])];
  const guarantees = emptyGuarantees();
  const report = (verdict: Verdict, subtunes: SubtuneSummary[], env: Record<string, unknown>, project?: ProjectResult): VerificationReport => ({
    schema: "sidsource.verification/1",
    verdict,
    required: required.map(requirementName),
    source: { file: basename(source.name), format: source.format, sha256: sha256(source.bytes) },
    output: { file: basename(output.name), format: output.format, sha256: sha256(output.bytes), written: false },
    guarantees,
    subtunes,
    losses,
    environment: env,
    ...(options.explain ? { explain: explain(project ?? projectCheck(source, output)) } : {}),
  });
  const without = () => environment(undefined, undefined, undefined, undefined, options);
  if (options.explainOnly) return report("NOT_RUN", [], without());
  // A loss in the plan decides --lossless before any player runs (V64).
  if (options.lossless && losses.some((l) => l.severity !== "info")) return report("FAIL", [], without());

  const deadline = Date.now() + (options.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS);
  const wanted = new Set<Guarantee>(["project", "musical", "register", ...required.map((r) => r.guarantee)]);
  if (wanted.has("binary")) {
    const binary = await compareBinary({ format: source.format as ProjectFormat, bytes: source.bytes }, output.bytes,
      async (bytes) => (await convert(bytes, { from: output.format, to: source.format, inputName: basename(output.name), ...(options.signal ? { signal: options.signal } : {}) })).output);
    options.signal?.throwIfAborted();
    guarantees.binary = binary.message ? { ...binary, message: relative(binary.message) } : binary;
  }

  const loadedReference = await loadSide("reference", source, options, deadline);
  options.signal?.throwIfAborted();
  const loadedCandidate = await loadSide("candidate", output, options, deadline);
  options.signal?.throwIfAborted();
  const reference = isFailure(loadedReference) ? loadedReference
    : withModels(loadedReference, isFailure(loadedCandidate) ? undefined : loadedCandidate, "reference");
  const candidate = isFailure(loadedCandidate) ? loadedCandidate
    : withModels(loadedCandidate, isFailure(reference) ? undefined : loadedReference as Loaded, "candidate");
  const captured = await capture(reference, candidate, options, deadline);
  const limits = options.limitCalls === undefined ? {} : { limitCalls: options.limitCalls };
  const { subtunes: registerSubtunes, ...register } = compareRegister(captured.pairs, limits);
  const windows = (side: "reference" | "candidate") => (call: Parameters<Subtune["restartWindow"]>[0], subtune: number) =>
    captured.subtunes[subtune - 1]![side]!.restartWindow(call, subtune);
  const { subtunes, ...musical } = compareMusical(captured.pairs, { ...limits, restartWindows: { reference: windows("reference"), candidate: windows("candidate") } });
  // The failure of an adapter says more than the comparison's "was not run".
  for (const check of [register, musical]) {
    if (check.reason && captured.failure) check.message = captured.failure;
    if (check.message) check.message = relative(check.message);
  }
  guarantees.register = register;
  guarantees.musical = musical;

  let engine: SidEngine | undefined;
  if (wanted.has("audio") || wanted.has("perceptual")) {
    const audio = await audioChecks(captured, subtunes.length ? subtunes : registerSubtunes, wanted, options, deadline);
    guarantees.audio = audio.audio;
    guarantees.perceptual = audio.perceptual;
    engine = audio.engine;
  }

  // Last, so that the probes of `project` cannot take the time of the other checks.
  const project = await probedProject(source, output, options, deadline);
  const { classifications: _, ...summary } = project;
  guarantees.project = summary.message ? { ...summary, message: relative(summary.message) } : summary;

  // Every compared subtune needs a complete horizon; a subtune without one was not compared at all.
  const limited = subtunes.some((s) => s.horizon && !s.horizon.complete) || registerSubtunes.some((s) => s.horizon && !s.horizon.complete);
  const verdict = applyRequirements(guarantees, required, limited);
  return report(verdict, subtunes, environment(reference, candidate, captured, engine, options), project);
}
