// One minimal project for each command and instrument field of a tracker format: a change that the editor's player plays
// differently must change the imported score or add a loss. Exact cases also compare what the compiled score writes.
import test from "#test/runner";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";
import { assertNotSilent, assertPlaysAlike } from "./helpers/importLossKit.mjs";
import { C4, OFF, ON, REST, put, instrument, sng, row } from "./helpers/gtSongKit.mjs";
import fs from "node:fs";

const gtSkip = skipUnless("GT2RELOC", fs.existsSync(toolPath("GT2RELOC")), "GoatTracker's relocator is not available");
const ultraSkip = skipUnless("GTULTRA_RELOC", fs.existsSync(toolPath("GTULTRA_RELOC")), "GTUltra's relocator is not available");

const CONTROL = 4, AD = 5, SR = 6, VOLUME = 24, CUTOFF = 22, ROUTE = 23;
const off = put(0, 4, OFF);
const speed = (s) => { s.speed = [[0x00, 0x40], [0x04, 0x20]]; };
const filtered = (s) => { s.filter = [[0x90, 0xf1], [0x00, 0x20], [0xff, 0]]; s.ins[0].fp = 1; };
/** `[name, edits of the base, edits of the variant, registers that the compiled score must write like the player]` */
const GT = [
  ["set SR on a key-off row", [off], [put(0, 4, OFF, 0, 6, 0xfc)], [CONTROL, AD, SR]],
  ["waveform command on a key-off row", [off], [put(0, 4, OFF, 0, 7, 0x21)], [CONTROL]],
  ["master volume on a key-off row", [off], [put(0, 4, OFF, 0, 0xd, 3)], [CONTROL, VOLUME], { from: 33 }],
  ["set AD on a rest row after key-off", [off], [off, put(0, 5, REST, 0, 5, 0x3a)], [CONTROL, AD]],
  ["set SR on a rest row after key-off", [off], [off, put(0, 5, REST, 0, 6, 0x0f)], [CONTROL, SR]],
  ["master volume on a rest row after key-off", [off], [off, put(0, 5, REST, 0, 0xd, 3)], [CONTROL, VOLUME], { from: 33 }],
  ["waveform command on a rest row after key-off", [off], [off, put(0, 5, REST, 0, 7, 0x21)], [CONTROL]],
  ["key-on after key-off", [off], [off, put(0, 6, ON)], [CONTROL, AD, SR]],
  ["portamento up on a released note", [speed, off], [speed, off, put(0, 5, REST, 0, 1, 1)], [CONTROL]],
  ["filter cutoff on a voice without notes", [filtered], [filtered, put(1, 6, REST, 0, 0xc, 0x90)], [CUTOFF]],
  ["master volume on a voice without notes", [], [put(1, 6, REST, 0, 0xd, 3)], [VOLUME]],
  ["filter control on a voice without notes", [filtered], [filtered, put(1, 6, REST, 0, 0xb, 0x72)], [ROUTE]],
  ["first-frame waveform $FE", [], [instrument({ fw: 0xfe })], [CONTROL], { from: 14 }],
  ["first-frame waveform $00", [], [instrument({ fw: 0x00 })], [CONTROL], { from: 14 }],
  ["vibrato delay 0", [speed, instrument({ sp: 2, vd: 1 })], [speed, instrument({ sp: 2, vd: 0 })], []],
  ["gate timer with bit 7", [instrument({ gt: 0x81 })], [instrument({ gt: 0x85 })], [CONTROL], { from: 40, to: 54 }],
];
for (const [name, base, variant, registers, window] of GT) {
  test(`goattracker: ${name} is not lost`, { skip: gtSkip }, async () => {
    await assertNotSilent("goattracker", sng(...base), sng(...variant));
    if (registers.length) // Calls 32 to 50 are rows 4 to 7: behind the first note's start and before the restart of the next one.
    if (registers.length) await assertPlaysAlike("goattracker", sng(...variant), { registers, from: 32, to: 50, ...window });
  });
}

const settings = (patch) => (s) => { s.settings = { ...patch }; };
for (const [name, patch] of [["NTSC", { ntsc: 1 }], ["SID model", { model: 1 }], ["hard-restart ADSR", { adsr: 0x000a }], ["speed multiplier", { multiplier: 2 }]]) {
  test(`goattracker: the GTUltra setting "${name}" is not lost`, { skip: ultraSkip }, async () => {
    await assertNotSilent("goattracker", sng(settings({})), sng(settings(patch)));
  });
}
