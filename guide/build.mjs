// Builds the SIDWave User's Guide: one Markdown source, a print edition (PDF, LuaLaTeX) and a web edition (plain HTML
// that works below any path).
//
//   npm run guide              both editions, into guide/out/
//   npm run guide -- --web     the web edition only (needs pandoc)
//
// Needs a built workspace (npm run build), pandoc 3, and for the PDF lualatex (guide/install-deps.sh).
//
// The source may use, each on its own line:
//   {{score <file> [region]}}      a listing of guide/scores/<file>: the region between "#[show [region]" and "#]",
//                                  or the whole file without its leading comment lines
//   {{figure <name>: <caption>}}   a figure drawn by figures.mjs
//   {{envelope-table}}             the envelope times, from the same table the compiler uses
// and {{repo}} anywhere, the repository's web address.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { chapters, envelopeTable, expand, figuresIn } from "./source.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const OUT = join(HERE, "out");
const PDF = join(OUT, "sidwave-users-guide.pdf");
const WEB = join(OUT, "web");
const TITLE = "SIDWave User's Guide";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 1 << 26, ...options });
  if (result.error) throw new Error(`${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} failed (${result.status}):\n${result.stderr || result.stdout.slice(-4000)}`);
  return result.stdout;
}

const pandoc = process.env.PANDOC ?? (existsSync(join(HERE, "latex", "bin", "pandoc")) ? join(HERE, "latex", "bin", "pandoc") : "pandoc");
const version = JSON.parse(readFileSync(join(HERE, "..", "sidwave", "package.json"), "utf8")).version;
const webOnly = process.argv.includes("--web");

const sources = chapters();
const figureList = sources.flatMap((s) => figuresIn(s.text));
const figures = await import(pathToFileURL(join(HERE, "figures.mjs")).href);
const figureDir = join(OUT, "figures");
await figures.writeFigures(figureList.map((f) => f.name), figureDir, Object.fromEntries(figureList.map((f) => [f.name, f.caption])));
const { RELEASE_MS } = await import("../sidwave/dist/sidwaveLint.js");
const table = { html: envelopeTable(RELEASE_MS, "html"), latex: envelopeTable(RELEASE_MS, "latex") };

function pandocRun(markdown, args) {
  return run(pandoc, ["--from", "markdown-implicit_figures", "--lua-filter", join(HERE, "filter.lua"), ...args], { input: markdown });
}

// ---------------------------------------------------------------- web

mkdirSync(join(WEB, "fonts"), { recursive: true });
cpSync(join(HERE, "latex", "fonts"), join(WEB, "fonts"), { recursive: true });
cpSync(join(HERE, "scores"), join(WEB, "scores"), { recursive: true });
cpSync(figureDir, join(WEB, "figures"), { recursive: true, filter: (from) => !from.endsWith(".tex") });
cpSync(join(HERE, "web", "guide.css"), join(WEB, "guide.css"));
const web = expand(sources, "html", { figureDir, table });
writeFileSync(join(WEB, "index.html"), pandocRun(web, [
  "--to", "html5", "--standalone", "--toc", "--toc-depth=2", "--number-sections", "--section-divs", "--no-highlight",
  "--metadata", `title=${TITLE}`, "--metadata", `subtitle=Version ${version}`, "--metadata", "lang=en", "--css", "guide.css",
  "--variable", "document-css=false",
]));
console.log(`web edition: ${join(WEB, "index.html")}`);

// ---------------------------------------------------------------- print

if (!webOnly) {
  const work = join(OUT, "latex");
  mkdirSync(work, { recursive: true });
  const body = pandocRun(expand(sources, "latex", { figureDir, table }), ["--to", "latex", "--top-level-division=chapter", "--no-highlight"]);
  const preamble = readFileSync(join(HERE, "latex", "preamble.tex"), "utf8").replaceAll("%%FONTDIR%%", join(HERE, "latex", "fonts"));
  const tex = `\\documentclass[11pt,twoside,openany]{memoir}
${preamble}
\\hypersetup{pdftitle={${TITLE}},pdfauthor={SIDWave}}
\\begin{document}
\\begin{titlingpage}
\\vspace*{22mm}
{\\sffamily\\bfseries\\fontsize{52}{56}\\selectfont SIDWave\\par}
\\vspace{4mm}{\\sffamily\\fontsize{24}{30}\\selectfont User's Guide\\par}
\\vspace{9mm}\\noindent{\\color[HTML]{1F6FA5}\\rule{45mm}{5pt}}{\\color[HTML]{BD5F14}\\rule{45mm}{5pt}}{\\color[HTML]{8A3D78}\\rule{45mm}{5pt}}\\par
\\vspace{9mm}{\\sffamily\\large\\color{muted} Music for the three voices of the SID, written as text\\par}
\\vfill
{\\sffamily\\color{muted} For SIDWave ${version}\\par}
\\end{titlingpage}
\\tableofcontents*
${body}
\\end{document}
`;
  writeFileSync(join(work, "guide.tex"), tex);
  // Three passes: the contents page and the page references settle.
  for (let pass = 0; pass < 3; pass++) {
    run("lualatex", ["-interaction=nonstopmode", "-halt-on-error", "guide.tex"], { cwd: work });
  }
  cpSync(join(work, "guide.pdf"), PDF);
  const log = readFileSync(join(work, "guide.log"), "utf8");
  for (const line of log.match(/^(Overfull \\hbox.*|Missing character.*|LaTeX Warning: Reference.*)$/gm) ?? []) console.warn(line);
  console.log(`print edition: ${PDF}`);
}
