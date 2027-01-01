// A tie at the loop target holds, from the second round on, what sounds at the end of the round; behind a rest it is a rest
// in the first round. The gate bits follow from data/sound/sidsource.md, by hand: rows of 8 calls, a hard restart of 2.
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../../src/sidsource.ts";
import { compileSidSourceToPrg } from "../../src/sidSourceCompiler.ts";
import { play, times } from "./kit.mjs";

/** Voice 1 plays the entries of `p` once and then `q` in a loop. */
const loop = (p, q) => `sidsource: "1.8"
title: One rule
mode: PAL
tempo: { frames: [8], row: 0.25 }
player: { soft_start: false }
instruments:
  a: { waveform: saw, adsr: [0, 2, 10, 4] }
  b: { waveform: saw, adsr: [0, 2, 10, 4], gate_off: 3 }
  c: { waveform: saw, adsr: [0, 2, 10, 4], gate_off: 2 }
  d: { waveform: saw, adsr: [0, 2, 10, 4], gate_off: 8 }
  e: { waveform: saw, adsr: [0, 2, 10, 4], gate_off: 12 }
voices:
  - { id: 1, instrument: a, patterns: { p: { length: 0.25, groove: [${p}] }, q: { length: 0.25, groove: [${q}] } } }
tracks: { v1: { play: p q, loop_to: 2 } }
`;

const gates = (text, count) => play(text, count).control.map((value) => value & 1);
const on = (n) => times(n, 1), off = (n) => times(n, 0);

test("behind a rest before the loop target, the tie holds the last note from the second round on", () => {
  assert.deepEqual(gates(loop('"C3", "-"', '"~", "E3"'), 56),
    [...on(8), ...off(16), ...on(14), ...off(2), ...on(14), ...off(2)]);
});

test("the held note releases with its own gate_off, counted from the end of the tie", () => {
  assert.deepEqual(gates(loop('"C3", "-"', '"~", "E3@b"'), 56),
    [...on(8), ...off(16), ...on(13), ...off(3), ...on(13), ...off(3)]);
});

test("a loop of ties holds the note before it for good", () => {
  assert.deepEqual(gates(loop('"C3@b"', '"~", "~"'), 60), on(60));
});

test("a gate_off as long as the row or longer is counted from the end of the tie too", () => {
  assert.deepEqual(gates(loop('"C3", "-"', '"~", "E3@d"'), 56), [...on(8), ...off(16), ...on(8), ...off(8), ...on(8), ...off(8)]);
  assert.deepEqual(gates(loop('"C3", "-"', '"~", "E3@e"'), 56), [...on(8), ...off(16), ...on(4), ...off(12), ...on(4), ...off(12)]);
});

test("at the start of a song that loops to its start a tie is a rest in every round", () => {
  const song = loop('"C3"', '"~", "C3", "E3"').replace("play: p q, loop_to: 2", "play: q");
  assert.deepEqual(gates(song, 48).filter((_, call) => call % 24 < 8), off(16));
});

const findings = (p, q) => compileSidSourceToPrg(parseSidSource(loop(p, q))).lint.filter((f) => f.code === "LOOP-TIE").map((f) => f.message);

test("LOOP-TIE names a loop whose rounds one stream of events cannot play as written", () => {
  for (const [p, q, reason] of [
    ['"C3"', '"~", "C3@b"', /release their gate/],
    ['"C3", "-"', '"~", { note: C3, legato: true }', /attacks in the first round/],
    ['"C3"', '"~", { note: C3, legato: true }, "-"', /stays silent/],
    ['"C3@c"', '"~", { note: C3, legato: true }, "-", "C3"', /takes the instrument/],
    ['"C3", "-"', '"~", { note: E3, portamento: 4 }, "G3"', /glide/],
  ]) {
    const found = findings(p, q);
    assert.equal(found.length, 1, q);
    assert.match(found[0], reason);
  }
});

test("LOOP-TIE names a glide behind the tie from a note that differs only in cents", () => {
  assert.match(findings('"C3-30c"', '"~", { note: E3, portamento: 4 }, "C3"').join(), /glide/);
});

test("LOOP-TIE names a glide behind the tie when the round ends with a rest", () => {
  assert.match(findings('"C3", "-"', '"~", { note: E3, portamento: 4 }, "G3", "-"').join(), /glide/);
});

test("LOOP-TIE says nothing where the tie plays as written and holds the same note", () => {
  for (const [p, q] of [['"C3"', '"~", "C3"'], ['"C3@b"', '"~", "C3@b"'], ['"C3"', '"~", { note: C3, legato: true }'], ['"C3", "-"', '"~", "C3@b"'], ['"C3"', '"~", "C3", "-"']]) {
    assert.deepEqual(findings(p, q), [], `${p} ${q}`);
  }
});

test("a set of the envelope on a tie behind the target keeps its values when the instrument releases at once", () => {
  for (const [set, envelope] of [["adsr: [0, 4, 5, 9]", 0x0459], ["gate: false", 0x2948]]) {
    const song = loop('"C3"', `"~", { note: "~", set: { ${set} } }, "C3", "C3"`)
      .replace("a: { waveform: saw, adsr: [0, 2, 10, 4] }", "a: { waveform: saw, adsr: [2, 9, 4, 8], release_start: at_once }");
    const { envelope: heard } = play(song, 72);
    assert.deepEqual([heard[20], heard[21], heard[52], heard[53]], times(4, envelope), set);
  }
});
