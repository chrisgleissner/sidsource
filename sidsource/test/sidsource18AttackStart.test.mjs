import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { envelopeStarts } from "../src/replica/attacks.js";
import { sharedEngine } from "./helpers/reconstructRoundTrip.mjs";

const PAL = 985_248;
const score = (aligned, selected = Array.from({ length: 96 }, (_, i) => i)) => {
  const instruments = Object.fromEntries(selected.map((i) => [`i${i}`, {
    waveform: "pulse", pulse_width: 0.5, adsr: [i >> 4, 8, 12, i & 15],
    hard_restart: { frames: 2, ...(aligned ? { attack_start: "at_once" } : {}) },
  }]));
  const bars = Math.ceil(selected.length / 4);
  const patterns = Object.fromEntries(Array.from({ length: bars }, (_, bar) => [`p${bar}`, {
    length: 0.5,
    groove: selected.slice(bar * 4, bar * 4 + 4).map((i) => `C4@i${i} C4@i${i}`).join(" "),
  }]));
  return parseSidSource(JSON.stringify({
    sidsource: "1.8", title: "Attack counter probe", tempo: 120, player: { soft_start: false },
    instruments, voices: [{ id: 1, patterns }],
    timeline: Array.from({ length: bars }, (_, i) => ({ bars: 1, layers: { v1: `p${i}` } })),
  }));
};

async function attacks(doc) {
  const { bytes, summary } = compileSidSourceBytes(doc, { format: "sid" });
  const trace = await sharedEngine().trace({ sid: new Uint8Array(bytes), seconds: summary.durationSeconds + 0.2, sampleRate: 8000 });
  return envelopeStarts(trace).attacks;
}

test("every attack rate from 0 to 5 begins within 2 ms after releases 0 to 15", { timeout: 60_000 }, async () => {
  assert.doesNotThrow(() => score(true));
  const starts = await attacks(score(true));
  assert.ok(starts.length >= 192, `only ${starts.length} attacks`);
  assert.ok(starts.every(({ wait }) => wait < PAL * 0.002), JSON.stringify(starts.filter(({ wait }) => wait >= PAL * 0.002).slice(0, 10)));
});

test("the same stock write order sometimes misses the fastest attack after slow releases", async () => {
  const starts = await attacks(score(false, [3, 5, 7, 15]));
  assert.ok(starts.some(({ wait }) => wait > PAL * 0.02));
});
