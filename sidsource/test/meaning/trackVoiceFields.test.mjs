// A voice sounds the same in a score with `tracks` as in one with a `timeline`, whatever fields it has. There is one
// case for every voice field of the language; a new field fails the first test until it has its case here.
import assert from "node:assert/strict";
import test from "node:test";
import { SIDSOURCE_KEYS } from "../../src/sidsource.ts";
import { play } from "./kit.mjs";

const text = (form, version, voice, head = "") => `sidsource: "${version}"
title: One voice
mode: PAL
tempo: { frames: [8], row: 0.25 }
player: { soft_start: false }
${head}
instruments:
  a: { waveform: saw, adsr: [0, 8, 8, 8] }
  b: { waveform: tri, adsr: [0, 4, 6, 4] }
voices:
  - ${JSON.stringify(voice)}
${form === "tracks" ? `tracks: { v${voice.id}: { play: "p*2" } }` : `timeline: [{ bars: 2, layers: { v${voice.id}: p } }]`}
`;
const plain = { id: 1, instrument: "a", patterns: { p: { length: 0.25, groove: "C4 E4 G4 C5" } } };
const withoutInstrument = { id: 1, patterns: plain.patterns };

/** Every register of the voices of the SIDs in the first 60 calls. */
const heard = (score, sids) => Array.from({ length: sids * 3 }, (_, v) => play(score, 60, v % 3 + 1, 0xd400 + Math.floor(v / 3) * 0x20));

const ONE_SID = "sids: [{ id: a, address: $D400 }]";
const TWO_SIDS = "sids: [{ id: a, address: $D400 }, { id: b, address: $D420 }]";
/** Fields that the player plays: the voice without and with the field. `silent` marks a field that changes no register. */
const SOUNDING = {
  id: { set: { id: 2 } },
  sid: { base: { ...plain, sid: "a", channel: 1 }, set: { sid: "b" }, head: TWO_SIDS, sids: 2 },
  channel: { base: { ...plain, sid: "a", channel: 1 }, set: { channel: 3 }, head: ONE_SID },
  name: { set: { name: "Lead" }, silent: true },
  waveform: { base: withoutInstrument, set: { waveform: "tri" } },
  pulse_width: { base: withoutInstrument, set: { pulse_width: 0.25 } },
  adsr: { base: withoutInstrument, set: { adsr: [1, 2, 3, 4] } },
  patterns: { set: { patterns: { p: { length: 0.25, groove: "D4 F4" } } } },
  instrument: { set: { instrument: "b" } },
  detune: { set: { detune: 50 } },
  level: { set: { level: 7 } },
  role: { set: { role: "drums" }, silent: true },
  swing: { set: { swing: 0.75 }, since: "1.8" },
  feel: { set: { feel: [0, 3] }, since: "1.8" },
};
/** Fields that a score with `tracks` refuses: they copy a voice in song time, or make it a sample voice. */
const REFUSED = {
  echo: { echo: { voice: 2, delay: 4 } }, unison: { unison: { voice: 2 } }, follow: { follow: { voice: 2 } }, center: { center: true },
  digi: { digi: true }, sampler: { sampler: 0 },
};

test("every voice field has a case", () => {
  assert.deepEqual([...Object.keys(SOUNDING), ...Object.keys(REFUSED)].sort(), [...SIDSOURCE_KEYS.voice].sort());
});

for (const version of ["1.7", "1.8"]) for (const [field, { base = plain, set, head, sids = 1, silent, since }] of Object.entries(SOUNDING)) {
  if (since && version < since) continue;
  test(`${version}: voice ${field} sounds the same with tracks as with a timeline`, () => {
    const song = heard(text("timeline", version, { ...base, ...set }, head), sids);
    assert.deepEqual(heard(text("tracks", version, { ...base, ...set }, head), sids), song);
    // The case says something only when the field changes what is heard.
    if (!silent) assert.notDeepEqual(song, heard(text("timeline", version, base, head), sids));
  });
}

for (const [field, set] of Object.entries(REFUSED)) {
  test(`voice ${field} is refused with tracks and not dropped`, () => {
    assert.throws(() => play(text("tracks", "1.8", { ...plain, ...set }), 1));
  });
}
