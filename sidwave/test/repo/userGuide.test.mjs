// The User's Guide (guide/): every listing compiles and is short, the text keeps its own rules, links and figures
// resolve, and the exact values in the text are the values of the compiler. Needs no pandoc and no LaTeX.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import assert from "#test/assert";
import test from "#test/runner";

import { FIGURES } from "../../../guide/figures.mjs";
import { chapters, envelopeTable, figuresIn, scoresIn, shownLines } from "../../../guide/source.mjs";
import { RELEASE_MS } from "../../dist/sidwaveLint.js";
import {
  SIDWAVE_HARD_RESTART_FRAMES,
  SIDWAVE_MIN_NOTE_FRAMES,
  arrangeSidwave,
  hzToSidFrequency,
  sidwaveFrameRate,
} from "../../dist/sidwaveCompiler.js";
import { HELP } from "../../dist/cli.js";
import { compileSidwaveBytes, lintSidwave } from "../../dist/sidwaveOps.js";
import { parseSidwave } from "../../dist/sidwave.js";

const ROOT = new URL("../../../", import.meta.url).pathname;
const SCORES = join(ROOT, "guide", "scores");
const book = chapters();
const scores = readdirSync(SCORES).filter((f) => f.endsWith(".yaml")).sort();
const listings = book.flatMap((c) => scoresIn(c.text));
const prose = (text) => text.replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`]*`/g, "");

test("every score of the guide compiles to PRG and SID, and each lint finding is named in its header", () => {
  for (const file of scores) {
    const source = readFileSync(join(SCORES, file), "utf8");
    const doc = parseSidwave(source);
    for (const format of ["prg", "sid"]) assert.ok(compileSidwaveBytes(doc, { format }).bytes.length > 0, file);
    const header = source.split("\n").filter((l) => l.startsWith("#")).join("\n");
    for (const finding of lintSidwave(doc).findings) {
      assert.ok(header.includes(`# Accepted lint: ${finding.code}.`), `${file}: unexplained ${finding.code}: ${finding.message}`);
    }
  }
});

test("every listing shows at most 20 lines that fit the page, and every score is listed", () => {
  for (const { file, region } of listings) {
    const lines = shownLines(file, region);
    assert.ok(lines.length > 0 && lines.length <= 20, `${file} ${region ?? ""}: ${lines.length} lines`);
    for (const line of lines) assert.ok(line.length <= 78, `${file}: ${line.length} columns: ${line}`);
  }
  assert.deepEqual([...new Set(listings.map((l) => l.file))].sort(), scores);
});

test("the text avoids the words the guide does not use", () => {
  const banned = /\b(simply|just|easy|easily|obviously|don't worry|as you surely know)\b/i;
  const texts = [
    ...book.map((c) => [c.file, c.text]),
    ...scores.map((f) => [f, readFileSync(join(SCORES, f), "utf8")]),
  ];
  for (const [file, text] of texts) assert.strictEqual(banned.exec(text)?.[0], undefined, file);
  for (const { file, text } of book) assert.ok(!prose(text).includes("!"), `${file}: exclamation mark`);
});

test("the first tune is shown before the first table", () => {
  const whole = book.map((c) => c.text).join("\n");
  assert.ok(whole.indexOf("{{score ") < whole.search(/^\|/m));
});

test("chapters from the second on end with a part in depth", () => {
  for (const { file, text } of book.slice(1)) assert.match(text.trimEnd(), /^::: depth\n## In depth\n[\s\S]*\n:::$/m, file);
});

test("links within the book and into the repository resolve", () => {
  const ids = new Set(book.flatMap((c) => [...c.text.matchAll(/^#+ .*\{#([\w-]+)\}/gm)].map((m) => m[1])));
  for (const { file, text } of book) {
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (target.startsWith("#")) assert.ok(ids.has(target.slice(1)), `${file}: ${target}`);
      else if (target.startsWith("{{repo}}/")) assert.ok(existsSync(join(ROOT, target.slice("{{repo}}/".length))), `${file}: ${target}`);
      else assert.match(target, /^https:\/\//, `${file}: ${target}`);
    }
  }
});

test("every figure in the text has a drawing and every drawing is in the text", () => {
  const used = book.flatMap((c) => figuresIn(c.text).map((f) => f.name));
  assert.deepEqual([...used].sort(), Object.keys(FIGURES).sort());
});

test("sidwave commands in the text are commands of the tool", () => {
  for (const { file, text } of book) {
    for (const [, block] of text.matchAll(/^``` sh\n([\s\S]*?)^```/gm)) {
      for (const [, command] of block.matchAll(/^sidwave ([a-z]+)/gm)) assert.match(HELP, new RegExp(`sidwave ${command}\\b`), `${file}: ${command}`);
    }
  }
});

test("envelope times in the text are those of the compiler's table", () => {
  const stated = book.flatMap((c) => [...c.text.matchAll(/(attack|decay|release) (\d+) = ([\d.]+) (ms|s)\b/g)]);
  assert.ok(stated.length >= 5);
  for (const [phrase, stage, value, amount, unit] of stated) {
    const ms = RELEASE_MS[Number(value)] / (stage === "attack" ? 3 : 1);
    assert.strictEqual(Number(amount) * (unit === "s" ? 1000 : 1), ms, phrase);
  }
  assert.match(envelopeTable(RELEASE_MS), /\| 2 \| 16 ms \| 48 ms \|/);
});

test("other exact values in the text are those of the compiler", () => {
  const text = book.map((c) => c.text).join("\n").replace(/\s+/g, " ");
  const says = (phrase) => assert.ok(text.includes(phrase), `the guide no longer says "${phrase}"`);
  const frames = sidwaveFrameRate("PAL");

  says(`hard restart of ${SIDWAVE_HARD_RESTART_FRAMES} frames`);
  says(`at least ${SIDWAVE_MIN_NOTE_FRAMES} frames`);
  says(`register ${hzToSidFrequency(440, "PAL")} (\`$${hzToSidFrequency(440, "PAL").toString(16).toUpperCase()}\`)`);
  says(`One PAL frame is ${(1000 / frames).toFixed(2)} ms`);
  assert.strictEqual(Math.round((60 * frames) / 125.31), 24);
  says("At `tempo: 125.31` a beat is 24 frames");

  // A voice without instrument fields, and what the levels mf and ff make of its sustain.
  const arrange = (level) => arrangeSidwave(parseSidwave(`sidwave: 1.8
tempo: 125.31
voices: [{ id: 1, patterns: { a: { groove: "A4" } } }]
timeline: [{ bars: 1, ${level}layers: { v1: a } }]`));
  const sustain = (level) => arrange(level).voices[0].notes[0].sustain;
  const plain = arrange("").instruments.at(-1);
  assert.strictEqual(plain.pw, 2048);
  says("pulse wave of width 2048");
  says(`ADSR \`${[plain.ad, plain.sr].map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join("")}\``);
  says(`A sustain of ${plain.sr >> 4}, the default, becomes ${sustain("level: mf, ")} under \`mf\``);
  assert.strictEqual(sustain("level: ff, "), plain.sr >> 4);
});

test("npm run guide starts the build of the guide", () => {
  const { scripts } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.strictEqual(scripts.guide, "node guide/build.mjs");
  assert.ok(existsSync(join(ROOT, "guide", "build.mjs")));
});
