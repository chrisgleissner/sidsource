// The appendices that are made from the tool and the language reference, so that they cannot drift from them: the
// commands (from `sidsource --help`), the fields of a score (from the tables of the language reference), the built-in
// instruments (from the compiler's library) and the note table (from the compiler's frequency conversion).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { HELP } from "../sidsource/dist/cli.js";
import { midiToHz } from "../sidsource/dist/sidsource.js";
import { hzToSidFrequency } from "../sidsource/dist/sidSourceCompiler.js";
import { MODERN_LIBRARY } from "../sidsource/dist/sidSourceInstrumentLibrary.js";
import { REPO, slug } from "./source.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const BIN = join(ROOT, "sidsource", "bin", "sidsource.js");

export const specText = () => readFileSync(join(ROOT, "sidsource", "data", "sound", "sidsource.md"), "utf8");

/** Text as Markdown shows it: every punctuation mark is literal. */
const literal = (text) => text.replace(/[!-/:-@[-`{-~]/g, "\\$&");

// ---------------------------------------------------------------- commands

/** Breaks a usage line before an option, so that it fits the page. */
function wrap(line, width = 78) {
  const out = [];
  let rest = line;
  while (rest.length > width) {
    let cut = rest.lastIndexOf(" [", width);
    if (cut < 20) cut = rest.lastIndexOf(" ", width);
    if (cut < 20) cut = rest.lastIndexOf("|", width);
    if (cut < 20) break;
    out.push(rest.slice(0, cut));
    rest = `        ${rest.slice(cut).trimStart()}`;
  }
  out.push(rest);
  return out;
}

/** Read the overview for the command names and each command's help for its usage. */
export function commands() {
  // The list of commands ends at the first empty line; the sentences after it are not commands.
  const from = HELP.indexOf("\nWrite ");
  const listing = HELP.slice(from, HELP.indexOf("\n\n", from));
  const names = listing.trim().split("\n").flatMap((line) =>
    line.replace(/^[A-Z][A-Za-z]+\s{2,}/, "").trim().split(/ {2,}/).filter(Boolean).map((item) => item.split(" ")[0]));
  const start = HELP.split("\n").filter((line) => /^  sidsource /.test(line)).map((line) => line.trim().split(" ")[1]);
  return [...new Set([...start, ...names])].map((command) => {
    const help = spawnSync(process.execPath, [BIN, command, "--help"], { encoding: "utf8" });
    if (help.status !== 0) throw new Error(`Cannot read help for sidsource ${command}`);
    const [first, ...lines] = help.stdout.trim().split("\n");
    const usageStart = lines.findIndex((line) => /^Usage:/.test(line));
    const usageLines = usageStart === -1 ? [first, ...lines] : lines.slice(usageStart + 1);
    const usage = [];
    for (const line of usageLines) {
      if (line.trim().startsWith(`sidsource ${command} `)) usage.push(line.trim());
      else if (usage.length) break;
    }
    const text = first.startsWith(`sidsource ${command}: `)
      ? first.slice(command.length + 10)
      : lines.map((line) => line.trim()).find((line) => /^[A-Z][a-z].*\.$/.test(line)) ?? "";
    return { command, usage: (usage.length ? usage : [`sidsource ${command} --help`]).flatMap((line) => wrap(line)), text };
  });
}

export function commandReference() {
  return commands()
    .map(({ command, usage, text }) => `### sidsource ${command} {.unlisted #cmd-${command}}\n\n\`\`\` sh\n${usage.join("\n")}\n\`\`\`\n\n${literal(text ?? "")}`)
    .join("\n\n");
}

// ---------------------------------------------------------------- score

const SKIPPED = /^(Glossary|How to read|Versions|Authoring|Built-in|Lint|Accepted|Examples?\b|Example:|Playable|Authoring and|Generating|Output formats|SID files with)/;
const WIDTHS = { 2: [28, 72], 3: [22, 28, 50], 4: [18, 20, 14, 48], 5: [16, 18, 12, 18, 36] };

/** Every table of the language reference under its heading. */
export function referenceTables(spec = specText()) {
  const out = [];
  let heading, fenced = false, table = [];
  const flush = () => {
    if (table.length > 2 && heading && !SKIPPED.test(heading)) out.push({ heading, rows: table });
    table = [];
  };
  for (const line of spec.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    if (fenced) continue;
    const title = /^#{2,4} (.*)/.exec(line);
    if (title) { flush(); heading = title[1]; }
    else if (line.startsWith("|")) table.push(line);
    else flush();
  }
  flush();
  return out;
}

export function scoreReference() {
  const out = [];
  const tables = referenceTables();
  const specUrl = `${REPO}/sidsource/data/sound/sidsource.md`;
  const ids = new Map(tables.map(({ heading }) => [`#${slug(heading)}`, `#score-${slug(heading)}`]));
  let last;
  for (const { heading, rows } of tables) {
    const columns = rows[0].split(/(?<!\\)\|/).length - 2;
    // A table with a very long explanation gives it most of the width, so that its row fits on a page.
    const long = rows.some((row) => row.length > 450);
    const widths = long && columns === 4 ? [15, 13, 10, 62] : (WIDTHS[columns] ?? Array(columns).fill(20));
    const rule = `|${widths.map((w) => "-".repeat(w)).join("|")}|`;
    const body = [rows[0], rule, ...rows.slice(2)].map((row) =>
      row.replace(/\]\(([^)]+)\)/g, (_, target) => `](${ids.get(target) ?? new URL(target, specUrl).href})`));
    if (heading !== last) out.push(`### ${heading} {#score-${slug(heading)} .unlisted}`);
    out.push(body.join("\n"));
    last = heading;
  }
  return out.join("\n\n");
}

// ---------------------------------------------------------------- instruments

/** `lib:<name>` to what the language reference says it sounds like. */
export function libraryDescriptions(spec = specText()) {
  const found = new Map();
  for (const [, names, text] of spec.matchAll(/^\| (`lib:[^|]+?) \| (.+?) \|$/gm)) {
    for (const [, name] of names.matchAll(/`lib:(\w+)`/g)) found.set(name, text);
  }
  return found;
}

export function libraryReference() {
  const descriptions = libraryDescriptions();
  const rows = Object.entries(MODERN_LIBRARY).map(([name, i]) => {
    const steps = Array.isArray(i.wavetable) ? String(i.wavetable.length) : "-";
    return `| \`lib:${name}\` | ${i.waveform} | ${i.adsr.join(" ")} | ${steps} | ${descriptions.get(name) ?? ""} |`;
  });
  return ["| Name | Waveform | ADSR | Wave steps | Sound |", `|${[27, 10, 9, 8, 46].map((w) => "-".repeat(w)).join("|")}|`, ...rows].join("\n");
}

// ---------------------------------------------------------------- notes

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** C0 to B7 with the frequency and the register value on PAL and NTSC; null where the register cannot hold it. */
export function noteRows() {
  return Array.from({ length: 96 }, (_, i) => {
    const midi = i + 12;
    const hz = midiToHz(midi);
    const register = (system) => {
      const clock = system === "PAL" ? 985_248 : 1_022_727;
      return Math.round((hz * 2 ** 24) / clock) > 0xffff ? null : hzToSidFrequency(hz, system);
    };
    return { note: `${NAMES[i % 12]}${Math.floor(i / 12)}`, hz, pal: register("PAL"), ntsc: register("NTSC") };
  });
}

export function noteTable(format = "html") {
  const cell = ({ note, hz, pal, ntsc }) => [note, hz.toFixed(2), pal ?? "none", ntsc ?? "none"];
  const rows = noteRows().map(cell);
  const head = ["Note", "Hz", "PAL", "NTSC"];
  if (format === "latex") {
    const third = rows.length / 3;
    const lines = rows.slice(0, third).map((left, i) => [...left, ...rows[third + i], ...rows[2 * third + i]]);
    return ["```{=latex}", "{\\centering\\sffamily\\scriptsize\\setlength{\\tabcolsep}{2.6pt}\\renewcommand{\\arraystretch}{1.1}\\begin{tabular}{lrrr@{\\hspace{6mm}}lrrr@{\\hspace{6mm}}lrrr}\\toprule",
      `${[...head, ...head, ...head].join(" & ")} \\\\ \\midrule`,
      ...lines.map((c) => `${c.join(" & ").replace(/#/g, "\\#")} \\\\`),
      "\\bottomrule\\end{tabular}\\par}", "```"].join("\n");
  }
  const half = rows.length / 2;
  const lines = rows.slice(0, half).map((left, i) => [...left, ...rows[half + i]]);
  return [`| ${[...head, ...head].join(" | ")} |`, `|---|${"---:|".repeat(3)}---|${"---:|".repeat(3)}`, ...lines.map((c) => `| ${c.join(" | ")} |`)].join("\n");
}
