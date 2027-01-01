// The chip model and the clock of a score in the formats that store them: SID Factory II, CheeseCutter and Furnace.
import test from "#test/runner";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import yaml from "yaml";
import { parseSidSource, SIDSOURCE_LATEST_VERSION } from "../src/sidsource.js";
import { exportSf2 } from "../src/interchange/sf2Export.ts";
import { importSf2 } from "../src/interchange/sf2Import.ts";
import { parseSf2, sf2Preferences } from "../src/interchange/sf2.ts";
import { loadSf2 } from "../src/verify/native/adapters/sf2.ts";
import { exportCheeseCutter } from "../src/interchange/cheesecutterExport.js";
import { importCheeseCutter } from "../src/interchange/cheesecutterImport.js";
import { parseCheeseCutter } from "../src/interchange/cheesecutter.js";
import { exportFurnace } from "../src/interchange/furnaceExport.js";
import { importFurnace } from "../src/interchange/furnaceImport.js";
import { parseFurnace } from "../src/interchange/furnace.js";
import { exportSwm } from "../src/interchange/swmExport.js";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";
import { fur228, fur240 } from "./helpers/furFixtures.mjs";
import { sf2File, smallSf2 } from "./helpers/sf2Fixtures.mjs";
import { ctFile, smallSong } from "./helpers/ctFixtures.mjs";

const score = ({ models = [undefined], mode = "PAL" } = {}) => parseSidSource(yaml.stringify({
  sidsource: SIDSOURCE_LATEST_VERSION, title: "Chips", tempo: 125, mode,
  ...(models.some(Boolean) || models.length > 1 ? { sids: models.map((model, i) => ({ id: `sid${i + 1}`, address: i ? "$D420" : "$D400", ...(model ? { model } : {}) })) } : {}),
  instruments: { lead: { waveform: "pulse", pulse_width: 2048, adsr: [0, 9, 8, 6] } },
  voices: models.map((_, i) => ({ id: i * 3 + 1, ...(models.length > 1 ? { sid: `sid${i + 1}`, channel: 1 } : {}), instrument: "lead", patterns: { a: { length: 1, bars: 1, groove: "C4 - E4 -" } } })),
  timeline: [{ section: "s", bars: 1, layers: Object.fromEntries(models.map((_, i) => [`v${i * 3 + 1}`, "a"])) }],
}));

const modelsOf = (result) => (parseSidSource(result.yaml).sids ?? []).map((sid) => sid.model);
const modeOf = (result) => parseSidSource(result.yaml).song.mode;
const modelLoss = (result) => result.losses.filter((l) => l.code !== "sid-model.added").map((l) => l.message ?? l).filter((m) => /SID model/.test(m));

const sf2Driver = smallSf2();
const sf2 = (doc) => exportSf2(doc, { driver: sf2Driver });
const ct = (doc) => exportCheeseCutter(doc, { driver: ctFile(smallSong()) });
const fur = (doc) => exportFurnace(doc);

for (const mode of ["PAL", "NTSC"]) for (const model of ["6581", "8580", undefined]) {
  const name = `${model ?? "no model"}, ${mode}`;
  test(`SID Factory II keeps ${name}`, () => {
    const out = sf2(score({ models: [model], mode }));
    const prefs = sf2Preferences(parseSf2(out.bytes));
    const stored = model !== undefined || mode === "NTSC";
    // The block has both fields, so an NTSC score without a model gets the editor's default, the 8580.
    assert.equal(prefs.model, stored ? model ?? "8580" : undefined);
    assert.equal(prefs.region, stored ? mode : undefined);
    assert.equal(prefs.panned, false);
    const back = importSf2(out.bytes);
    assert.equal(modeOf(back), mode);
    assert.equal(modelsOf(back)[0], prefs.model);
    assert.deepEqual(modelLoss(out), []);
    if (!stored) assert.deepEqual([out.bytes[2 + 0x0ffb - 0x0d7e], out.bytes[2 + 0x0ffc - 0x0d7e]], [0, 0]);
  });
  test(`CheeseCutter keeps ${name}`, () => {
    const out = ct(score({ models: [model], mode }));
    const song = parseCheeseCutter(out.bytes);
    assert.equal(song.sidModel, model ? Number(model === "8580") : parseCheeseCutter(ctFile(smallSong())).sidModel);
    assert.equal(song.clock, Number(mode === "NTSC"));
    const back = importCheeseCutter(out.bytes);
    assert.equal(modeOf(back), mode);
    assert.equal(modelsOf(back)[0], song.sidModel ? "8580" : "6581");
    assert.deepEqual(modelLoss(out), []);
  });
  test(`Furnace keeps ${name}`, () => {
    const out = fur(score({ models: [model], mode }));
    const song = parseFurnace(out.bytes);
    assert.deepEqual(song.chips, [model === "8580" ? 0x07 : 0x47]);
    assert.equal(song.clock, mode);
    const back = importFurnace(out.bytes);
    assert.equal(modeOf(back), mode);
    assert.equal(modelsOf(back)[0], model ?? "6581");
    assert.deepEqual(modelLoss(out), []);
  });
}

test("a format with one model names the SID whose model it does not hold", () => {
  const doc = score({ models: ["6581", "8580"] });
  for (const out of [ct(doc), fur(doc)]) {
    const found = modelLoss(out);
    assert.equal(found.length, 1);
    assert.match(found[0], /1 SID/);
  }
});

const drivers = path.join(toolPath("SIDSOURCE_SF2_DIR"), "SIDFactoryII/drivers");
const noDrivers = skipUnless("SIDSOURCE_SF2_DIR", fs.existsSync(drivers), "the SID Factory II drivers are not available");

test("the SID Factory II multi-SID driver has one model for all SIDs", { skip: noDrivers }, () => {
  const driver = fs.readFileSync(path.join(drivers, "sf2driver11_05_2sid.prg"));
  const same = exportSf2(score({ models: ["6581", "6581"] }), { driver });
  assert.deepEqual(modelLoss(same), []);
  assert.deepEqual(modelsOf(importSf2(same.bytes)), ["6581", "6581"]);
  const mixed = exportSf2(score({ models: ["6581", "8580"] }), { driver });
  assert.equal(sf2Preferences(parseSf2(mixed.bytes)).model, "6581");
  assert.equal(modelLoss(mixed).length, 1);
});

test("the loss of a model or of NTSC is named only for a target that cannot store it", () => {
  const doc = score({ models: ["8580"], mode: "NTSC" });
  const swm = exportSwm(doc).report.losses.map((l) => l.message ?? l).join("\n");
  assert.match(swm, /The SID model: not stored in an SWM module/);
  assert.match(swm, /The NTSC mode: not stored in an SWM module/);
  // NTSC changes tempo and pitch; the model changes the sound of notes that are all there.
  const severity = (text) => exportSwm(doc).report.losses.find((l) => l.message.includes(text)).severity;
  assert.deepEqual([severity("SID model"), severity("NTSC mode")], ["approx", "lost"]);
  for (const out of [sf2(doc), ct(doc), fur(doc)]) assert.doesNotMatch(out.losses.map((l) => l.message ?? l).join("\n"), /SID model|NTSC mode/);
});

test("a file with the editor's data still loads for the SID Factory II native player", { skip: noDrivers }, () => {
  const driver = fs.readFileSync(path.join(drivers, "sf2driver11_05.prg"));
  const doc = score({ models: ["6581"], mode: "NTSC" });
  const out = exportSf2(doc, { driver }).bytes;
  const project = loadSf2(out);
  assert.equal(project.reason, undefined, project.message);
  assert.deepEqual(sf2Preferences(parseSf2(out)), { model: "6581", region: "NTSC", panned: false, tableTexts: 0 });
});

const clockLoss = (result) => result.report.losses.filter((l) => /neither the PAL nor the NTSC clock/.test(l.message ?? l));

test("a format 240 module states its clock in the chip settings element", () => {
  for (const [clock, mode] of [[0, "NTSC"], [1, "PAL"]]) {
    const back = importFurnace(fur240({ clock }));
    assert.equal(modeOf(back), mode);
    assert.deepEqual(clockLoss(back), []);
  }
});

test("a module without a clock setting is read as PAL and says so", () => {
  for (const bytes of [fur228(), fur240()]) {
    const back = importFurnace(bytes);
    assert.equal(modeOf(back), "PAL");
    assert.equal(clockLoss(back).length, 1);
    assert.deepEqual(clockLoss(importFurnace(bytes, { mode: "NTSC" })), []);
  }
});

test("a model that the export adds is named", () => {
  const added = (out) => out.losses.filter((l) => l.code === "sid-model.added").map((l) => [l.severity, /(6581|8580) is written/.exec(l.message)?.[1]]);
  assert.deepEqual(added(sf2(score({ mode: "NTSC" }))), [["info", "8580"]]);
  assert.deepEqual(added(fur(score())), [["info", "6581"]]);
  const driverValue = parseCheeseCutter(ctFile(smallSong())).sidModel ? "8580" : "6581";
  assert.deepEqual(added(ct(score())), [["info", driverValue]]);
  assert.deepEqual(added(sf2(score())), []);
  for (const out of [sf2, ct, fur]) assert.deepEqual(added(out(score({ models: ["6581"], mode: "NTSC" }))), []);
});

// Pulse and filter programs of driver 11: three bytes per row, set (8X XX frames), add (0X XX frames), jump (7F -- row).
const imported = ({ pulse = {}, filter = {} }) => yaml.parse(importSf2(sf2File({
  // Instrument 1: AD, SR, flags (0x40 runs the filter program), filter row, pulse row, wave row.
  instruments: { 1: [0x09, 0x00, 0x40, 1, 1, 0] },
  wave: { 0: [0x41, 0x00], 1: [0x7f, 0x00] }, pulse, filter,
  sequences: { 0: [0xa1, 0x80, 0x30, 0x7f] }, tracks: [[[0, 0]], [], []],
})).yaml).instruments;
const only = (parsed) => Object.values(parsed)[0];

test("equal steps of a pulse program are joined, and the loop target stays a step of its own", () => {
  const rows = (target) => ({ pulse: { 1: [0x88, 0x00, 0x01], 2: [0x00, 0x10, 0x02], 3: [0x00, 0x10, 0x03], 4: [0x7f, 0x00, target] } });
  // 2 and 3 frames of +16 are one step of 5 frames.
  assert.deepEqual(only(imported(rows(2))).pulsetable, { steps: [{ set: 2048, frames: 1 }, { add: 16, frames: 5 }], loop: 1 });
  assert.deepEqual(only(imported(rows(3))).pulsetable, { steps: [{ set: 2048, frames: 1 }, { add: 16, frames: 2 }, { add: 16, frames: 3 }], loop: 2 });
});

test("a pulse or filter program that does nothing is not written", () => {
  // Empty rows are "add 0": 80 of them are read, and none changes the sound.
  const empty = only(imported({}));
  assert.equal(empty.pulsetable, undefined);
  assert.equal(empty.filtertable, undefined);
  // Setting one width once is the instrument's pulse_width.
  const constant = only(imported({ pulse: { 1: [0x88, 0x00, 0x01], 2: [0x7f, 0x00, 0x02] } }));
  assert.equal(constant.pulsetable, undefined);
  assert.equal(constant.pulse_width, 2048);
});
