// Builds the SIDSource User's Guide: one Markdown source, a print edition (PDF, LuaLaTeX) and a web edition (plain HTML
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
//   {{experiment <name> [body|figure]}}   an instruction and comparison from experiments.mjs
//   {{envelope-table}}             the envelope times, from the same table the compiler uses
//   {{command-reference}}, {{score-reference}}, {{instrument-reference}}, {{note-table}}
//                                  the generated appendices (reference.mjs)
// and {{repo}} anywhere, the repository's web address.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

import { INDEX_ID, chapterNumbers, chapters, envelopeTable, expand, figuresIn, mentions, withIds } from "./source.mjs";
import { buildGuideFonts } from "./web/fonts.mjs";

const HERE = new URL(".", import.meta.url).pathname;
const OUT = join(HERE, "out");
const PDF = join(OUT, "sidsource-users-guide.pdf");
const WEB = join(OUT, "web");
const TITLE = "SIDSource User's Guide";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 1 << 26, ...options });
  if (result.error) throw new Error(`${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} failed (${result.status}):\n${result.stderr || result.stdout.slice(-4000)}`);
  return result.stdout;
}

const pandoc = process.env.PANDOC ?? (existsSync(join(HERE, "latex", "bin", "pandoc")) ? join(HERE, "latex", "bin", "pandoc") : "pandoc");
const version = JSON.parse(readFileSync(join(HERE, "..", "sidsource", "package.json"), "utf8")).version;
const webOnly = process.argv.includes("--web");

const sources = chapters();
const figureList = sources.flatMap((s) => figuresIn(s.text));
const figureModule = pathToFileURL(join(HERE, "figures.mjs"));
const figures = await import(figureModule.href);
const figureDir = join(OUT, "figures");
// Rendering and tracing are CPU-bound. Each worker writes a distinct set of figures.
const workerCount = Math.min(availableParallelism(), 4);
const batches = Array.from({ length: workerCount }, () => []);
// The longer recovery and instrument-library renders are near the end of the book.
figureList.toReversed().forEach((figure, i) => batches[i % workerCount].push(figure));
const drawings = Promise.all(batches.map((batch) => new Promise((resolve, reject) => {
  const worker = new Worker(figureModule, { workerData: { guideFigures: batch, figureDir } });
  worker.once("error", reject);
  worker.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`Guide figure worker exited with status ${code}`)));
})));
const [, cover, { RELEASE_MS }, generated] = await Promise.all([
  drawings,
  figures.coverFigure(),
  import("../sidsource/dist/sidSourceLint.js"),
  import("./reference.mjs").then((reference) => {
    const both = (text) => ({ html: text, latex: text });
    return {
      "command-reference": both(reference.commandReference()),
      "score-reference": both(reference.scoreReference()),
      "instrument-reference": both(reference.libraryReference()),
      "note-table": { html: reference.noteTable("html"), latex: reference.noteTable("latex") },
    };
  }),
]);
writeFileSync(join(figureDir, "cover.svg"), cover.svg("Three voices of Lantern Road"));
writeFileSync(join(figureDir, "cover.tex"), cover.tikz());
const table = { html: envelopeTable(RELEASE_MS, "html"), latex: envelopeTable(RELEASE_MS, "latex") };
const numbers = chapterNumbers(sources);

function pandocRun(markdown, args) {
  return run(pandoc, ["--from", "markdown-implicit_figures", "--lua-filter", join(HERE, "filter.lua"), ...args], { input: markdown });
}

// ---------------------------------------------------------------- web
// One page for each chapter and appendix, a contents page and an index, all with relative links.

cpSync(join(HERE, "scores"), join(WEB, "scores"), { recursive: true });
cpSync(figureDir, join(WEB, "figures"), { recursive: true, filter: (from) => !from.endsWith(".tex") });
cpSync(join(HERE, "web", "guide.css"), join(WEB, "guide.css"));

const parts = sources.map(({ file, text }, at) => {
  const headings = [...withIds(text, file).matchAll(/^(#{1,2}) (.*?) \{([^}]*)\}$/gm)];
  const [first, ...rest] = headings;
  return {
    number: numbers[at],
    file: `${file.replace(/\.md$/, "")}.html`,
    title: first[2],
    id: /#([\w-]+)/.exec(first[3])[1],
    sections: rest.filter((h) => !/unlisted/.test(h[3])).map((h) => ({ title: h[2], id: /#([\w-]+)/.exec(h[3])[1] })),
    ids: headings.map((h) => /#([\w-]+)/.exec(h[3])[1]),
  };
});
parts.push({ number: "", file: `${INDEX_ID}.html`, title: "Index", id: INDEX_ID, sections: [], ids: [INDEX_ID] });
const pageOf = new Map(parts.flatMap((p) => p.ids.map((id) => [id, p.file])));
for (const [at, { text }] of sources.entries()) {
  for (const [, name] of text.matchAll(/^\{\{([\w-]+-reference)\}\}$/gm)) {
    for (const [, id] of generated[name].html.matchAll(/^### .* \{[^}]*#([\w-]+)/gm)) pageOf.set(id, parts[at].file);
  }
}
const anchor = (id) => `${pageOf.get(id)}#${id}`;

/** Links to headings on another page name that page. */
const acrossPages = (markdown) => markdown.replace(/\]\(#([\w-]+)\)/g, (all, id) => (pageOf.has(id) ? `](${anchor(id)})` : all));
const HUES = ["#2a6f97", "#1f7a6d", "#6d597a", "#8a6a3b", "#40655e", "#9c4722"];
const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const pages = [];

function page(part, markdown, extra = {}) {
  const at = parts.indexOf(part);
  const link = (other, rel, text) => (other ? `<a rel="${rel}" href="${other.file}">${text}: ${escape(other.title)}</a>` : "<span></span>");
  const nav = at < 0 ? "" : `<nav class="pager"><a href="index.html">Contents</a>${link(parts[at - 1], "prev", "Previous")}${link(parts[at + 1], "next", "Next")}</nav>\n`;
  const before = join(OUT, "before.html"), after = join(OUT, "after.html");
  // The hue of the chapter, as in print.
  const hue = /^\d+$/.test(part?.number ?? "") ? HUES[(Number(part.number) - 1) % HUES.length] : part?.number ? HUES.at(-1) : HUES[0];
  writeFileSync(before, `<style>:root { --accent: ${hue}; }</style>\n${nav}`);
  writeFileSync(after, nav);
  const html = pandocRun(markdown, [
    "--to", "html5", "--standalone", "--section-divs", "--no-highlight", "--metadata", "lang=en", "--css", "guide.css",
    "--metadata", `pagetitle=${extra.title ?? `${part.title} - ${TITLE}`}`, "--variable", "document-css=false",
    "--include-before-body", before, "--include-after-body", after,
  ]);
  pages.push(html);
  writeFileSync(join(WEB, extra.file ?? part.file), html);
}

const expanded = expand(sources, "html", { figureDir, table, generated });
expanded.forEach((markdown, at) => {
  const part = parts[at];
  const word = /^[A-Z]$/.test(part.number) ? "Appendix " : "";
  const numbered = markdown.replace(/^# /m, `# [${word}${part.number}]{.number} `);
  page(part, acrossPages(numbered));
});

const contents = parts.map((p) => {
  const sections = p.sections.map((s) => `    - [${s.title}](${anchor(s.id)})`).join("\n");
  return `- [${p.number ? `${p.number}  ` : ""}${p.title}](${p.file})\n${sections}`;
}).join("\n");
page(undefined, `::: {.cover}\n# ${TITLE} {.title}\n\nSheet music for the SID, as text. For SIDSource ${version}.\n\n![Eight seconds of Lantern Road, each of its three voices in its colour.](figures/cover.svg)\n:::\n\n::: {.contents}\n${contents}\n:::\n`, { file: "index.html", title: TITLE });

const entries = new Map();
for (const [at, { file, text }] of sources.entries()) {
  for (const { id, title, terms } of mentions(withIds(text, file))) {
    for (const term of terms.keys()) entries.set(term, [...(entries.get(term) ?? []), `[${parts[at].number} ${title}](${anchor(id)})`]);
  }
}
const index = [...entries].sort(([a], [b]) => a.localeCompare(b, "en", { sensitivity: "base" })).map(([term, links]) => `${term}\n:   ${links.join(", ")}`).join("\n\n");
page(parts.at(-1), `# Index {#${INDEX_ID}}\n\n${index}\n`);
await buildGuideFonts(pages, join(HERE, "latex", "fonts"), join(WEB, "fonts"));
console.log(`web edition: ${join(WEB, "index.html")}`);

// ---------------------------------------------------------------- print

if (!webOnly) {
  const work = join(OUT, "latex");
  mkdirSync(work, { recursive: true });
  // The appendices are numbered A, B, ...
  const appendix = "```{=latex}\n\\appendix\\guideappendixtrue\\renewcommand{\\chapterword}{APPENDIX}\n```\n\n";
  const markdown = expand(sources, "latex", { figureDir, table, generated });
  markdown.splice(numbers.indexOf("A"), 0, appendix);
  const body = pandocRun(markdown.join("\n\n"), ["--to", "latex", "--top-level-division=chapter", "--no-highlight"]);
  const preamble = readFileSync(join(HERE, "latex", "preamble.tex"), "utf8").replaceAll("%%FONTDIR%%", join(HERE, "latex", "fonts"));
  const tex = `\\documentclass[11pt,twoside,openany]{memoir}
${preamble}
\\hypersetup{pdftitle={${TITLE}},pdfauthor={SIDSource}}
\\begin{document}
\\begin{titlingpage}
\\vspace*{12mm}
{\\sffamily\\bfseries\\fontsize{52}{56}\\selectfont SIDSource\\par}
\\vspace{4mm}{\\sffamily\\fontsize{24}{30}\\selectfont User's Guide\\par}
\\vspace{5mm}{\\sffamily\\large\\color{muted} Sheet music for the SID, as text\\par}
\\vfill
\\noindent\\resizebox{\\linewidth}{!}{\\input{${join(figureDir, "cover.tex")}}}\\par
\\vfill
{\\sffamily\\color{muted} For SIDSource ${version}\\par}
\\end{titlingpage}
\\tableofcontents*
${body}
\\renewcommand{\\preindexhook}{\\phantomsection\\label{${INDEX_ID}}}
\\printindex
\\end{document}
`;
  writeFileSync(join(work, "guide.tex"), tex);
  // Three passes: the contents page and the page references settle.
  const latex = () => run("lualatex", ["-interaction=nonstopmode", "-halt-on-error", "guide.tex"], { cwd: work });
  latex();
  run("makeindex", ["guide"], { cwd: work });
  latex();
  run("makeindex", ["guide"], { cwd: work });
  latex();
  cpSync(join(work, "guide.pdf"), PDF);
  const log = readFileSync(join(work, "guide.log"), "utf8");
  for (const line of log.match(/^(Overfull \\hbox.*|Missing character.*|LaTeX Warning: Reference.*)$/gm) ?? []) console.warn(line);
  console.log(`print edition: ${PDF}`);
}
