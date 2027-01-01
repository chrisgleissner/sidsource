// The section "When things happen" of data/sound/sidsource.md: vibrato, slides, portamento, bends and `set`. The expected
// registers follow from the sentence above each test, by hand and not from a run. C3 is 2228, C4 4455 (see start.test.mjs).
//
// A vibrato of 6.2656 Hz has a cycle of 50.1245 / 6.2656 = 8 calls. With a depth of 64 units its distance from the note in
// the 8 calls of a cycle is 0, 32, 64, 32, 0, -32, -64, -32.
import test from "#test/runner";
import assert from "#test/assert";
import { play, ramp, score, times } from "./kit.mjs";

const PLAIN = "waveform: pulse, pulse_width: 1000, adsr: [1, 2, 10, 4]";
const CYCLE = [0, 32, 64, 32, 0, -32, -64, -32];
const vibrato = (calls, note, from = 0) => Array.from({ length: calls }, (_, i) => note + CYCLE[(from + i) % 8]);
const VIBRATO = "depth_reg: 64, rate: 6.2656";

test("the vibrato leaves the note in call delay + 1, upwards first, also without a delay", () => {
  const swing = (delay, n) => play(score({ instruments: { a: `${PLAIN}, vibrato: { ${VIBRATO}, delay: ${delay} }` }, voices: ['"C3", "~", "~"'] }), n).frequency;
  assert.deepEqual(swing(0, 16), vibrato(16, 2228));
  assert.deepEqual(swing(3, 16), [...times(3, 2228), ...vibrato(13, 2228)]);
});

test("a vibrato with a depth in semitones moves in the same calls", () => {
  // One semitone above 2228 is 2360 (132 units), one below 2103 (125 units); half way are 66 and 63 units.
  const r = play(score({ instruments: { a: `${PLAIN}, vibrato: { depth: 1, rate: 6.2656, delay: 2 }` }, voices: ['"C3", "~"'] }), 11).frequency;
  [2228, 2228, 2228, 2294, 2360, 2294, 2228, 2165, 2103, 2165, 2228].forEach((expected, i) => assert.ok(Math.abs(r[i] - expected) <= 2, `call ${i}: ${r}`));
});

test("vibrato goes on through a legato note, a rest and a hard restart, and starts again with the attack", () => {
  const r = play(score({ instruments: { a: `${PLAIN}, vibrato: { ${VIBRATO} }` }, voices: ['"C3", { note: C4, legato: true }, "-", "C3", "C3", "~"'] }), 41);
  // Every entry lasts 8 calls, one whole cycle. The last two calls before call 24 and before call 32 are hard restarts.
  assert.deepEqual(r.frequency, [...vibrato(8, 2228), ...vibrato(16, 4455), ...vibrato(17, 2228)]);
  assert.deepEqual(r.control.slice(28, 33), [0x41, 0x41, 0x40, 0x40, 0x41]);
  // An attack inside a cycle starts the cycle again.
  const row = play(score({ tempo: "{ frames: [5], row: 0.25 }", instruments: { a: `${PLAIN}, vibrato: { ${VIBRATO} }` }, voices: ['"C3"'] }), 10);
  assert.deepEqual(row.frequency, [...vibrato(5, 2228), ...vibrato(5, 2228)]);
});

test("a free slide adds from call 1 and goes on through a rest and a hard restart", () => {
  const r = play(score({ instruments: { a: `${PLAIN}, slide: { add: 50 }` }, voices: ['"C3", "-", "C3", "~"'] }), 18);
  assert.deepEqual(r.frequency, [...ramp(16, 2228, 50), 2228, 2278]);
  assert.deepEqual(r.envelope.slice(13), [0x12a4, 0, 0, 0x12a4, 0x12a4]);
});

test("a legato note keeps the distance that a free slide has covered", () => {
  // In call 8 the slide has added 8 x 50 = 400: 4455 + 400 = 4855.
  const r = play(score({ instruments: { a: `${PLAIN}, slide: { add: 50 }` }, voices: ['"C3", { note: C4, legato: true }, "~"'] }), 16);
  assert.deepEqual(r.frequency, [...ramp(8, 2228, 50), ...ramp(8, 4855, 50)]);
});

test("slide { depth, speed } begins at the start note in call 0 and reaches the note in call speed", () => {
  // C2 is 65.41 Hz = 1114. A quarter of the way to 2228 is 278.4 units.
  const r = play(score({ instruments: { a: `${PLAIN}, slide: { depth: 12, speed: 4 }` }, voices: ['"C3", "~"'] }), 7);
  assert.equal(r.frequency[0], 1114);
  [1392, 1671, 1949].forEach((expected, i) => assert.ok(Math.abs(r.frequency[i + 1] - expected) <= 1, `call ${i + 1}: ${r.frequency[i + 1]}`));
  assert.deepEqual(r.frequency.slice(4), [2228, 2228, 2228]);
});

test("portamento starts from the old pitch in call 0 and arrives in the call that its frames name; { add } stops on the note", () => {
  // From 2228 to 4455 in 4 calls: 556.75 a call. With { add: 1000 }: 3228, 4228, then the note.
  const near = (actual, expected) => actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) <= 1, `call ${i}: ${actual} instead of ${expected}`));
  const glide = (portamento) => play(score({ instruments: { a: PLAIN }, voices: [`"C3", { note: C4, legato: true, portamento: ${portamento} }, "~"`] }), 14).frequency.slice(7);
  near(glide("4"), [2228, 2228, 2785, 3342, 3898, 4455, 4455]);
  near(glide("{ add: 1000 }"), [2228, 2228, 3228, 4228, 4455, 4455, 4455]);
});

test("a bend starts on the note in call 0 and reaches its target in call frames", () => {
  const r = play(score({ instruments: { a: PLAIN }, voices: ['{ note: C3, bend: { to: C4, frames: 4 } }, "~"'] }), 7);
  [2228, 2785, 3342, 3898, 4455, 4455, 4455].forEach((expected, i) => assert.ok(Math.abs(r.frequency[i] - expected) <= 1, `call ${i}: ${r.frequency}`));
});

test("set takes effect in call 0 of its entry; its slide moves from call 1 and stops where it is", () => {
  const r = play(score({
    instruments: { a: `${PLAIN}, pulsetable: [{ set: 512 }, { add: 16, frames: 60 }]` },
    voices: ['"C3", { note: "~", set: { slide: { add: 100 }, adsr: [3, 4, 5, 6] } }, { note: "~", set: { slide: false, pulsetable: { use: a, step: 0 } } }, "~"'],
  }), 26);
  assert.deepEqual(r.frequency, [...times(8, 2228), ...ramp(8, 2228, 100), ...times(10, 3028)]);
  assert.deepEqual(r.envelope, [...times(8, 0x12a4), ...times(18, 0x3456)]);
  assert.deepEqual(r.pulse, [...ramp(16, 512, 16), ...ramp(10, 512, 16)]);
});

test("a vibrato from set counts its delay from the entry", () => {
  const r = play(score({ instruments: { a: PLAIN }, voices: [`"C3", { note: "~", set: { vibrato: { ${VIBRATO}, delay: 2 } } }, "~"`] }), 20);
  assert.deepEqual(r.frequency, [...times(10, 2228), ...vibrato(10, 2228)]);
});

test("pwm_sweep goes on through a rest and a hard restart", () => {
  // Depth 400 at 0.5 cycles a second: 4 x 400 x 0.5 / 50.1245 = 15.96 units a call, 16 as a whole number.
  const text = score({ instruments: { a: PLAIN }, voices: ['"C3", "-", "C3", "~"'] }).replace("length: 0.25,", "length: 0.25, fx: { pwm_sweep: { depth: 400, speed: 0.5 } },");
  assert.deepEqual(play(text, 18).pulse, [...ramp(16, 1000, 16), 1000, 1016]);
});
