// A voice sounds the same in a score with `tracks` as in one with a `timeline`, whatever fields it has. There is one
// case for every voice field of the language; a new field fails the first test until it has its case here.
import assert from "node:assert/strict";
import test from "node:test";
import { parseSidSource, SIDSOURCE_KEYS } from "../../src/sidsource.ts";
import { compileSidSourceBytes } from "../../src/sidSourceOps.ts";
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
/** Fields that a score with `tracks` refuses: they copy a voice in song time. */
const REFUSED = {
  echo: { echo: { voice: 2, delay: 4 } }, unison: { unison: { voice: 2 } }, follow: { follow: { voice: 2 } }, center: { center: true },
};
/** Fields that make a voice a sample voice: what the score needs for them, and the voice. */
const SAMPLE_VOICES = {
  digi: { head: 'samples: { rate: 4000, defs: { kick: { hex: "fe18" } } }\nsids: [{ id: a, address: $D400 }]', voice: "{ id: d1, digi: a" },
  sampler: { head: "sampler: { defs: { kick: { kit: kick, rate: 16000 } } }", voice: "{ id: u1, sampler: 0" },
};

test("every voice field has a case", () => {
  assert.deepEqual([...Object.keys(SOUNDING), ...Object.keys(REFUSED), ...Object.keys(SAMPLE_VOICES)].sort(), [...SIDSOURCE_KEYS.voice].sort());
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

for (const [field, { head, voice }] of Object.entries(SAMPLE_VOICES)) {
  test(`voice ${field} plays with a timeline and is refused because of tracks`, () => {
    const id = /id: (\w+)/.exec(voice)[1];
    const score = (form) => `sidsource: "1.8"
title: A sample voice
tempo: 120
${head}
instruments:
  a: { waveform: saw }
voices:
  - { id: 1, instrument: a, patterns: { p: { length: 0.25, groove: "C4 E4" } } }
  - ${voice}, patterns: { q: { length: 0.5, drums: { kit: { k: "sample:kick" }, steps: "k." } } } }
${form === "tracks" ? `tracks: { v1: { play: p }, ${id}: { play: q } }` : `timeline: [{ bars: 1, layers: { v1: p, ${id}: q } }]`}
`;
    assert.ok(compileSidSourceBytes(parseSidSource(score("timeline")), { format: "prg" }).bytes.length > 0);
    assert.throws(() => compileSidSourceBytes(parseSidSource(score("tracks")), { format: "prg" }), /not available with tracks/);
  });
}
