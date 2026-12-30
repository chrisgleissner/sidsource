import YAML from "yaml";
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { compileSidSourceToPrg } from "../src/sidSourceCompiler.js";
import { sharedEngine } from "./helpers/reconstructRoundTrip.mjs";

const PAL = 985_248;
const RATE = 4000;
const PERIOD = Math.round(PAL / RATE);
const score = (segments, bars = 32) => ({
  sidsource: "1.8", title: "Alternating sample segments", tempo: 120, voices: [],
  samples: { method: "volume_fast", rate: RATE,
    defs: { low: { hex: "24".repeat(200) }, high: { hex: "bd".repeat(200) }, chain: { segments, loop: true } },
    triggers: [{ sample: "chain", bar: 1, length_beats: bars * 4 }],
  },
  timeline: [{ bars }],
});

test("a minute of segmented samples reuses the stored bytes and keeps every NMI across boundaries", { timeout: 120_000 }, async () => {
  const doc = parseSidSource(YAML.stringify(score(["low", "high", "low"])));
  const { bytes } = compileSidSourceBytes(doc, { format: "sid" });
  assert.equal(compileSidSourceToPrg(doc).sampleBytes, 400);
  const { records, count } = await sharedEngine().trace({ sid: new Uint8Array(bytes), seconds: 61, sampleRate: 8000, maxRecords: 1_000_000 });
  let samples = 0, last = 0;
  const patterns = [0x24, 0xbd, 0x24];
  for (let i = 0; i < count; i++) {
    const [ , reg, value, cycle ] = records.subarray(4 * i, 4 * i + 4);
    if (reg !== 24 || ![2, 4, 11, 13].includes(value & 15)) continue;
    const pattern = patterns[Math.floor(samples / 400) % 3];
    assert.equal(value & 15, samples % 2 ? pattern & 15 : pattern >> 4, `sample ${samples}`);
    if (last) assert.ok(cycle - last < PERIOD * 1.5, `sample ${samples} arrived ${cycle - last} cycles after the previous one`);
    samples++;
    last = cycle;
  }
  assert.ok(samples >= 60 * RATE, `received ${samples} sample writes`);
});

test("segmented definitions require existing, nonempty byte-aligned one-shot pieces", () => {
  const missing = score(["low", "unknown"]);
  assert.throws(() => parseSidSource(YAML.stringify(missing)), /segments\[1\].*one-shot/);
  const odd = score(["low", "high"]);
  odd.samples.defs.high.hex = "123";
  assert.throws(() => parseSidSource(YAML.stringify(odd)), /segments\[1\].*even-length/);
});
