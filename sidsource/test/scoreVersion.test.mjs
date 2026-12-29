import test from "#test/runner";
import assert from "#test/assert";
import YAML from "yaml";
import { traceDocument } from "../src/compose/trace.js";
import { convert } from "../src/interchange/convert.js";
import { parseSidSource, SIDSOURCE_LATEST_VERSION } from "../src/sidsource.js";
import { upgradeScoreVersion } from "../src/scoreVersion.js";

const base = {
  sidsource: "1.7", title: "Version check", tempo: 120,
  instruments: { lead: { waveform: "pulse", adsr: [0, 4, 10, 4] } },
  voices: [{ id: 1, instrument: "lead", patterns: {
    a: { length: 2, bars: 1, groove: ["C4", "D4"] },
  } }],
  timeline: [{ section: "A", bars: 1, layers: { v1: "a" } }],
};
const text = (score) => YAML.stringify(score);
const latest = (score) => text({ ...score, sidsource: SIDSOURCE_LATEST_VERSION });
const writes = (source) => traceDocument(parseSidSource(source)).writes;

test("convert writes the latest version when the register writes stay the same", async () => {
  const old = text(base);
  const converted = await convert(Buffer.from(old), { from: "sidsource", to: "sidsource" });
  const result = Buffer.from(converted.output).toString();
  assert.equal(result, latest(base));
  assert.deepEqual(writes(result), writes(old));
});

for (const [name, instrument, next] of [
  ["vibrato", { vibrato: { depth: 0.5, rate: 5 } }, { chord: "D", arp: "0,4,7", speed: 2 }],
  ["slide", { slide: { depth: 2, speed: 6 } }, { chord: "D", arp: "0,4,7", speed: 2 }],
  ["portamento", { portamento: 6 }, { chord: "D", arp: "0,4,7", speed: 2, legato: true }],
]) {
  test(`an arpeggio with ${name} keeps 1.7 when 1.8 changes its register writes`, () => {
    const score = structuredClone(base);
    Object.assign(score.instruments.lead, instrument);
    score.voices[0].patterns.a.groove = [{ chord: "C", arp: "0,4,7", speed: 2 }, next];
    const old = text(score);
    const before = writes(old);
    const after = writes(latest(score));
    assert.ok(before.length !== after.length || before.some((write, index) => write !== after[index]));
    assert.equal(upgradeScoreVersion(old), old);
  });
}

test("a bend after a fast arpeggio keeps its register writes when the header can be raised", () => {
  const score = structuredClone(base);
  score.voices[0].patterns = {
    arp: { type: "arpeggio", notes: ["C4", "E4", "G4"], frame_rate: 2, length: 4 },
    bend: { length: 4, bars: 1, groove: [{ note: "D4", legato: true, bend: { to: "E4", frames: 10 } }] },
  };
  score.timeline[0] = { section: "A", bars: 2, layers: { v1: "arp bend" } };
  const old = text(score);
  const result = upgradeScoreVersion(old);
  assert.equal(result, latest(score));
  assert.deepEqual(writes(result), writes(old));
});

test("convert keeps the version of a score that the user wrote", async () => {
  const { convert } = await import("../src/interchange/convert.ts");
  const text = "sidsource: 1.7\ntitle: Own\nvoices:\n  - { id: 1, waveform: triangle, patterns: { a: { groove: [C4, E4] } } }\ntimeline: [{ section: s, bars: 1, layers: { v1: a } }]\n";
  const result = await convert(Buffer.from(text), { to: "midi", inputName: "own.yaml" });
  assert.match(result.score, /^sidsource: "?1\.7"?$/m);
});
