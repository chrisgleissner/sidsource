// A `songs` list with one song has no song selector. Its `loop: false` still has to end the song.
// Lint and the exports read the songs of a list too.
import test from "#test/runner";
import assert from "#test/assert";
import { compileSidSourceBytes, lintSidSource } from "../src/sidSourceOps.ts";
import { convert } from "../src/interchange/convert.ts";
import { parseFurnace } from "../src/interchange/furnace.ts";
import { driverOptions } from "./helpers/convertMatrix.mjs";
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

const document = (tempo, body) => score([]).replace("tempo: { frames: [6], row: 0.25 }", `tempo: ${tempo}`).replace("songs: []\n", body);
const lintCodes = (text) => lintSidSource(parseSidSource(text)).findings.map((finding) => finding.code);

// A sixteenth at 130 BPM on PAL is 50 * 60 / 130 / 4 = 5.77 calls; rows of 7 and 6 frames are exact by definition.
test("lint reads the tempo and the grid of the one song, not those of the document", () => {
  const ownGrid = document("130", "songs: [{ name: one, tempo: { frames: [7, 6], row: 0.25 }, timeline: [s] }]\n");
  assert.ok(!lintCodes(ownGrid).includes("TEMPO-GRID"));
  const ownTempo = document("{ frames: [6], row: 0.25 }", "songs: [{ name: one, tempo: 130, timeline: [s] }]\n");
  assert.ok(lintCodes(ownTempo).includes("TEMPO-GRID"));
});

test("lint counts the patterns that the tracks of a song play", () => {
  const two = score([`{ name: one, ${body.tracks} }`]).replace("patterns: { p:", "patterns: { q: { groove: [{ note: E3, len: 4 }] }, p:");
  const findings = lintSidSource(parseSidSource(two)).findings.filter((f) => f.code === "SONG-SILENT" || f.code === "UNUSED-PATTERN");
  assert.deepEqual(findings.map((f) => `${f.code} ${f.first}`), ['UNUSED-PATTERN voice 1 pattern "q"']);
});

const exported = (text, to, song) => convert(Buffer.from(text), { from: "sidsource", to, ...driverOptions(to), ...(song ? { song } : {}) });
const stops = (result) => result.losses.filter((l) => l.code === "loop.restart").map((l) => `${l.severity} ${l.message.includes("loop: false")}`);
const loopFalse = {
  "one song": [score(["{ name: one, timeline: [s], loop: false }"])],
  "one song with tracks": [score([`{ name: one, ${body.tracks}, loop: false }`])],
  "the second of two songs": [score(["{ name: one, timeline: [s] }", "{ name: two, timeline: [s], loop: false }"]), 2],
};

for (const to of ["goattracker", "sidwizard", "cheesecutter", "sf2"]) {
  test(`${to} reports loop: false of a song as lost`, async () => {
    for (const [name, [text, song]] of Object.entries(loopFalse)) assert.deepEqual(stops(await exported(text, to, song)), ["lost true"], name);
    assert.deepEqual(stops(await exported(score(["{ name: one, timeline: [s] }"]), to)), []);
  });
}

// These play once as the output is, as for `end`.
for (const to of ["events", "midi", "musicxml", "basic"]) {
  test(`${to} reports no loss for loop: false of a song`, async () => {
    for (const [name, [text, song]] of Object.entries(loopFalse)) assert.deepEqual(stops(await exported(text, to, song)), [], name);
  });
}

// Effect FF of Furnace stops the song; a score with `end` writes it.
test("a Furnace module stops for loop: false of a song", async () => {
  const stopEffects = async (text, song) => {
    const patterns = parseFurnace((await exported(text, "furnace", song)).output).patterns;
    return [...patterns.values()].flatMap((rows) => [...rows.values()]).flatMap((note) => note.fx).filter((effect) => effect.code === 0xff).length;
  };
  for (const [name, [text, song]] of Object.entries(loopFalse)) assert.equal(await stopEffects(text, song), 1, name);
  assert.equal(await stopEffects(score(["{ name: one, timeline: [s] }"])), 0);
});

for (const to of ["goattracker", "sidwizard", "cheesecutter", "sf2", "furnace"]) {
  test(`${to} keeps a loop target of a song as it keeps loop_to`, async () => {
    const sections = (text) => text.replace("sections: { s:", "sections: { t: { bars: 1, layers: { v1: p } }, s:");
    const song = await exported(sections(score(["{ name: one, timeline: [s, t], loop: t }"])), to);
    const plain = await exported(sections(document("{ frames: [6], row: 0.25 }", "timeline: [s, t]\nloop_to: t\n")), to);
    assert.deepEqual(Buffer.from(song.output), Buffer.from(plain.output));
    assert.deepEqual(song.losses.map((l) => `${l.code} ${l.message}`), plain.losses.map((l) => `${l.code} ${l.message}`));
  });
}

test("the message about a loop point that MIDI does not store names the bar", async () => {
  const text = score(["{ name: one, timeline: [s, s, t], loop: t }"]).replace("sections: { s: { bars: 1,", "sections: { t: { bars: 1, layers: { v1: p } }, s: { bars: 2,");
  const { losses } = await exported(text, "midi");
  assert.deepEqual(losses.filter((l) => l.code === "loop.restart").map((l) => l.message), ["The loop point (bar 5) is not stored; the target plays the song once."]);
});
