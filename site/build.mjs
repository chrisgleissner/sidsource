// Builds the page into site/dist from the compiler in this repository: `npm run build:site`.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSidwave } from "../sidwave/dist/sidwave.js";
import { arrangeSidwave, compileSidwaveToPrg, compileSidwaveToSid } from "../sidwave/dist/sidwaveCompiler.js";
import { fingerprint } from "./fingerprint.mjs";
import { formatsTable } from "./formats.mjs";
import { buildGuide } from "./guide.mjs";
import { scoreMap } from "./src/score-map.js";
import { SONGS } from "./songs.mjs";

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
await build({
  ...options,
  entryPoints: [join(site, "src/compiler.worker.js")],
  alias: { "node:buffer": "buffer", "node:path": join(site, "shim/path.js"), "node:crypto": join(site, "shim/crypto.js") },
  inject: [join(site, "shim/inject.js")],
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
  notice("Fraunces", join(site, "fonts/LICENSE-fraunces")),
  notice("Atkinson Hyperlegible", join(site, "fonts/LICENSE-atkinson-hyperlegible")),
  notice("IBM Plex Mono", join(site, "fonts/LICENSE-ibm-plex-mono")),
  "\n",
].join("\n"));

// ---- the example songs, compiled once, so that listening and downloading need no compiler ----
const html = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const clockText = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** The example score, declared as the current language version, so that the page plays and offers the current version. */
const example = (name) => readFileSync(join(root, "sidwave/data/sound/examples", `${name}.yaml`), "utf8").replace(/^sidwave: 1\.7$/m, "sidwave: 1.8");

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

// The first view starts at the chorus, where all three voices play. The page gets that order as a tune of its own, so
// that it sounds at once: starting a tune in its middle means rendering everything before it first.
const opening = example("arp_ballad");
const reordered = opening.replace(/^timeline: \[(.*?)("chorus".*)\]$/m, (_, before, from) => `timeline: [${from}, ${before.replace(/, $/, "")}]`);
if (reordered === opening) throw new Error("arp_ballad has no chorus in a one-line timeline");
compile("hero", reordered);

const songs = [];
for (const { name, about, listen = true } of SONGS) {
  const source = example(name);
  const { meta, result, sid } = compile(name, source);
  writeFileSync(join(out, "songs", `${name}.prg`), result.prg);
  writeFileSync(join(out, "songs", `${name}.yaml`), source);
  if (listen) writeFileSync(join(out, "songs", `${name}.svg`), await fingerprint(sid, result.durationSeconds));
  const turbo = result.requiresTurbo ? " · needs a faster CPU than a C64" : "";
  songs.push({ ...meta, name, about, listen, turbo, prgBytes: result.prg.length });
}

const row = (song) => `    <li>
      ${song.listen ? `<button type="button" class="listen" data-listen="${song.name}" aria-label="Play ${html(song.title)}">Play</button>` : "<span></span>"}
      <div class="title"><h3>${html(song.title)}</h3><p class="facts">${clockText(song.duration)} · PRG ${(song.prgBytes / 1024).toFixed(1)} KB${song.turbo}</p></div>
      ${song.listen ? `<img class="print" src="songs/${song.name}.svg" loading="lazy" width="600" height="72" alt="Loudness of the three voices${song.sids > 1 ? " of the first SID" : ""} over the length of ${html(song.title)}">` : `<span class="print"></span>`}
      <p class="about">${html(song.about)}</p>
      <p class="get"><a href="songs/${song.name}.prg" download aria-label="${html(song.title)}, PRG">.prg</a><a href="songs/${song.name}.sid" download aria-label="${html(song.title)}, SID">.sid</a><a href="songs/${song.name}.yaml" download aria-label="${html(song.title)}, score">score</a></p>
    </li>`;
const FIRST = 5;
const list = (part) => `  <ul class="songs">\n${part.map(row).join("\n")}\n  </ul>`;
const songsHtml = `${list(songs.slice(0, FIRST))}\n  <details>\n    <summary>Show all ${songs.length} songs</summary>\n${list(songs.slice(FIRST))}\n  </details>`;

const costs = songs.map(({ title, cycles, calls }) => ({ title, cycles, calls }));
const rasterHtml = `  <div class="screen">
    <canvas id="frame" width="768" height="544" role="img" aria-label="A PAL picture of a C64. The lines of the border that pass while the music player runs are yellow."></canvas>
  </div>
  <div class="raster-text">
    <label>Song <select id="raster-song">${costs.map((c) => `<option>${html(c.title)}</option>`).join("")}</select></label>
    <p id="raster-text" role="status">${html(costs[0].title)}: at most ${costs[0].cycles * costs[0].calls} of 19,656 cycles a frame.</p>
    <p>Coders measure a player by changing the border colour when it starts and changing it back when it returns. The picture does that with the compiler's estimate of the worst call, as if the call began at the top of the picture. The estimate leaves out the interrupt entry and the cycles the video chip takes.</p>
  </div>
  <script type="application/json" id="raster-data">${JSON.stringify(costs).replace(/</g, "\\u003c")}</script>`;

const guide = await buildGuide(out);
const pdfLink = guide.hasPdf ? ' · <a href="guide/sidwave-users-guide.pdf">PDF</a>' : "";

const index = readFileSync(join(site, "src/index.html"), "utf8")
  .replaceAll("<!--GUIDE-PDF-->", pdfLink)
  .replace("<!--SONGS-->", () => songsHtml)
  .replace("<!--RASTER-->", () => rasterHtml)
  .replace("<!--FORMATS-->", () => formatsTable());
writeFileSync(join(out, "index.html"), index);
if (!existsSync(join(out, "assets/hero-wide.webm"))) console.warn("No recordings yet: run `npm run record:site`.");
console.log(`Built ${out}: ${songs.length} songs; guide with ${guide.playable} playable listings${guide.hasPdf ? " and the PDF" : ""}.`);
