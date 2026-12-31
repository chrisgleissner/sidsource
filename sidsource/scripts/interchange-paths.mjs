#!/usr/bin/env node
// Compares, for pairs of tracker formats, the conversion through the score with the one through the translated tracker
// project (doc/design/tracker-project.md): the `musical` status of the native players and the share of item-calls that
// agree. It runs the corpus of the source format, or the given files.
//
//   node sidsource/scripts/interchange-paths.mjs --pair goattracker:cheesecutter [--out part.jsonl] [--shard 0/3] [file...]
//   node sidsource/scripts/interchange-paths.mjs --table part*.jsonl [--list]
//
// `--side score` or `--side project` measures one path only; `--table` joins the records of a case, the later ones first.
// Cases that the output file already has are skipped.
//
// An item is the control byte, attack/decay, sustain/release, frequency or pulse width of a voice, or the cutoff,
// resonance/routing or mode/volume of a SID, at the end of one player call, with the tolerances of `musical`.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { register } from "tsx/esm/api";

register();
const { values, positionals } = parseArgs({
  options: { pair: { type: "string" }, out: { type: "string" }, shard: { type: "string", default: "0/1" }, table: { type: "boolean", default: false }, list: { type: "boolean", default: false }, only: { type: "string" }, side: { type: "string", default: "both" } },
  allowPositionals: true,
});

const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted.length ? (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2 : 0;
};
const percent = (v) => `${(100 * v).toFixed(1)}%`;

function table(all_) {
  const joined = new Map();
  for (const r of all_) joined.set(`${r.pair} ${r.id}`, { ...joined.get(`${r.pair} ${r.id}`), ...r });
  const records = [...joined.values()].filter((r) => r.score && r.project);
  const lines = ["| Pair | Cases | musical PASS score / project | Lost by project | median agreement score / project |", "| --- | --- | --- | --- | --- |"];
  const details = [];
  for (const pair of [...new Set(records.map((r) => r.pair))]) {
    const all = records.filter((r) => r.pair === pair);
    const passes = (side) => all.filter((r) => r[side].musical === "PASS").length;
    const lost = all.filter((r) => r.score.musical === "PASS" && r.project.musical !== "PASS");
    const share = (side) => median(all.map((r) => r[side].share ?? 0));
    lines.push(`| ${pair.replace(":", " to ")} | ${all.length} | ${passes("score")} / ${passes("project")} | ${lost.length} | ${percent(share("score"))} / ${percent(share("project"))} |`);
    if (!values.list) continue;
    for (const r of all) {
      if (r.project.musical === "PASS") continue;
      const p = r.project;
      details.push(`${pair} ${r.id}: score ${r.score.musical} ${percent(r.score.share ?? 0)}, project ${p.musical} ${percent(p.share ?? 0)}${p.path === "project" ? "" : ` (${p.path})`} ${p.error ?? JSON.stringify(p.first ?? "")}`);
    }
  }
  return `${lines.join("\n")}\n${details.join("\n")}`;
}

const read = (file) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
if (values.table) {
  console.log(table(positionals.flatMap(read)));
  process.exit(0);
}

const [source, target] = (values.pair ?? "").split(":");
if (!source || !target) {
  console.error("usage: interchange-paths.mjs --pair <source>:<target> [--out <file>] [file...] | --table <file>...");
  process.exit(2);
}
const { TRANSLATED_PAIRS } = await import("../src/interchange/convert.ts");
const { corpus } = await import("../test/corpus/build.mjs");
const { FORMATS } = await import("../test/corpus/formats.mjs");
const { convertProject, verifyProject } = await import("../test/corpus/convert.mjs");
const { registerShare } = await import("../test/corpus/agreement.mjs");

async function measure(bytes, sids, translated) {
  const key = `${source}>${target}`;
  if (translated) TRANSLATED_PAIRS.add(key); else TRANSLATED_PAIRS.delete(key);
  const converted = await convertProject(bytes, source, target, sids);
  if (converted.error) return { musical: "REFUSED", error: converted.error.message };
  const out = { path: converted.chain.includes("project") ? "project" : "score" };
  try {
    const report = await verifyProject(bytes, source, converted, target);
    const { musical } = report.guarantees;
    out.musical = musical.status;
    const first = musical.firstDivergence;
    if (first) out.first = { call: first.call, voice: first.voice, register: first.register, kind: first.kind, expected: first.expected, observed: first.observed };
    else if (musical.reason) out.first = musical.reason;
    out.share = await registerShare(bytes, source, converted.output, target, report);
  } catch (error) {
    out.musical = "CRASH";
    out.error = String(error?.stack ?? error).slice(0, 600);
  }
  return out;
}

const [shard, shards] = values.shard.split("/").map(Number);
const songs = (positionals.length
  ? positionals.map((file) => ({ id: path.basename(file), bytes: fs.readFileSync(file), spec: { sids: 1 } }))
  // In an order that mixes the categories, so that a run that is stopped has measured something of each.
  : corpus([source]).map((c) => ({ ...c, key: createHash("sha1").update(c.id).digest("hex") })).sort((a, b) => (a.key < b.key ? -1 : 1))).filter((c, i) => i % shards === shard && (!values.only || c.id.includes(values.only)));
const done = new Set(values.out && fs.existsSync(values.out) ? read(values.out).map((r) => r.id) : []);
for (const { id, bytes, spec } of songs) {
  if (done.has(id)) continue;
  const record = { pair: `${source}:${target}`, id };
  if (values.side !== "project") record.score = await measure(bytes, spec.sids, false);
  if (values.side !== "score") record.project = await measure(bytes, spec.sids, true);
  if (values.out) fs.appendFileSync(values.out, `${JSON.stringify(record)}\n`);
  else console.log(JSON.stringify(record));
}
