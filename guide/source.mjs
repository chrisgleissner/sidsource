// The book's source: reading the chapters and expanding the {{...}} lines. Used by build.mjs and by the tests.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { EXPERIMENTS, experimentText } from "./experiments.mjs";

const HERE = new URL(".", import.meta.url).pathname;
export const REPO = "https://github.com/chrisgleissner/sidsource/blob/main";
export const INDEX_ID = "word-index";

export function chapters() {
  const dir = join(HERE, "src");
  return readdirSync(dir).filter((f) => f.endsWith(".md")).sort().map((file) => ({ file, text: readFileSync(join(dir, file), "utf8") }));
}

export const SCORE_LINE = /^\{\{score (\S+)(?: (\S+))?\}\}$/gm;
export const FIGURE_LINE = /^\{\{figure ([\w-]+): (.+)\}\}$/gm;
const EXPERIMENT_LINE = /^\{\{experiment ([\w-]+)(?: (body|figure))?\}\}$/gm;

export function withExperiments(text, format) {
  return text.replace(EXPERIMENT_LINE, (_, name, mode) => {
    const experiment = Object.hasOwn(EXPERIMENTS, name) && EXPERIMENTS[name];
    if (!experiment) throw new Error(`Unknown guide experiment: ${name}`);
    const figure = `{{figure ${name}: ${experiment.caption}}}`;
    if (mode === "figure") return figure;
    const instruction = experimentText(experiment);
    if (!instruction) throw new Error(`Missing instruction for guide experiment: ${name}`);
    const comparison = `${mode === "body" ? "" : "**One thing to change:** "}${instruction}\n\n${figure}`;
    if (format !== "latex") return comparison;
    return [
      "```{=latex}\n\\par\\noindent\\begin{minipage}{\\linewidth}\\guidefixedtrue\n```",
      comparison,
      "```{=latex}\n\\end{minipage}\\par\n```",
    ].join("\n\n");
  });
}

export function scoresIn(text) {
  return [...text.matchAll(SCORE_LINE)].map((m) => ({ file: m[1], region: m[2] }));
}

export function figuresIn(text) {
  return [...withExperiments(text).matchAll(FIGURE_LINE)].map((m) => ({ name: m[1], caption: m[2] }));
}

/** The lines of a score that the book shows. */
export function shownLines(file, region) {
  const lines = readFileSync(join(HERE, "scores", file), "utf8").trimEnd().split("\n");
  const marker = region === undefined ? /^#\[show$/ : new RegExp(`^#\\[show ${region}$`);
  const start = lines.findIndex((l) => marker.test(l));
  if (start >= 0) {
    const end = lines.indexOf("#]", start);
    if (end < 0) throw new Error(`${file}: region without "#]"`);
    return lines.slice(start + 1, end);
  }
  if (region !== undefined) throw new Error(`${file}: no region ${region}`);
  return lines.slice(lines.findIndex((l) => !l.startsWith("#"))).filter((l) => !/^#(\[show.*|\])$/.test(l));
}

const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const texName = (s) => s.replace(/_/g, "\\_");

/** The 16 envelope times of the chip: decay and release from the table the compiler uses, attack is a third of them. */
export function envelopeTable(releaseMs, format = "html") {
  const time = (ms) => (ms < 1000 ? `${ms} ms` : `${ms / 1000} s`);
  const rows = releaseMs.map((ms, value) => [String(value), time(ms / 3), time(ms)]);
  const head = ["Value", "Attack", "Decay and release"];
  const columns = [rows.slice(0, 8), rows.slice(8)];
  const lines = columns[0].map((left, i) => [...left, ...columns[1][i]]);
  // The depth box of the print edition cannot hold pandoc's longtable.
  if (format === "latex") {
    const tex = lines.map((cells) => `${cells.join(" & ")} \\\\`);
    return ["```{=latex}", "{\\footnotesize\\begin{tabular}{rrr@{\\hspace{12mm}}rrr}\\toprule", `${[...head, ...head].join(" & ")} \\\\ \\midrule`, ...tex, "\\bottomrule\\end{tabular}\\par}", "```"].join("\n");
  }
  return [`| ${[...head, ...head].join(" | ")} |`, `|${"---:|".repeat(6)}`, ...lines.map((cells) => `| ${cells.join(" | ")} |`)].join("\n");
}

/** The names a chapter or appendix is numbered with: 1, 2, ... and A, B, ... */
export function chapterNumbers(sources) {
  let chapter = 0, appendix = 0;
  return sources.map(({ file }) => (file.startsWith("a") ? String.fromCharCode(65 + appendix++) : String(++chapter)));
}

/** Words that are index terms only where the text names the field. */
const CODE_TERMS = new Set(["follow", "jump", "pan", "extends", "detune", "portamento", "trill"]);

/** The terms of the index, each with what finds it in the text. */
export const INDEX_TERMS = Object.fromEntries([
  "arpeggio", "attack", "bend", "chord", "cutoff", "decay", "drum", "echo", "effect", "envelope", "filter", "follow", "frame",
  "game build", "gate", "glide", "grace note", "hard restart", "kit", "layer", "level", "lint", "loop", "noise", "pattern",
  "pulse table", "pulse width", "release", "resonance", "sample", "section", "SID file", "song", "sustain",
  "tempo", "timeline", "tracks", "transpose", "trill", "unison", "vibrato", "wave table", "waveform",
  "gate_off", "portamento", "detune", "pan", "extends", "jump", "kick", "PRG", "MIDI", "GoatTracker",
  "order list", "multispeed", "filter table", "release_start", "call_rate", "sound effect",
].map((term) => [term, CODE_TERMS.has(term) ? new RegExp(`\`${term}\\b`) : new RegExp(`(?<![\\w-])${term}(s|es)?(?![\\w-])`, "i")]));

export const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Gives every heading without one an id, so that the contents and the index can link to it. */
export function withIds(text, file) {
  let fenced = false;
  return text.split("\n").map((line) => {
    if (line.startsWith("```")) fenced = !fenced;
    const heading = !fenced && /^(##) (.*?)(?: \{([^}]*)\})?$/.exec(line);
    if (!heading) return line;
    const [, marks, title, attributes = ""] = heading;
    return attributes.includes("#") ? line : `${marks} ${title} {#${file.slice(0, 2)}-${slug(title)} ${attributes}}`.replace(" }", "}");
  }).join("\n");
}

/**
 * The terms of each part of a chapter: [{ id, title, terms: Map(term -> line number of its first mention) }]. Listings,
 * tables, headings and figures do not count.
 */
export function mentions(text) {
  const parts = [];
  let part, fenced = false;
  text.split("\n").forEach((line, number) => {
    if (line.startsWith("```")) fenced = !fenced;
    const heading = !fenced && /^(#{1,2}) (.*?)(?: \{([^}]*)\})?$/.exec(line);
    if (heading) {
      const id = /#([\w-]+)/.exec(heading[3] ?? "")?.[1];
      if (id) parts.push((part = { id, title: heading[2], terms: new Map() }));
      return;
    }
    if (fenced || !part || /^(\||\{\{|:::|#|\$|\s*$)/.test(line)) return;
    for (const [term, pattern] of Object.entries(INDEX_TERMS)) if (!part.terms.has(term) && pattern.test(line)) part.terms.set(term, number);
  });
  return parts;
}

/** Puts an index entry at the end of the paragraph that first mentions a term. */
function withIndex(text) {
  const lines = text.split("\n");
  const at = new Map();
  for (const { terms } of mentions(text)) {
    for (const [term, number] of terms) {
      let end = number;
      while (end + 1 < lines.length && lines[end + 1].trim() !== "" && !/^(:::|```)/.test(lines[end + 1])) end++;
      at.set(end, [...(at.get(end) ?? []), term]);
    }
  }
  for (const [end, terms] of at) lines[end] += terms.map((term) => `\`\\index{${term.replace(/_/g, "\\_")}}\`{=latex}`).join("");
  return lines.join("\n");
}

/** Larger type for a listing whose lines leave room for it. */
function listingSize(lines) {
  const widest = Math.max(...lines.map((l) => l.length));
  return widest <= 58 ? "\\fontsize{10.4}{13.2}" : widest <= 68 ? "\\fontsize{9.6}{12.2}" : "\\fontsize{8.8}{11.2}";
}

/** One Markdown text for each chapter in one edition ("html" or "latex"). `generated` fills the appendices. */
export function expand(sources, format, { figureDir, table, generated }) {
  const numbers = chapterNumbers(sources);
  return sources.map(({ file: source, text: original }, at) => {
    const chapter = numbers[at];
    let figure = 0, listing = 0;
    let text = withIds(withExperiments(original, format), source);
    if (format === "latex") text = withIndex(text);
    return text
      .replace(/^\{\{([\w-]+-(?:reference|table))\}\}$/gm, (line, name) => (name === "envelope-table" ? line : generated[name][format]))
      .replaceAll("{{repo}}", REPO)
      .replaceAll("{{envelope-table}}", () => table[format])
      .replace(SCORE_LINE, (_, file, region) => {
        const code = shownLines(file, region).join("\n");
        if (format === "latex") {
          return `\`\`\`{=latex}\n\\begin{listingbox}{${texName(file)}}\n\\begin{Verbatim}[fontsize=${listingSize(shownLines(file, region))}\\selectfont]\n${code}\n\\end{Verbatim}\n\\end{listingbox}\n\`\`\``;
        }
        return `\`\`\`{=html}\n<figure class="listing" id="listing-${chapter}-${++listing}" data-score="scores/${file}">\n<figcaption><a href="scores/${file}" download>${file}</a></figcaption>\n<pre><code>${escapeHtml(code)}</code></pre>\n</figure>\n\`\`\``;
      })
      .replace(FIGURE_LINE, (_, name, caption) => {
        figure++;
        // Captions hold at most `code` spans.
        if (format === "latex") {
          const tex = caption.replace(/[_$#&%]/g, "\\$&").replace(/`([^`]*)`/g, "\\texttt{$1}");
          return `\`\`\`{=latex}\n\\begin{guidefigure}\n\\resizebox{\\linewidth}{!}{\\input{${join(figureDir, `${name}.tex`)}}}\n\\captionof{figure}{${tex}}\\label{fig:${name}}\n\\end{guidefigure}\n\`\`\``;
        }
        const html = escapeHtml(caption).replace(/`([^`]*)`/g, "<code>$1</code>");
        return `\`\`\`{=html}\n<figure class="drawing" id="fig-${name}">\n<img src="figures/${name}.svg" alt="${html.replace(/<\/?code>/g, "").replace(/"/g, "&quot;")}">\n<figcaption><strong>Figure ${chapter}.${figure}.</strong> ${html}</figcaption>\n</figure>\n\`\`\``;
      });
  });
}
