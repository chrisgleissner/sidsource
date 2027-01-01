// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// `sidsource replica`: how close a score comes to an original tune. See replica/replica.ts for the measure.

import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { EXIT_FAILED, EXIT_OK, SidSourceOperationError, UsageError, envelope, type CliIo } from "./cliCore.js";
import { modelOfScore } from "./analyze/music.js";
import { sha256 } from "./analyze/common.js";
import { createLibsidplayfpEngine } from "./engine/libsidplayfp.js";
import { abxPage, chooseExcerpts } from "./replica/abx.js";
import { HEARING_RATE } from "./replica/hearing.js";
import { formatReplica, judgeReplica, type ReplicaInput, type ReplicaReport } from "./replica/replica.js";
import { DEFAULT_HORIZON_SECONDS } from "./reconstruct/reconstruct.js";
import { parseSidSource } from "./sidsource.js";
import { COMPARES_IMPORT } from "./interchange/scoreInput.js";
import { tuneInput } from "./cliTuneInput.js";
import { compileSidSourceBytes, confinedReadOptions } from "./sidSourceOps.js";
import { defaultHorizon, loadTune, readInput } from "./sidSourceTools.js";

export interface ReplicaFlags { abx?: string; corpus?: string; ledger?: string; jobs?: number; registersOnly?: boolean; reconstruct?: boolean }

interface Options { positional: string[]; json: boolean; force: boolean; allowDirs: string[]; run: { song?: number; seconds?: number }; analyze: ReplicaFlags }

async function read(io: CliIo, options: Options, file: string, song?: number): Promise<ReplicaInput & { text?: string; imported: boolean }> {
  const bytes = readInput(file, { cwd: io.cwd });
  const input = await tuneInput(io, bytes, file, song);
  if (input.text === undefined) return { bytes, ...(song === undefined ? {} : { song }), imported: false };
  const doc = parseSidSource(input.text, confinedReadOptions(io.cwd, options.allowDirs, resolve(io.cwd, file)));
  return { bytes: new Uint8Array(compileSidSourceBytes(doc, { format: "sid" }).bytes), model: modelOfScore(doc), text: input.text, imported: input.imported };
}

export async function replicaCommand(io: CliIo, options: Options): Promise<number> {
  const { abx, corpus, ledger, jobs } = options.analyze;
  if (corpus !== undefined) return corpusCommand(io, options, corpus, ledger, jobs);
  if (ledger !== undefined || jobs !== undefined || options.analyze.reconstruct) throw new UsageError("--ledger, --jobs and --reconstruct belong to --corpus");
  if (options.analyze.registersOnly && abx !== undefined) throw new UsageError("--abx needs the sound; leave out --registers-only");
  if (options.positional.length !== 2) throw new UsageError("replica needs the original SID file and the score");
  const [originalFile, scoreFile] = options.positional as [string, string];
  if (abx !== undefined && existsSync(resolve(io.cwd, abx)) && !options.force) throw new SidSourceOperationError("input", `${abx} exists; use --force to replace it`);
  const original = await read(io, options, originalFile, options.run.song);
  const replica = await read(io, options, scoreFile);
  if (original.imported || replica.imported) io.err(COMPARES_IMPORT);
  const seconds = options.run.seconds ?? defaultHorizon(loadTune(scoreFile, { cwd: io.cwd, allowDirs: options.allowDirs, ...(replica.text === undefined ? {} : { text: replica.text }) }), undefined, undefined);
  const { report, original: pcmA, replica: pcmB } = await judgeReplica(original, replica, {
    seconds, engine: createLibsidplayfpEngine({ emulation: "sidlite" }), audioEngine: createLibsidplayfpEngine({ emulation: "residfp" }), ...(io.signal ? { signal: io.signal } : {}),
    ...(options.analyze.registersOnly ? { registersOnly: true } : {}),
  });
  if (abx !== undefined) {
    const starts = chooseExcerpts(pcmA, pcmB, HEARING_RATE, report.worst.map((moment) => moment.start - 1));
    const cut = (pcm: Int16Array, at: number) => pcm.slice(Math.round(at * HEARING_RATE), Math.round((at + 4) * HEARING_RATE));
    writeFileSync(resolve(io.cwd, abx), abxPage(starts.map((at) => ({ label: `${at.toFixed(1)} s`, original: cut(pcmA, at), replica: cut(pcmB, at) })), HEARING_RATE));
  }
  const ok = report.verdict !== "audible";
  if (options.json) io.out(`${JSON.stringify(envelope("replica", ok, { result: { original: originalFile, score: scoreFile, report } }), null, 2)}\n`);
  else io.out(formatReplica(report));
  return ok ? EXIT_OK : EXIT_FAILED;
}

/** Seconds that a recovery reads past the judged part. */
const RECOVERY_MARGIN_SECONDS = 1.5;

interface CorpusEntry { id: string; sid: string; score: string; song?: number; seconds?: number }
/** One ledger line: what a refinement loop needs to see whether a change helped. */
interface LedgerLine {
  id: string; time: string; scoreSha256: string; verdict: ReplicaReport["verdict"] | "error"; score: number; change?: number;
  audibleSeconds?: number; mean?: number; top?: Array<{ class: string; voice?: number; instrument?: string; impact: number; hint: string }>; error?: string;
}

async function corpusCommand(io: CliIo, options: Options, file: string, ledger: string | undefined, jobs = Math.max(1, Math.min(4, availableParallelism() >> 1))): Promise<number> {
  if (options.positional.length) throw new UsageError("--corpus takes the tunes from its list");
  const base = dirname(resolve(io.cwd, file));
  const entries = JSON.parse(Buffer.from(readInput(file, { cwd: io.cwd })).toString("utf8")) as CorpusEntry[];
  if (!Array.isArray(entries) || entries.some((e) => typeof e?.id !== "string" || typeof e.sid !== "string" || typeof e.score !== "string")) throw new SidSourceOperationError("input", `${file}: expected a list of { id, sid, score }`);
  const ledgerPath = ledger === undefined ? undefined : resolve(io.cwd, ledger);
  const last = new Map<string, LedgerLine>();
  if (ledgerPath && existsSync(ledgerPath)) for (const line of readFileSync(ledgerPath, "utf8").split("\n")) if (line.trim()) { const old = JSON.parse(line) as LedgerLine; last.set(old.id, old); }
  const results: LedgerLine[] = [];
  const queue = [...entries];
  const cli = resolve(dirname(fileURLToPath(import.meta.url)), basename(fileURLToPath(import.meta.url)).endsWith(".ts") ? "bin.ts" : "bin.js");
  // Each tune runs in its own process: the engine is synchronous.
  const run = (args: string[], entry: CorpusEntry, seconds = entry.seconds): Promise<{ out: string; err: string }> => new Promise((done) => {
    const child = spawn(process.execPath, [...process.execArgv, cli, ...args, "--json", ...(entry.song === undefined ? [] : ["--song", String(entry.song)]), ...(seconds === undefined ? [] : ["--seconds", String(seconds)])],
      { stdio: ["ignore", "pipe", "pipe"], ...(io.signal ? { signal: io.signal } : {}) });
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", (error) => done({ out: "", err: error.message }));
    child.on("close", () => done({ out, err }));
  });
  const judge = async (entry: CorpusEntry): Promise<LedgerLine> => {
    const score = resolve(base, entry.score);
    const sid = resolve(base, entry.sid);
    let failed: string | undefined;
    if (options.analyze.reconstruct) {
      // The recovery reads past the judged part, because the tune and the score need not start at the same time.
      const { out, err } = await run(["reconstruct", sid, "--audible", "-o", score, "--force"], entry, (entry.seconds ?? DEFAULT_HORIZON_SECONDS) + RECOVERY_MARGIN_SECONDS);
      try { failed = JSON.parse(out).error?.message; } catch { failed = (err || out).trim().slice(0, 300) || "the recovery gave no result"; }
    }
    const line: LedgerLine = { id: entry.id, time: new Date().toISOString(), scoreSha256: existsSync(score) ? sha256(readFileSync(score)) : "", verdict: "error", score: 0 };
    if (failed) return { ...line, error: failed };
    const { out, err } = await run(["replica", sid, score, ...(options.analyze.registersOnly ? ["--registers-only"] : [])], entry, entry.seconds ?? (options.analyze.reconstruct ? DEFAULT_HORIZON_SECONDS : undefined));
    let report: ReplicaReport | undefined;
    try { const parsed = JSON.parse(out); report = parsed.result?.report; if (!report) line.error = parsed.error?.message ?? "no report"; } catch { line.error = (err || out).trim().slice(0, 300); }
    if (report) {
      Object.assign(line, { verdict: report.verdict, score: report.score, audibleSeconds: report.audible.seconds, mean: report.audible.mean,
        top: report.groups.slice(0, 5).map(({ class: kind, voice, instrument, impact, hint }) => ({ class: kind, ...(voice === undefined ? {} : { voice }), ...(instrument === undefined ? {} : { instrument }), impact, hint })) });
    }
    const before = last.get(entry.id);
    if (before) line.change = Math.round((line.score - before.score) * 10) / 10;
    return line;
  };
  await Promise.all(Array.from({ length: Math.min(jobs, entries.length) }, async () => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const line = await judge(entry);
      results.push(line);
      if (ledgerPath) appendFileSync(ledgerPath, `${JSON.stringify(line)}\n`);
      if (!options.json) io.out(`${line.id.padEnd(28)} ${line.verdict.padEnd(12)} ${String(line.score).padStart(5)}${line.change === undefined ? "" : ` (${line.change >= 0 ? "+" : ""}${line.change})`}  ${line.error ?? line.top?.slice(0, 3).map((t) => `${t.class}${t.voice ? ` v${t.voice}` : ""} ${Math.round(100 * t.impact)}%`).join(", ") ?? ""}\n`);
    }
  }));
  const ok = results.every((r) => r.verdict === "identical" || r.verdict === "transparent");
  const totals: Record<string, number> = {};
  for (const r of results) for (const t of r.top ?? []) totals[t.class] = Math.round(1000 * ((totals[t.class] ?? 0) + t.impact / results.length)) / 1000;
  const summary = { tunes: results.length, passed: results.filter((r) => r.verdict === "identical" || r.verdict === "transparent").length,
    meanScore: Math.round((10 * results.reduce((n, r) => n + r.score, 0)) / Math.max(1, results.length)) / 10, errors: results.filter((r) => r.verdict === "error").length, classes: totals };
  if (options.json) io.out(`${JSON.stringify(envelope("replica", ok, { result: { corpus: file, summary, results } }), null, 2)}\n`);
  else io.out(`${summary.passed} of ${summary.tunes} cannot be told apart, mean score ${summary.meanScore}, ${summary.errors} errors\nAudible difference by class: ${Object.entries(totals).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} ${Math.round(100 * n)}%`).join(", ")}\n`);
  return ok ? EXIT_OK : EXIT_FAILED;
}
