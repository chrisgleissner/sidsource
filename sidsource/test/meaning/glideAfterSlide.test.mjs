// A glide after a free slide ends on its note. The expectations are the two note pitches that the player itself writes
// for plain notes, and arithmetic on them: the slide adds 50 register units in each of the calls 9 to 16.
import assert from "node:assert/strict";
import test from "node:test";
import { play, score } from "./kit.mjs";

const instruments = { a: "waveform: pulse, adsr: [0, 8, 8, 8]" };
const run = (entries, mode) => play(score({ instruments, voices: [entries] }).replace("mode: PAL", `mode: ${mode}`), 30).frequency;
const slid = (add, glide, wrap = true) =>
  `C4, { note: "~", set: { slide: { add: ${add}, wrap: ${wrap} } } }, { note: D4, len: 2, legato: true, ${glide}set: { slide: false } }`;

for (const mode of ["PAL", "NTSC"]) {
  const [c4, d4] = ["C4", "D4"].map((note) => run(note, mode)[0]);

  test(`${mode}: a legato note without a glide keeps the distance of the slide`, () => {
    assert.equal(run(slid(50, ""), mode)[16], d4 + 400);
  });

  test(`${mode}: a glide of frames starts where the voice sounds and ends on its note in call 4`, () => {
    const heard = run(slid(50, "portamento: 4, "), mode);
    assert.equal(heard[16], c4 + 400);
    const step = (c4 + 400 - d4) / 4;
    for (let call = 1; call < 4; call++) assert.ok(Math.abs(heard[16 + call] - (c4 + 400 - call * step)) <= 1, `call ${call}: ${heard[16 + call]}`);
    assert.deepEqual(heard.slice(20, 30), Array(10).fill(d4));
  });

  test(`${mode}: a glide from below, of one call, and of a fixed step end on the note`, () => {
    assert.deepEqual(run(slid(-50, "portamento: 1, "), mode).slice(16, 19), [c4 - 400, d4, d4]);
    // 100 units in each call from c4 + 400: the first step already lies within 100 of the note only if it is that close.
    const expected = [c4 + 400];
    while (expected.at(-1) !== d4) expected.push(Math.sign(d4 - expected.at(-1)) * Math.min(100, Math.abs(d4 - expected.at(-1))) + expected.at(-1));
    assert.deepEqual(run(slid(50, "portamento: { add: 100 }, "), mode).slice(16, 24), [...expected, ...Array(8).fill(d4)].slice(0, 8));
  });

  test(`${mode}: a glide ends on its note after a slide that stays at 0 or goes round`, () => {
    // Eight calls of -2000 pass 0: a slide without wrap stays there.
    const clamped = run(slid(-2000, "portamento: 4, ", false), mode);
    assert.equal(clamped[16], 0);
    assert.equal(clamped[20], d4);
    // Eight calls of 8000 add 64000, which wraps to c4 + 64000 - 65536.
    const wrapped = run(slid(8000, "portamento: 4, "), mode);
    assert.equal(wrapped[16], (c4 + 64000) % 65536);
    assert.equal(wrapped[20], d4);
  });
}

test("a detuned voice ends its glide on the pitch of its own table", () => {
  const detuned = (entries) => play(score({ instruments, voices: [entries], song: "timeline: [{ bars: 4, layers: { v1: p } }]" }).replace("id: 1, ", "id: 1, detune: 30, "), 30).frequency;
  const d4 = detuned("D4")[0];
  assert.notEqual(d4, run("D4", "PAL")[0]);
  assert.equal(detuned(slid(50, "portamento: 4, "))[20], d4);
});
