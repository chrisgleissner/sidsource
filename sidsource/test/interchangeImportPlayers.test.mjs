// Features of SID-Wizard, CheeseCutter and SID Factory II that the import writes exactly: the compiled score writes the
// registers the editor's player writes.
import test from "#test/runner";
import { FORMATS } from "./corpus/formats.mjs";
import { instrument, pattern, row, song } from "./corpus/spec.mjs";
import { assertPlaysAlike } from "./helpers/importLossKit.mjs";
import { buildSwm } from "./helpers/swmKit.mjs";
import { skipUnless } from "./helpers/differentialTools.mjs";

const skipFor = (format) => skipUnless(FORMATS[format].variable, FORMATS[format].plays(), `the tools for ${format} are not available`);
const encode = (format, value) => Buffer.from(FORMATS[format].encode(value));
const phrase = (rows, ins = instrument({ wave: [{ w: 0x41, s: 0 }] })) => song({ instruments: [ins], patterns: [pattern(16, rows)], voices: [[{ p: 0 }]] });

test("cheesecutter: gate on keeps a sounding note and re-gates a released one", { skip: skipFor("cheesecutter") }, async () => {
  const bytes = encode("cheesecutter", phrase({ 0: row(48, 0), 3: row("on"), 6: row("off"), 9: row("on"), 12: row("off") }));
  await assertPlaysAlike("cheesecutter", bytes, { registers: [4], from: 30, to: 90, mask: { 4: 0x01 }, shift: 8 });
});

test("sf2: a pulse program at row 0 of the pulse table is imported", { skip: skipFor("sf2") }, async () => {
  // The instrument points at pulse row 0, which sets the width 0x400; row 1 jumps to itself.
  const patch = (cell) => { cell("Pulse", 0, [0x84, 0x00, 0x01]); cell("Pulse", 1, [0x7f, 0, 1]); };
  const bytes = encode("sf2", { ...phrase({ 0: row(48, 0) }, instrument({ wave: [{ w: 0x41, s: 0 }], bytes: { 4: 0 } })), patch });
  await assertPlaysAlike("sf2", bytes, { registers: [3], from: 8, to: 60, mask: { 3: 0x0f }, shift: 8 });
});

test("sidwizard: the wave table rows at the gate-off pointer follow a gate off", { skip: skipFor("sidwizard") }, async () => {
  // The wave table: two sawtooth rows with the gate on, a loop, then triangle and sawtooth with the gate off.
  const wave = [0x21, 0, 0, 0x21, 0, 0, 0xfe, 19, 0, 0x10, 0, 0, 0x20, 0, 0, 0xff];
  const data = [0x1a, 0x0f, 0, 0x09, 0xa9, 0, 0, 0, 1, 0, 16 + wave.length, 16 + wave.length + 1, 16 + 9, 0, 0, 0x09, ...wave, 0xff, 0xff];
  // C-4, rows without an event, gate off.
  const bytes = Buffer.from(buildSwm({ speed: 1, seqs: [[1, 0xff, 0], [0xfe], [0xfe]], patterns: [{ packed: [0xb1, 0x01, 0x00, 0x72, 0x7e, 0x00, 0x76], unpacked: 2 + 5 + 1 + 9, rows: 16 }], instruments: [{ data, name: "LEAD    " }] }));
  await assertPlaysAlike("sidwizard", bytes, { registers: [4], from: 8, to: 80, shift: 6 });
});

// As in the GoatTracker test of the same name: a waveform command adds a last wavetable step without `wave`.
for (const [name, wave] of [
  ["a fixed pitch", [{ w: 0x81, abs: 70 }]],
  ["another waveform than the instrument's", [{ w: 0x11, abs: 70 }, { w: 0x81, abs: 70 }]],
]) {
  test(`sidwizard: the held wavetable step keeps ${name}`, { skip: skipFor("sidwizard") }, async () => {
    const bytes = encode("sidwizard", phrase({ 0: row(48, 0), 12: row(undefined, undefined, { fx: { t: "waveform", v: 0x21 } }) }, instrument({ wave })));
    await assertPlaysAlike("sidwizard", bytes, { registers: [1, 4], from: 10, to: 45, shift: 8 });
  });
}

// A set-AD command on a new note makes a variant of the instrument that shares the wavetable with it.
test("sidwizard: the held wavetable step keeps the waveform in a variant of the instrument", { skip: skipFor("sidwizard") }, async () => {
  const ins = instrument({ wave: [{ w: 0x11, abs: 70 }, { w: 0x81, abs: 70 }] });
  const bytes = encode("sidwizard", phrase({ 0: row(48, 0), 8: row(52, 0, { fx: { t: "ad", v: 0x0a } }), 14: row(undefined, undefined, { fx: { t: "waveform", v: 0x21 } }) }, ins));
  // Calls 56 to 68 are behind the restart of the second note and in front of the waveform command.
  await assertPlaysAlike("sidwizard", bytes, { registers: [1, 4], from: 60, to: 70, shift: 8 });
});
