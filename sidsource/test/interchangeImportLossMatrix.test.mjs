// Every pattern command and instrument byte that the test encoders can write, in each of the four formats, at the kinds
// of row where a player treats it differently: a change that the editor's player plays differently must change the
// imported score or add a loss. A case that the player plays no differently has nothing to lose and passes.
import test from "#test/runner";
import assert from "node:assert/strict";
import { FORMATS, FORMAT_IDS } from "./corpus/formats.mjs";
import { instrument, pattern, row, song } from "./corpus/spec.mjs";
import { imported, played } from "./helpers/importLossKit.mjs";
import { skipUnless } from "./helpers/differentialTools.mjs";

const PULSE = { wave: [{ w: 0x41, s: 0 }], pulse: [{ set: 0x800 }] };
const FILTER = [{ set: { mode: 1, res: 8, mask: 1, cutoff: 0x40 } }];
const EFFECTS = [
  { t: "up", v: 0x40 }, { t: "down", v: 0x40 }, { t: "porta", v: 0x80 }, { t: "waveform", v: 0x21 }, { t: "ad", v: 0x3a }, { t: "sr", v: 0x2f },
  { t: "vibrato", speed: 3, depth: 4 }, { t: "cutoff", v: 0x90 }, { t: "volume", v: 3 }, { t: "tempo", v: 9 }, { t: "funk", v: [8, 5] }, { t: "trackTempo", v: 9 },
];
/** Row 0 starts a note, row 3 releases it; `at` is where the effect goes. */
const PLACES = { "a note row": { at: 0 }, "a held row": { at: 2 }, "a gate-off row": { at: 3 }, "a released row": { at: 4 } };

const project = (fx, at, extra = {}) => {
  const rows = { 0: row(48, 0), 3: row("off"), 8: row(52, 0), ...extra };
  if (fx) rows[at] = { ...rows[at], fx };
  return song({ instruments: [instrument({ ...PULSE, filter: FILTER })], patterns: [pattern(16, rows), pattern(16)], voices: [[{ p: 0 }]] });
};
const CASES = [
  ...EFFECTS.flatMap((fx) => Object.entries(PLACES).map(([where, { at }]) => [`effect ${fx.t} on ${where}`, project(), project(fx, at)])),
  ...EFFECTS.filter((fx) => ["cutoff", "volume"].includes(fx.t)).map((fx) => [`effect ${fx.t} on a voice without notes`,
    song({ instruments: [instrument({ ...PULSE, filter: FILTER })], patterns: [pattern(16, { 0: row(48, 0) }), pattern(16)], voices: [[{ p: 0 }], [{ p: 1 }]] }),
    song({ instruments: [instrument({ ...PULSE, filter: FILTER })], patterns: [pattern(16, { 0: row(48, 0) }), pattern(16, { 6: { fx } })], voices: [[{ p: 0 }], [{ p: 1 }]] })]),
  ["gate on after gate off", project(), project(undefined, 0, { 5: row("on") })],
  ["gate on while the note sounds", song({ patterns: [pattern(16, { 0: row(48, 0) })], voices: [[{ p: 0 }]] }), song({ patterns: [pattern(16, { 0: row(48, 0), 4: row("on") })], voices: [[{ p: 0 }]] })],
];

/**
 * The bytes of an instrument, one at a time: SID-Wizard's 16 fixed bytes, CheeseCutter's eight columns, driver 11's six.
 * GoatTracker's fields are cases of interchangeImportLoss.test.mjs.
 */
const FIELDS = {
  sidwizard: { 0: [0x19, 0x1e, 0x5a, 0x9a], 1: [0x5a], 2: [0x5a], 3: [0x3a], 4: [0x2f], 5: [0x34], 6: [0x20], 7: [1, 0x40, 0x80], 8: [2], 9: [1, 0xff], 12: [19], 13: [26], 14: [33], 15: [0x21, 0x41] },
  cheesecutter: { 0: [0x3a], 1: [0x2f], 2: [0x00, 0x40, 0xa0, 0x84], 3: [0x41, 0x81], 4: [0], 5: [0, 0x88], 6: [0x5a], 7: [0] },
  sf2: { 0: [0x3a], 1: [0x2f], 2: [0x00, 0x10, 0x90, 0xc0, 0x88], 3: [0], 4: [0], 5: [0] },
};
for (const format of Object.keys(FIELDS)) {
  const skip = skipUnless(FORMATS[format].variable, FORMATS[format].plays(), `the tools for ${format} are not available`);
  test(`${format}: no instrument byte is lost without a change or a loss`, { skip, timeout: 600_000 }, async (t) => {
    const made = (bytes) => Buffer.from(FORMATS[format].encode(song({
      instruments: [instrument({ ...PULSE, filter: FILTER, bytes }), instrument({ wave: [{ w: 0x21, s: 0 }] })],
      patterns: [pattern(16, { 0: row(48, 0), 3: row("off"), 8: row(52, 0), 11: row(55, 0) })], voices: [[{ p: 0 }]],
    })));
    const silent = [];
    let checked = 0;
    const base = made({});
    const [x, before] = [await played(format, base, 120), imported(format, base)];
    for (const [at, values] of Object.entries(FIELDS[format])) for (const value of values) {
      const bytes = made({ [at]: value });
      const y = await played(format, bytes, 120);
      if (JSON.stringify(x.states) === JSON.stringify(y.states)) continue;
      checked++;
      let after;
      try { after = imported(format, bytes); } catch (error) { if (error.name === "SwmError") continue; throw error; }
      if (before.score === after.score && !after.losses.some((loss) => !before.losses.includes(loss))) silent.push(`byte ${at} = ${value}`);
    }
    t.diagnostic(`${checked} changes are played differently`);
    assert.ok(checked >= 5, `only ${checked} cases`);
    assert.deepEqual(silent, []);
  });
}

for (const format of FORMAT_IDS) {
  const skip = skipUnless(FORMATS[format].variable, FORMATS[format].plays(), `the tools for ${format} are not available`);
  test(`${format}: no effect and no gate row is lost without a change or a loss`, { skip, timeout: 600_000 }, async (t) => {
    const silent = [];
    let checked = 0;
    for (const [name, base, variant] of CASES) {
      let a, b;
      try { a = Buffer.from(FORMATS[format].encode(base)); b = Buffer.from(FORMATS[format].encode(variant)); } catch (error) { if (error.name === "Unsupported") continue; throw error; }
      const [x, y] = [await played(format, a, 120), await played(format, b, 120)];
      if (JSON.stringify(x.states) === JSON.stringify(y.states)) continue;
      checked++;
      const [before, after] = [imported(format, a), imported(format, b)];
      if (before.score === after.score && !after.losses.some((loss) => !before.losses.includes(loss))) silent.push(name);
    }
    t.diagnostic(`${checked} of ${CASES.length} changes are played differently`);
    assert.ok(checked >= 10, `only ${checked} cases`);
    assert.deepEqual(silent, []);
  });
}
