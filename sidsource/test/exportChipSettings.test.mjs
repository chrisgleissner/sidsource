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
import { smallSf2 } from "./helpers/sf2Fixtures.mjs";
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
const modelLoss = (result) => result.losses.map((l) => l.message ?? l).filter((m) => /SID model/.test(m));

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
