#!/usr/bin/env node
// Measures what the conversions between GoatTracker, SID-Wizard, CheeseCutter and SID Factory II keep, over the corpus.
//
//   node sidwave/scripts/interchange-baseline.mjs --shard 0/8 --out part0.jsonl    # measure; an existing file is resumed
//   node sidwave/scripts/interchange-baseline.mjs --table part*.jsonl               # the table as Markdown
//
// Each record also holds the first divergence of `musical` and the source elements that fail `project`, by kind
// (test/corpus/convert.mjs).
// A conversion that fails a check is a measurement, not an error of this script.
import fs from "node:fs";
import { parseArgs } from "node:util";
import { register } from "tsx/esm/api";

register();
const { values, positionals } = parseArgs({
  options: { shard: { type: "string", default: "0/1" }, out: { type: "string" }, table: { type: "boolean", default: false } },
  allowPositionals: true,
});
const { corpus } = await import("../test/corpus/build.mjs");
const { FORMAT_IDS } = await import("../test/corpus/formats.mjs");
const { available } = await import("../test/corpus/checkCase.mjs");

const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);

function table(records) {
  const percent = (n, of) => `${((100 * n) / of).toFixed(0)}%`;
  const share = (rows, name) => ["PASS", "FAIL", "INCONCLUSIVE"].map((status) => percent(rows.filter((r) => r[name] === status).length, rows.length || 1)).join(" / ");
  const lines = [
    "| Direction | Cases | Refused | Crashed | project P/F/I | musical P/F/I | register P/F/I | register level cycle/call/tolerance |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  const directions = FORMAT_IDS.flatMap((a) => FORMAT_IDS.filter((b) => b !== a).map((b) => [a, b])).concat(FORMAT_IDS.map((a) => [a, a]));
  for (const [source, target] of directions) {
    const all = records.filter((r) => r.source === source && r.target === target);
    const measured = all.filter((r) => r.project);
    const levels = ["cycle", "call", "tolerance"].map((level) => percent(measured.filter((r) => r.level === level).length, measured.length || 1)).join(" / ");
    lines.push(`| ${source} to ${target} | ${all.length} | ${all.filter((r) => r.refused).length} | ${all.filter((r) => r.crash).length} | ${share(measured, "project")} | ${share(measured, "musical")} | ${share(measured, "register")} | ${levels} |`);
  }
  return `${lines.join("\n")}\n\n${causes(records, directions)}`;
}

/** Per direction: the most frequent first divergence of `musical` and the element kinds that most often fail `project`. */
function causes(records, directions) {
  const top = (keys) => {
    const counts = new Map();
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key, n]) => `${key} (${n})`).join("; ");
  };
  const first = ({ class: name, shift }) => `${name ?? "lead-in or timing"}${shift === undefined || shift === null ? "" : `, ${Math.abs(shift)} calls ${shift > 0 ? "late" : "early"}`}`;
  const lines = ["| Direction | First divergence of musical (cases) | Failing source elements (cases) |", "| --- | --- | --- |"];
  for (const [source, target] of directions) {
    const all = records.filter((r) => r.source === source && r.target === target);
    lines.push(`| ${source} to ${target} | ${top(all.flatMap((r) => (r.divergence ? [first(r.divergence)] : [])))} | ${top(all.flatMap((r) => Object.keys(r.elements ?? {})))} |`);
  }
  return lines.join("\n");
}

if (values.table) {
  console.log(table(positionals.flatMap(read)));
} else {
  const [shard, shards] = values.shard.split("/").map(Number);
  if (!values.out || !(shard >= 0 && shard < shards)) {
    console.error("usage: interchange-baseline.mjs --shard <i>/<n> --out <file> | --table <file>...");
    process.exit(2);
  }
  const formats = available();
  if (formats.length !== FORMAT_IDS.length) {
    console.error(`interchange-baseline: only the players of ${formats.join(", ") || "no format"} are present`);
    process.exit(2);
  }
  const { measure } = await import("../test/corpus/convert.mjs");
  const done = new Set(read(values.out).map((r) => `${r.id} ${r.source} ${r.target}`));
  const work = corpus().flatMap((c) => FORMAT_IDS.map((target) => ({ ...c, target }))).filter((_, i) => i % shards === shard);
  for (const { id, format: source, target, bytes, spec } of work) {
    if (done.has(`${id} ${source} ${target}`)) continue;
    fs.appendFileSync(values.out, `${JSON.stringify({ id, source, target, ...(await measure(bytes, source, target, spec.sids)) })}\n`);
  }
  console.log(`shard ${values.shard}: ${work.length} measurements`);
}
