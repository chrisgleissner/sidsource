import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { arrangeSidSource } from "../src/sidSourceCompiler.js";

const make = (pattern, extra = {}) => ({
  sidsource: "1.7", tempo: 120, ...extra,
  voices: [{ id: 1, patterns: { A: pattern } }],
  timeline: [{ bars: 2, layers: { v1: "A" } }],
});

test("SIDSOURCE numeric strings in pattern length and transpositions arrange like numbers (SOUND-1)", () => {
  const num = arrangeSidSource(parseSidSource(make({ groove: ["A4", "C5"], length: 2, transpositions: [5] }))).voices[0].notes;
  const str = arrangeSidSource(parseSidSource(make({ groove: ["A4", "C5"], length: "2", transpositions: ["5"] }))).voices[0].notes;
  assert.deepEqual(str, num);
  assert.equal(num[0].end, 50);
});

test("SIDSOURCE numeric string reverb delay_frames behaves like a number and input is not mutated (SOUND-1)", () => {
  const mk = (d) => make({ groove: ["C4", "-"], length: 4 }, { global_fx: { reverb_sim: { depth: 0.5, delay_frames: d } } });
  const input = mk("5");
  const a = arrangeSidSource(parseSidSource(input));
  const b = arrangeSidSource(parseSidSource(mk(5)));
  assert.deepEqual(a.voices.map((v) => v.notes), b.voices.map((v) => v.notes));
  assert.equal(input.global_fx.reverb_sim.delay_frames, "5");
});

test("SIDSOURCE unquoted ~ (YAML null) in a groove is a tie (SOUND-12)", () => {
  const yaml = "sidsource: 1.7\nvoices:\n  - id: 1\n    patterns:\n      A: { groove: [C4, ~, E4, \"-\"] }\ntimeline:\n  - { bars: 1, layers: { v1: A } }\n";
  const notes = arrangeSidSource(parseSidSource(yaml)).voices[0].notes;
  assert.equal(notes.length, 2);
  const quoted = arrangeSidSource(parseSidSource(yaml.replace("~,", '"~",'))).voices[0].notes;
  assert.deepEqual(notes, quoted);
});

test("SIDSOURCE a dense song is rejected quickly with the size error (SOUND-17)", () => {
  const started = Date.now();
  assert.throws(
    () => arrangeSidSource(parseSidSource({
      sidsource: "1.7", tempo: 30,
      voices: [{ id: 1, patterns: { A: { groove: ["C4"], length: 0.05 } } }],
      timeline: [{ bars: 4096, layers: { v1: "A" } }],
    })),
    /more than 20000 notes.*past the \$D000 limit/,
  );
  assert.ok(Date.now() - started < 1500);
});
