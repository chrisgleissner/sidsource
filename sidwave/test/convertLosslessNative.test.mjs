// `convert --require` and `--lossless` with the editors' own players: gt2reloc (GT2RELOC), the SID-Wizard sources
// (SIDWAVE_SIDWIZARD_DIR) with 64tass, the SID Factory II drivers (SIDWAVE_SF2_DIR) and CheeseCutter's player.
import test from "#test/runner";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../src/cli.ts";
import { parseSidwave } from "../src/sidwave.js";
import { exportSf2 } from "../src/interchange/sf2Export.ts";
import { exportCheeseCutter } from "../src/interchange/cheesecutterExport.ts";
import { verifyConversion } from "../src/verify/native/verifyConversion.ts";
import { gts } from "./helpers/gtFixtures.mjs";
import { HAND, HAND_SWS, P1, P2, buildSwm, instrumentBytes } from "./helpers/swmKit.mjs";
import { CHIP_C64_6581, writeFurnace } from "../src/interchange/furnace.js";
import { buildCtPlayer } from "./helpers/ctPlayerBuild.mjs";
import { score } from "./helpers/nativeAdapterSongs.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";

const GT2RELOC = toolPath("GT2RELOC");
const SIDWIZARD = toolPath("SIDWAVE_SIDWIZARD_DIR");
const env = { PATH: process.env.PATH, GT2RELOC, SIDWAVE_SIDWIZARD_DIR: SIDWIZARD };
const have64tass = () => { try { execFileSync("64tass", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } };
const noGt = skipUnless("GT2RELOC", fs.existsSync(GT2RELOC), `gt2reloc not found at ${GT2RELOC}`);
const noSwm = skipUnless("SIDWAVE_SIDWIZARD_DIR", fs.existsSync(path.join(SIDWIZARD, "native/sources/exporter.asm")) && have64tass(), "no SID-Wizard sources, or 64tass is not installed");
const DRIVER = path.join(toolPath("SIDWAVE_SF2_DIR"), "SIDFactoryII/drivers/sf2driver11_05.prg");
const noSf2 = skipUnless("SIDWAVE_SF2_DIR", fs.existsSync(DRIVER), "the SID Factory II drivers are not available");
const ctDriver = buildCtPlayer();
const noCt = skipUnless("SIDWAVE_CHEESECUTTER_DIR", Boolean(ctDriver), "the CheeseCutter sources or a C compiler are not available");

/** A file compared with itself, with every guarantee that compares executions. */
async function itself(bytes, format) {
  const file = { bytes: Buffer.from(bytes), format, name: "song" };
  const require = ["project", "musical", "register", "audio"].map((guarantee) => ({ guarantee }));
  const report = await verifyConversion(file, file, { env, require });
  assert.equal(report.verdict, "PASS", JSON.stringify(report.guarantees));
  assert.equal(report.guarantees.register.level, "cycle");
  assert.ok(report.guarantees.audio.compared > 40_000);
  assert.ok(report.environment.players.reference.sha256);
}

test("a GoatTracker song passes against itself, audio included", { skip: noGt }, () => itself(gts(), "goattracker"));
test("a SID-Wizard module passes against itself, audio included", { skip: noSwm }, () => itself(HAND(), "sidwizard"));
test("a stereo SID-Wizard module passes against itself, audio included", { skip: noSwm }, () => itself(HAND_SWS(), "sidwizard"));
test("a SID-Wizard module at frame speed 2 loads a CIA timer and is INCONCLUSIVE", { skip: noSwm }, async () => {
  const bytes = buildSwm({
    speed: 2, seqs: [[1, 0xff, 0x00], [2, 0xff, 0x00], [0xfe]], patterns: [P1, P2],
    instruments: [instrumentBytes({ name: "LEAD" }), instrumentBytes({ name: "PULSE", pulse: 0x800 })],
  });
  const file = { bytes: Buffer.from(bytes), format: "sidwizard", name: "song.swm" };
  const report = await verifyConversion(file, file, { env, require: [{ guarantee: "musical" }] });
  assert.deepEqual([report.verdict, report.guarantees.musical.reason], ["INCONCLUSIVE", "unsupported-runtime"], JSON.stringify(report.guarantees.musical));
  assert.match(report.guarantees.musical.message, /CIA timer at \$dc0/);
});
test("a SID Factory II song passes against itself, audio included", { skip: noSf2 }, () =>
  itself(exportSf2(parseSidwave(score(1)), { driver: fs.readFileSync(DRIVER) }).bytes, "sf2"));
test("a CheeseCutter song passes against itself, audio included", { skip: noCt }, () =>
  itself(exportCheeseCutter(parseSidwave(score(1)), { driver: ctDriver }).bytes, "cheesecutter"));

const regdump = process.env.FURNACE_REGDUMP;
const noFurnace = skipUnless("FURNACE_REGDUMP", Boolean(regdump) && fs.existsSync(regdump), "FURNACE_REGDUMP does not name furnace-regdump");

test("a Furnace module against itself passes the checks but no required one, because its horizon is limited", { skip: noFurnace }, async () => {
  const bytes = writeFurnace({
    name: "verify fixture", author: "SIDWave", chip: CHIP_C64_6581, speed: 6, tickRate: 985_248 / 19_656, patternLength: 16, orders: [[0, 0, 0]],
    instruments: [{ name: "saw", flags1: 2, flags2: 0, ad: 0x00, sr: 0xf0, duty: 2048 }],
    patterns: [0, 1, 2].map((channel) => [Array.from({ length: 16 }, (_, row) => ({ note: channel === 0 && row === 0 ? 117 : -1, ins: 0, vol: -1 }))]),
  });
  const file = { bytes, format: "furnace", name: "song.fur" };
  const report = await verifyConversion(file, file, { env: { PATH: process.env.PATH, FURNACE_REGDUMP: regdump }, require: [{ guarantee: "musical" }, { guarantee: "audio" }] });
  assert.equal(report.verdict, "INCONCLUSIVE", JSON.stringify(report.guarantees));
  assert.deepEqual([report.guarantees.musical.reason, report.guarantees.register.status, report.guarantees.audio.reason], ["horizon-limited", "PASS", "no-adapter"]);
});

test("GoatTracker to SID-Wizard: the checks run, the differences are reported and --require writes nothing", { skip: noGt || noSwm }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-lossless-"));
  fs.writeFileSync(path.join(dir, "song.sng"), gts());
  const run = async (args) => {
    const out = [], err = [];
    const code = await runCli(args, { cwd: dir, env, out: (t) => out.push(t), err: (t) => err.push(t), outBytes: () => {} });
    return { code, out: out.join(""), err: err.join("") };
  };
  const reported = await run(["convert", "song.sng", "song.swm", "--verify-native", "--report", "report.json"]);
  assert.equal(reported.code, 0, reported.err);
  const report = JSON.parse(fs.readFileSync(path.join(dir, "report.json")));
  assert.deepEqual(["project", "musical", "register"].map((name) => report.guarantees[name].status), ["FAIL", "FAIL", "FAIL"]);
  // GoatTracker starts its first row after 7 calls, SID-Wizard after 2.
  assert.deepEqual(report.subtunes.map((s) => [s.alignment, s.horizon.complete]), [[-5, true]]);
  assert.equal(report.environment.players.candidate.name, "SID-Wizard");
  const required = await run(["convert", "song.sng", "other.swm", "--require", "musical"]);
  assert.equal(required.code, 1, required.err);
  assert.equal(fs.existsSync(path.join(dir, "other.swm")), false);
});
