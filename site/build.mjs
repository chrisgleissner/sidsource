// Builds the page into site/dist from the compiler in this repository: `npm run build:site`.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSidwave } from "../sidwave/dist/sidwave.js";
import { arrangeSidwave, compileSidwaveToPrg, compileSidwaveToSid } from "../sidwave/dist/sidwaveCompiler.js";
import { buildup } from "./buildup.mjs";
import { fingerprint } from "./fingerprint.mjs";
import { accept, beside, exportButtons, flow } from "./formats.mjs";
import { EXPORT, LABELS, OPEN } from "./offered.mjs";
import { convert } from "../sidwave/dist/interchange/convert.js";
import { buildGuide } from "./guide.mjs";
import { scoreMap } from "./src/score-map.js";
import { HEADLINE, SONGS } from "./songs.mjs";

const site = dirname(fileURLToPath(import.meta.url));
const root = dirname(site);
const out = join(site, "dist");
const require = createRequire(import.meta.url);
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "songs"), { recursive: true });

const options = {
  outdir: out, bundle: true, format: "esm", platform: "browser", target: "es2022",
  minify: true, legalComments: "eof", logLevel: "warning",
};
await build({ ...options, entryPoints: ["app.js", "render.worker.js", "worklet.js"].map((f) => join(site, "src", f)) });
// At the root, beside the workers it starts, and not in guide/.
await build({ ...options, entryPoints: { "guide-play": join(site, "src/guide.js") } });
// The converters register three formats by reading a directory, which a browser cannot: the bundle names them.
const EXTRA = { sidwizard: "SID_WIZARD", cheesecutter: "CHEESECUTTER", sf2: "SID_FACTORY_II" };
const registry = {
  name: "registry",
  setup(bundle) {
    bundle.onLoad({ filter: /[\\/]interchange[\\/]registry\.js$/ }, ({ path }) => {
      const source = readFileSync(path, "utf8");
      const contents = source.replace("await loadExtraFormats()", `[${Object.values(EXTRA).join(", ")}]`);
      if (contents === source) throw new Error("the format registry has changed: the page cannot name its formats");
      const imports = Object.entries(EXTRA).map(([file, name]) => `import { ${name} } from "./formats/${file}.js";`);
      return { contents: `${imports.join("\n")}\n${contents}`, loader: "js" };
    });
  },
};
const shim = (name) => join(site, "shim", `${name}.js`);
await build({
  ...options,
  entryPoints: [join(site, "src/compiler.worker.js")],
  // The converters are a chunk of their own, loaded at the first file.
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  plugins: [registry],
  alias: {
    "node:buffer": "buffer", "node:path": shim("path"), "node:crypto": shim("crypto"), "node:zlib": shim("zlib"),
    "node:fs": shim("fs"), "node:perf_hooks": shim("perf_hooks"), "node:url": shim("url"), "node:module": shim("module"),
  },
  inject: [shim("inject")],
  nodePaths: [join(root, "node_modules")],
});

cpSync(join(site, "src/style.css"), join(out, "style.css"));
cpSync(join(site, "fonts"), join(out, "fonts"), { recursive: true });
cpSync(join(site, "assets"), join(out, "assets"), { recursive: true });

// The engine as published, with its licence, notices and complete source (GPL-2.0-or-later).
const engine = dirname(require.resolve("libsidplayfp-wasm/package.json"));
for (const file of [
  "index.js", "libsidplayfp.js", "libsidplayfp.wasm", "player.js", "songlengths.js", "upstream-versions.js",
  "sidlite/libsidplayfp.js", "sidlite/libsidplayfp.wasm",
  "LICENSE", "THIRD-PARTY-NOTICES.md", "MODIFICATIONS.md", "UPSTREAM.json", "complete-source.tar.gz",
]) cpSync(join(engine, "dist", file), join(out, "engine", file));

const notice = (name, path) => `\n\n==== ${name} ====\n\n${readFileSync(path, "utf8").trim()}`;
const packageFile = (name, file) => join(root, "node_modules", name, file);
writeFileSync(join(out, "THIRD-PARTY.txt"), [
  "Software and fonts on this page, with their licences.\n",
  "SIDWave: https://github.com/chrisgleissner/sidwave (source of this page and of its compiler).",
  notice("SIDWave", join(root, "sidwave/LICENSE")),
  notice("SIDWave Player Exception", join(root, "sidwave/LICENSE-EXCEPTION.md")),
  notice("6502-toolkit", join(root, "6502-toolkit/LICENSE")),
  notice("yaml", packageFile("yaml", "LICENSE")),
  notice("buffer", packageFile("buffer", "LICENSE")),
  notice("base64-js", packageFile("base64-js", "LICENSE")),
  notice("ieee754", packageFile("ieee754", "LICENSE")),
  notice("fflate", packageFile("fflate", "LICENSE")),
  notice("Fraunces", join(site, "fonts/LICENSE-fraunces")),
  notice("Atkinson Hyperlegible", join(site, "fonts/LICENSE-atkinson-hyperlegible")),
  notice("IBM Plex Mono", join(site, "fonts/LICENSE-ibm-plex-mono")),
  "\n",
].join("\n"));

// ---- the example songs, compiled once, so that listening and downloading need no compiler ----
const html = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const example = (name) => readFileSync(join(root, "sidwave/data/sound/examples", `${name}.yaml`), "utf8");

/** Compiles `source` to songs/<key>.sid and what the player and the score view need to know about it. */
function compile(key, source) {
  const doc = parseSidwave(source);
  const result = compileSidwaveToPrg(doc);
  const { sid } = compileSidwaveToSid(doc, result.prg);
  const meta = {
    title: doc.song.title,
    duration: result.durationSeconds,
    loops: !doc.end,
    loopSeconds: result.loopTo === undefined ? 0 : result.loopTo / result.framesPerSecond,
    sids: doc.sids.length,
    cycles: result.worstCaseCyclesPerCall,
    calls: Math.round(result.framesPerSecond / 50.12),
    map: scoreMap(doc, arrangeSidwave(doc)),
  };
  writeFileSync(join(out, "songs", `${key}.sid`), sid);
  writeFileSync(join(out, "songs", `${key}.json`), JSON.stringify(meta));
  return { meta, result, sid };
}

// The first view starts in the middle of the headline song. The page gets that order as a tune of its own, so that it
// sounds at once: starting a tune in its middle means rendering everything before it first.
const opening = example(HEADLINE.name);
const reordered = opening.replace(/^timeline: \[(.*)\]$/m, (line, sections) => {
  const order = sections.split(", ");
  const from = order.indexOf(`"${HEADLINE.opensWith}"`);
  return from < 0 ? line : `timeline: [${[...order.slice(from), ...order.slice(0, from)].join(", ")}]`;
});
if (reordered === opening) throw new Error(`${HEADLINE.name} has no section ${HEADLINE.opensWith} to start at in a one-line timeline`);
const headline = compile("hero", reordered).meta.title;

const songs = [];
for (const { name, listen = true } of SONGS) {
  const source = example(name);
  const { meta, result, sid } = compile(name, source);
  writeFileSync(join(out, "songs", `${name}.prg`), result.prg);
  writeFileSync(join(out, "songs", `${name}.yaml`), source);
  if (listen) writeFileSync(join(out, "songs", `${name}.svg`), await fingerprint(sid, result.durationSeconds));
  const turbo = result.requiresTurbo;
  songs.push({ ...meta, name, listen, turbo });
}

const row = (song) => `    <li>
      ${song.listen ? `<button type="button" class="listen" data-listen="${song.name}" aria-label="Play ${html(song.title)}">Play</button>` : "<span></span>"}
      <div class="title"><h3>${html(song.title)}</h3>${song.turbo ? '<p class="facts">Needs a faster CPU</p>' : ""}</div>
      ${song.listen ? `<img class="print" src="songs/${song.name}.svg" loading="lazy" width="600" height="72" alt="Loudness of the three voices${song.sids > 1 ? " of the first SID" : ""} over the length of ${html(song.title)}">` : `<span class="print"></span>`}
      <p class="get"><a href="songs/${song.name}.prg" download aria-label="${html(song.title)}, PRG">.prg</a><a href="songs/${song.name}.sid" download aria-label="${html(song.title)}, SID">.sid</a><a href="songs/${song.name}.yaml" download aria-label="${html(song.title)}, score">score</a></p>
    </li>`;
const FIRST = 5;
const list = (part) => `  <ul class="songs">\n${part.map(row).join("\n")}\n  </ul>`;
const songsHtml = `${list(songs.slice(0, FIRST))}\n  <details>\n    <summary>Show all ${songs.length} songs</summary>\n${list(songs.slice(FIRST))}\n  </details>`;

// ---- the score of the headline song, and the eight bars of it that are built up in five steps ----
const whole = compile(HEADLINE.name, example(HEADLINE.name));
const steps = buildup(example(HEADLINE.name)).map(({ name, line, source }, i) => {
  compile(`step${i + 1}`, source);
  return { name, line, source };
});
// The file behind "Try with an example": the headline song, written by the package's own exporter.
const sample = EXPORT.find((id) => OPEN.includes(id));
if (sample) {
  const { output } = await convert(Buffer.from(example(HEADLINE.name)), { from: "sidwave", to: sample });
  writeFileSync(join(out, "songs", `example${LABELS[sample].extension}`), output);
}
const stepsHtml = `  <ol class="build" id="build" aria-label="Eight bars, built up">${steps.map(({ name, line }, i) =>
  `<li><button type="button" data-step="${i + 1}" aria-pressed="false"><b>${i + 1} ${html(name)}</b><span>${html(line)}</span></button></li>`).join("")}</ol>`;
writeFileSync(join(out, "score.json"), JSON.stringify({ title: whole.meta.title, source: example(HEADLINE.name), steps }));
const count = (n) => n.toLocaleString("en-US");
const FACTS = [
  ["PRG size", `${count(whole.result.prg.length)} bytes`],
  ["Player calls", `${Math.round(whole.result.framesPerSecond)} a second`],
  ["Peak raster lines", `${Math.ceil((whole.meta.cycles * whole.meta.calls) / 63)} of 312`],
  ["Instruments", Object.keys(parseSidwave(example(HEADLINE.name)).instruments).length],
];
const factsHtml = `  <dl class="tune-facts">${FACTS.map(([term, value]) => `<div><dt>${term}</dt><dd>${value}</dd></div>`).join("")}</dl>`;

const costs = songs.map(({ title, cycles, calls }) => ({ title, cycles, calls }));
const rasterHtml = `  <div class="screen">
    <canvas id="frame" width="768" height="544" role="img" aria-label="A PAL picture of a C64. The lines of the border that pass while the music player runs are yellow."></canvas>
  </div>
  <div class="raster-text">
    <label>Song <select id="raster-song">${costs.map((c) => `<option>${html(c.title)}</option>`).join("")}</select></label>
    <p id="raster-text" role="status">Yellow marks the player's longest frame, up to ${costs[0].cycles * costs[0].calls} cycles.</p>
  </div>
  <script type="application/json" id="raster-data">${JSON.stringify(costs).replace(/</g, "\\u003c")}</script>`;

const guide = await buildGuide(out);
const pdfLink = guide.hasPdf ? ' · <a href="guide/sidwave-users-guide.pdf">PDF</a>' : "";

const index = readFileSync(join(site, "src/index.html"), "utf8")
  .replaceAll("<!--GUIDE-PDF-->", pdfLink)
  .replaceAll("<!--HEADLINE-->", () => html(headline))
  .replaceAll("<!--HEADLINE-NAME-->", HEADLINE.name)
  .replace("<!--FACTS-->", () => factsHtml)
  .replace("<!--SONGS-->", () => songsHtml)
  .replace("<!--RASTER-->", () => rasterHtml)
  .replace("<!--STEPS-->", () => stepsHtml)
  .replace("<!--BESIDE-->", () => html(beside()))
  .replace("<!--ACCEPT-->", accept())
  .replace("<!--EXPORTS-->", () => exportButtons())
  .replace("<!--FLOW-->", () => flow())
  .replace("<!--EXAMPLE-->", () => (sample ? `songs/example${LABELS[sample].extension}` : ""));
writeFileSync(join(out, "index.html"), index);
if (!existsSync(join(out, "assets/hero-wide.webm"))) console.warn("No recordings yet: run `npm run record:site`.");
console.log(`Built ${out}: ${songs.length} songs; guide with ${guide.playable} playable listings${guide.hasPdf ? " and the PDF" : ""}.`);
