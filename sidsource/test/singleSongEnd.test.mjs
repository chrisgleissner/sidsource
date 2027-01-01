// A `songs` list with one song has no song selector. Its `loop: false` still has to end the song.
import test from "#test/runner";
import assert from "#test/assert";
import { compileSidSourceBytes } from "../src/sidSourceOps.ts";
import { arrangeSidSource, compileSidSourceGameImage } from "../src/sidSourceCompiler.ts";
import { parseSidSource } from "../src/sidsource.ts";
import { play } from "./meaning/kit.mjs";

const score = (songs) => `sidsource: 1.8
title: Once
tempo: { frames: [6], row: 0.25 }
instruments: { a: { waveform: pulse, pulse_width: 0.5, adsr: [0, 6, 10, 2] } }
voices: [{ id: 1, instrument: a, patterns: { p: { groove: [{ note: C3, len: 4 }] } } }]
sections: { s: { bars: 1, layers: { v1: p } } }
songs: [${songs.join(", ")}]
`;
/** Calls in which the gate opens, within 400 calls; one pass has 96. */
const attacks = (text) => {
  const control = play(text, 400).control;
  return control.flatMap((value, call) => (value & 1 && !(control[call - 1] & 1) ? [call] : []));
};
const body = { timeline: "timeline: [s]", tracks: "tracks: { v1: { play: p } }" };

for (const [name, form] of Object.entries(body)) {
  test(`a list of one song with ${name} and loop: false plays once`, () => {
    assert.equal(attacks(score([`{ name: one, ${form}, loop: false }`])).length, 1);
  });
  test(`a list of one song with ${name} loops without the field and with loop: true`, () => {
    assert.ok(attacks(score([`{ name: one, ${form} }`])).length > 3);
    const sid = (text) => Buffer.from(compileSidSourceBytes(parseSidSource(text), { format: "sid" }).bytes);
    assert.deepEqual(sid(score([`{ name: one, ${form}, loop: true }`])), sid(score([`{ name: one, ${form} }`])));
  });
}

test("one song ends as the first of two songs does", () => {
  const one = "{ name: one, timeline: [s], loop: false }";
  const alone = play(score([one]), 300), first = play(score([one, "{ name: two, timeline: [s] }"]), 300);
  for (const key of ["control", "frequency", "volume"]) if (alone[key]) assert.deepEqual(alone[key], first[key], key);
});

test("one song uses its own tempo grid, as the first of two songs does", () => {
  const one = "{ name: one, tempo: { frames: [4], row: 0.25 }, timeline: [s] }";
  const alone = attacks(score([one]));
  // 16 rows of 4 calls instead of 6.
  assert.equal(alone[1] - alone[0], 64);
  assert.deepEqual(alone, attacks(score([one, "{ name: two, timeline: [s] }"])));
});

test("a game build of one song with loop: false does not loop", () => {
  const image = (loop) => compileSidSourceGameImage(parseSidSource(score([`{ name: one, timeline: [s]${loop} }`])), { origin: 0x1000, zeroPage: 0xfb });
  assert.equal(image(", loop: false").loop, false);
  assert.equal(image("").loop, true);
});

test("the analysis functions read a list of songs with tracks", () => {
  for (const songs of [[`{ name: one, ${body.tracks} }`], [`{ name: one, ${body.tracks} }`, `{ name: two, ${body.tracks} }`]]) {
    assert.equal(arrangeSidSource(parseSidSource(score(songs))).voices[0].notes.length, 1);
  }
});
