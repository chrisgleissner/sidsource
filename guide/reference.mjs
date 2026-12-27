// The appendices that are made from the tool and the language reference, so that they cannot drift from them: the
// commands (from `sidwave --help`), the fields of a score (from the tables of the language reference), the built-in
// instruments (from the compiler's library) and the note table (from the compiler's frequency conversion).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { HELP } from "../sidwave/dist/cli.js";
import { midiToHz } from "../sidwave/dist/sidwave.js";
import { hzToSidFrequency } from "../sidwave/dist/sidwaveCompiler.js";
import { MODERN_LIBRARY } from "../sidwave/dist/sidwaveInstrumentLibrary.js";

const ROOT = new URL("..", import.meta.url).pathname;
const BIN = join(ROOT, "sidwave", "bin", "sidwave.js");

export const specText = () => readFileSync(join(ROOT, "sidwave", "data", "sound", "sidwave.md"), "utf8");

/** Text as Markdown shows it: every punctuation mark is literal. */
const literal = (text) => text.replace(/[!-/:-@[-`{-~]/g, "\\$&");

// ---------------------------------------------------------------- commands

/** Commands that have neither an entry in the help text nor a help text of their own. */
const UNDESCRIBED = {
  retarget: "Convert a score to another video standard, SID model or number of SIDs and, with a budget, make it smaller or cheaper.",
  reconstruct: "Recover a score from a SID tune or from a register dump.",
  export: "Write a score or a SID tune in another format. See Moving music between editors.",
  import: "Read a module or a music file of another program and write a score.",
  formats: "List the formats that convert reads and writes, how each is detected and what it loses.",
  info: "Say what kind of file this is and describe it.",
  render: "Render a score or SID file to a WAV file.",
  trace: "Write the SID register writes of a score or SID file.",
};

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

/** The commands of the help text: name, usage lines and description, in the order of the usage block. */
export function commands() {
  const [usageBlock, after] = HELP.split(/\n(?=Commands:\n)/);
  const [commandBlock] = after.split(/\n(?=Options:\n)/);
  const usage = new Map();
  let current;
  for (const line of usageBlock.split("\n").slice(usageBlock.split("\n").indexOf("Usage:") + 1)) {
    const start = /^ {2}sidwave ([a-z][a-z-]*)\b/.exec(line);
    if (start) {
      current = start[1];
      if (!usage.has(current)) usage.set(current, []);
      usage.get(current).push(line.slice(2));
    } else if (/^ {10,}\S/.test(line) && current) usage.get(current).push(`        ${line.trim()}`);
    else current = undefined;
  }
  const described = new Map();
  let name;
  for (const line of commandBlock.split("\n").slice(1)) {
    const entry = /^ {2}([a-z][a-z-]*)( --target game)?(?: {2,}(.*))?$/.exec(line);
    if (entry) {
      name = entry[1];
      described.set(name, [...(described.get(name) ?? []), entry[3] ?? ""]);
    } else if (name && /^ {13}/.test(line)) described.get(name).push(line.trim());
  }
  return [...usage].map(([command, lines]) => {
    let text = described.get(command)?.join(" ").trim();
    if (!text) {
      const own = spawnSync(process.execPath, [BIN, command, "--help"], { encoding: "utf8" }).stdout;
      const first = new RegExp(`^sidwave ${command}: (?!compile SIDWave scores)(.+)`).exec(own);
      text = first ? `${first[1][0].toUpperCase()}${first[1].slice(1).replace(/\.?$/, ".")}` : UNDESCRIBED[command];
    }
    return { command, usage: lines.filter((l) => !/^\s*(sidwave )?GoatTracker:/.test(l)).flatMap((l) => wrap(l)), text };
  });
}

export function commandReference() {
  return commands()
    .map(({ command, usage, text }) => `### sidwave ${command} {.unlisted #cmd-${command}}\n\n\`\`\` sh\n${usage.join("\n")}\n\`\`\`\n\n${literal(text ?? "")}`)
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
  let last;
  for (const { heading, rows } of referenceTables()) {
    const columns = rows[0].split(/(?<!\\)\|/).length - 2;
    // A table with a very long explanation gives it most of the width, so that its row fits on a page.
    const long = rows.some((row) => row.length > 450);
    const widths = long && columns === 4 ? [15, 13, 10, 62] : (WIDTHS[columns] ?? Array(columns).fill(20));
    const rule = `|${widths.map((w) => "-".repeat(w)).join("|")}|`;
    const body = [rows[0], rule, ...rows.slice(2)].map((row) => row.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1"));
    if (heading !== last) out.push(`### ${heading} {.unlisted}`);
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
