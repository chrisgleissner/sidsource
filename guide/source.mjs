// The book's source: reading the chapters and expanding the {{...}} lines. Used by build.mjs and by the tests.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const HERE = new URL(".", import.meta.url).pathname;
export const REPO = "https://github.com/chrisgleissner/sidwave/blob/main";

export function chapters() {
  const dir = join(HERE, "src");
  return readdirSync(dir).filter((f) => f.endsWith(".md")).sort().map((file) => ({ file, text: readFileSync(join(dir, file), "utf8") }));
}

export const SCORE_LINE = /^\{\{score (\S+)(?: (\S+))?\}\}$/gm;
export const FIGURE_LINE = /^\{\{figure ([\w-]+): (.+)\}\}$/gm;

export function scoresIn(text) {
  return [...text.matchAll(SCORE_LINE)].map((m) => ({ file: m[1], region: m[2] }));
}

export function figuresIn(text) {
  return [...text.matchAll(FIGURE_LINE)].map((m) => ({ name: m[1], caption: m[2] }));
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

/** One Markdown text for one edition ("html" or "latex"). */
export function expand(sources, format, { figureDir, table }) {
  let chapter = 0;
  return sources.map(({ text }) => {
    chapter++;
    let figure = 0, listing = 0;
    return text
      .replaceAll("{{repo}}", REPO)
      .replaceAll("{{envelope-table}}", () => table[format])
      .replace(SCORE_LINE, (_, file, region) => {
        const code = shownLines(file, region).join("\n");
        if (format === "latex") {
          return `\`\`\`{=latex}\n\\begin{listingbox}{${texName(file)}}\n\\begin{Verbatim}\n${code}\n\\end{Verbatim}\n\\end{listingbox}\n\`\`\``;
        }
        return `\`\`\`{=html}\n<figure class="listing" id="listing-${chapter}-${++listing}" data-score="scores/${file}">\n<figcaption><a href="scores/${file}" download>${file}</a></figcaption>\n<pre><code>${escapeHtml(code)}</code></pre>\n</figure>\n\`\`\``;
      })
      .replace(FIGURE_LINE, (_, name, caption) => {
        figure++;
        // Captions hold at most `code` spans.
        if (format === "latex") {
          const tex = caption.replace(/_/g, "\\_").replace(/`([^`]*)`/g, "\\texttt{$1}");
          return `\`\`\`{=latex}\n\\begin{guidefigure}\n\\resizebox{\\linewidth}{!}{\\input{${join(figureDir, `${name}.tex`)}}}\n\\captionof{figure}{${tex}}\\label{fig:${name}}\n\\end{guidefigure}\n\`\`\``;
        }
        const html = escapeHtml(caption).replace(/`([^`]*)`/g, "<code>$1</code>");
        return `\`\`\`{=html}\n<figure class="drawing" id="fig-${name}">\n<img src="figures/${name}.svg" alt="${html.replace(/<\/?code>/g, "").replace(/"/g, "&quot;")}">\n<figcaption><strong>Figure ${chapter}.${figure}.</strong> ${html}</figcaption>\n</figure>\n\`\`\``;
      });
  }).join("\n\n");
}
