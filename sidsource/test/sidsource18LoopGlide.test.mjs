// The first note of a loop glides from the note that sounds before it: in a later round that is the last note.
import test from "#test/runner";
import assert from "#test/assert";
import { playDoc, voice } from "./helpers/sidSourceEmulator.mjs";

// A bar lasts 128 calls. The intro is C3, the loop holds C4 and E5 for 64 calls each, and C4 glides in 4 calls.
const score = (form, glide = "portamento: 4", head = "") => `sidsource: "1.8"
title: Glide into a loop
tempo: { frames: [8], row: 0.25 }
instruments: { l: { waveform: saw, adsr: [0, 6, 10, 2] } }
voices: [{ id: 1, instrument: l, patterns: { i: { length: 4, groove: "C3" }, a: { length: 2, groove: [{ note: C4, ${glide} }, E5] }, r: { length: 1, groove: "- C3" } } }]
${form}
`;
const bar = (p) => `{ bars: 1, layers: { v1: ${p} } }`;
const looped = (before = "i") => `timeline: [${bar(before)}, ${bar("a")}]\nloop_to: 2`;
const freq = (source, frames) => voice(playDoc(source, frames).calls.map(({ regs }) => regs), 0).freq;

// PAL registers: C3 2228, C4 4455, E5 11226. The glide steps by a quarter of the distance.
const FROM_C3 = [2228, 2785, 3342, 3899, 4455];
const FROM_E5 = [11226, 9533, 7840, 6147, 4455];

test("the first note of a loop glides from the note before the loop target first and from the last note later", () => {
  const f = freq(score(looped()), 520);
  assert.deepEqual(f.slice(128, 133), FROM_C3);
  for (const round of [256, 384, 512]) assert.deepEqual(f.slice(round, round + 5), FROM_E5, `call ${round}`);
});

for (const glide of ["portamento: 4", "portamento: { add: 400 }", "glide: true"]) {
  test(`a loop with ${glide} on its first note plays as the same bars written out`, () => {
    const out = (form) => playDoc(score(form, glide), 640).calls.map(({ regs }) => [...regs.slice(0, 25)]);
    assert.deepEqual(out(looped()), out(`timeline: [${bar("i")}, ${bar("a")}, ${bar("a")}, ${bar("a")}, ${bar("a")}]`));
  });
}

// Also behind a rest at the loop target, and with a voice of its own loop in `tracks`.
test("a glide behind a rest at the loop target starts from the last note in a later round", () => {
  const source = (form) => score(form).replace(`a: { length: 2, groove: [`, `a: { length: 1, groove: ["-", `).replace("E5] }", "E5, E5] }");
  const out = (form) => playDoc(source(form), 600).calls.map(({ regs }) => [...regs.slice(0, 25)]);
  assert.deepEqual(out(looped()), out(`timeline: [${bar("i")}, ${bar("a")}, ${bar("a")}, ${bar("a")}, ${bar("a")}]`));
});

test("a voice of tracks glides from its last note into its own loop", () => {
  const out = (play) => playDoc(score(`tracks: { v1: { ${play} } }`), 640).calls.map(({ regs }) => [...regs.slice(0, 25)]);
  assert.deepEqual(out(`play: "i a", loop_to: 2`), out(`play: "i a a a a"`));
});
