import YAML from "yaml";
import test from "#test/runner";
import assert from "#test/assert";
import { createHash } from "node:crypto";
import { parseSidSource } from "../src/sidsource.js";
import { arrangeSidSource, compileSidSourceToPrg } from "../src/sidSourceCompiler.js";

const names = Array.from({ length: 64 }, (_, n) => `tone${String(n).padStart(2, "0")}`);
const sharedInstruments = Object.fromEntries(names.map((name, n) => [name, {
  waveform: "saw", adsr: [0, 0, 15, 0],
  // Each table is a shifted 175-step window into the same 238-step run.
  wavetable: Array.from({ length: 175 }, (_, k) => {
    const step = k + n;
    return { wave: ["saw", "pulse", "tri", "noise"][step % 4], reg: 2000 + step * 90, frames: 1 };
  }),
}]));
const longScore = () => {
  const patterns = Object.fromEntries(Array.from({ length: 360 }, (_, note) => [`p${note}`, {
    length: 2,
    groove: `C4@${names[note % names.length]}`,
  }]));
  return parseSidSource(YAML.stringify({
    sidsource: "1.8", tempo: 240, call_rate: 400, meter: "2/4", length_bars: 360,
    instruments: sharedInstruments,
    voices: [{ id: 1, patterns }],
    timeline: Array.from({ length: 360 }, (_, note) => ({ bars: 1, layers: { v1: `p${note}` } })),
  }));
};

test("a three-minute 400-call/sec score compiles with shared runs in shifted wavetables", () => {
  const doc = longScore();
  const arrangement = arrangeSidSource(doc);
  assert.equal(arrangement.totalFrames, 72_000);
  assert.equal(arrangement.voices[0].notes.length, 360);
  const { prg } = compileSidSourceToPrg(doc);
  // This checksum guards the compiler output: diagnostic metadata must not change player bytes.
  assert.equal(createHash("sha256").update(prg).digest("hex"), "3e6d933647a35690705cdff324f5c6a1a8b79ebdc5d2ea6bcbf5f598c464eb0b");
});

test("an over-limit wavetable error names the largest source tables deterministically", () => {
  const instruments = Object.fromEntries(names.map((name, n) => [name, {
    waveform: "saw", adsr: [0, 0, 15, 0],
    wavetable: Array.from({ length: 160 + n % 21 }, (_, k) => ({ wave: "saw", reg: 1000 + n * 180 + k, frames: 1 })),
  }]));
  const doc = parseSidSource(YAML.stringify({
    sidsource: "1.8", tempo: 240, call_rate: 400, meter: "2/4", length_bars: 64, instruments,
    voices: [{ id: 1, patterns: Object.fromEntries(names.map((name, n) => [`p${n}`, { length: 2, groove: `C4@${name}` }])) }],
    timeline: names.map((_, n) => ({ bars: 1, layers: { v1: `p${n}` } })),
  }));
  assert.throws(() => compileSidSourceToPrg(doc), /wavetable data exceeds 4080 steps:.*largest source tables: tone20 \(180 steps\), tone41 \(180 steps\), tone62 \(180 steps\), tone19 \(179 steps\), tone40 \(179 steps\)/);
});
