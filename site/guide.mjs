// The web edition of the User's Guide as a part of the page: dist/guide/. Built by guide/build.mjs without LaTeX, then
// given the page's header, the play buttons and, when `npm run guide` has made it, the PDF.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSidSource } from "../sidsource/dist/sidsource.js";
import { compileSidSourceToPrg, compileSidSourceToSid } from "../sidsource/dist/sidSourceCompiler.js";
import { characterSet, writeWoff2 } from "../guide/web/fonts.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const PDF = "sidsource-users-guide.pdf";

/** The button label for a listing backed by a complete, playable score. */
export function listingPlayback(source, shown) {
  try {
    const doc = parseSidSource(source);
    compileSidSourceToSid(doc, compileSidSourceToPrg(doc).prg);
  } catch {
    return undefined;
  }
  const content = (text) => text.replace(/^(?:#[^\n]*\n)*/, "")
    .replace(/^#(?:\[show(?: .*)?|\])\r?\n/gm, "").trimEnd();
  return content(source) === content(shown) ? "Play" : "Play the whole tune";
}

const unescape = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const header = `<a class="skip" href="#guide-text">Skip to the text</a>
<header class="site-top"><div>
  <a class="mark" href="../"><span class="bars" aria-hidden="true"><i></i><i></i><i></i></span>SIDSource</a>
  <nav aria-label="Site"><a href="index.html">User's Guide</a><a href="../#first-tune">First tune</a><a href="https://github.com/chrisgleissner/sidsource">GitHub</a></nav>
</div></header>
<span id="guide-text"></span>
`;

/** Builds site/dist/guide in `out` and says whether the PDF is there. */
export async function buildGuide(out) {
  const built = spawnSync(process.execPath, [join(root, "guide", "build.mjs"), "--web"], { stdio: ["ignore", "ignore", "inherit"] });
  if (built.status !== 0) throw new Error("The web edition of the guide did not build (it needs pandoc 3).");
  const target = join(out, "guide");
  cpSync(join(root, "guide", "out", "web"), target, { recursive: true, filter: (file) => !file.endsWith(".ttf") });
  cpSync(join(root, "site", "src", "guide-site.css"), join(target, "site.css"));
  const siteFonts = join(root, "site", "fonts");
  const guideFonts = join(target, "fonts");
  await writeWoff2(join(siteFonts, "fraunces-latin-600-normal.woff2"), join(guideFonts, "guide-mark.woff2"),
    characterSet("SIDSource"), "SIDSource Guide Mark");
  cpSync(join(siteFonts, "LICENSE-fraunces"), join(guideFonts, "LICENSE-fraunces"));
  const pdf = join(root, "guide", "out", PDF);
  const hasPdf = existsSync(pdf);
  if (hasPdf) cpSync(pdf, join(target, PDF));

  let playable = 0;
  for (const file of readdirSync(target).filter((f) => f.endsWith(".html"))) {
    let html = readFileSync(join(target, file), "utf8");
    const put = (marker, text, after = false) => {
      if (!html.includes(marker)) throw new Error(`${file}: no ${marker}`);
      html = html.replace(marker, () => (after ? marker + text : text + marker));
    };
    html = html.replace(/(<figure class="listing"[^>]* data-score="(scores\/[^"]+)"[^>]*)(>[\s\S]*?<pre><code>([\s\S]*?)<\/code><\/pre>)/g, (all, open, score, rest, code) => {
      const path = join(target, score);
      const label = existsSync(path) && listingPlayback(readFileSync(path, "utf8"), unescape(code));
      if (!label) return all;
      playable++;
      return `${open} data-play="${label}"${rest}`;
    });
    put("<head>", `\n  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'">\n  <meta name="referrer" content="no-referrer">\n  <link rel="icon" href="../assets/icon.svg" type="image/svg+xml">`, true);
    put("</head>", `  <link rel="stylesheet" href="site.css">\n  <script type="module" src="../guide-play.js"></script>\n`);
    put("<body>", `\n${header}`, true);
    if (file === "index.html" && hasPdf) put('<div class="contents">', `<p class="pdf"><a href="${PDF}">PDF</a></p>\n`);
    put("</body>", `<footer class="site-foot"><a href="../">SIDSource</a> · <a href="index.html">Contents</a>${hasPdf ? ` · <a href="${PDF}">PDF</a>` : ""}</footer>\n`);
    writeFileSync(join(target, file), html);
  }
  return { hasPdf, playable };
}
