// The native adapter of GoatTracker and GTUltra songs. Needs the gt2reloc of each editor, built next to its sources
// (GT2RELOC, GTULTRA_RELOC; scripts/fetch-differential-tools.mjs). The song files are written for these tests.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import test from "#test/runner";
import { goatTrackerAdapter, GOATTRACKER_EDITOR, gtCyclesPerCall, gtDefaultTempo } from "../src/verify/native/adapters/goattracker.ts";
import { readGoatTracker } from "../src/verify/native/adapters/goattrackerContainer.ts";
import { captureExecution } from "../src/verify/native/execution.ts";
import { compareRegister } from "../src/verify/native/compareRegister.ts";
import { gts, VERSIONS } from "./helpers/gtFixtures.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";
import { importGraph, FORBIDDEN_FOR_ADAPTERS } from "./helpers/importGraph.mjs";
import { compareSelf, midiNote, play } from "./helpers/nativeAdapterKit.mjs";

const GT2RELOC = toolPath("GT2RELOC");
const GTULTRA = process.env.GTULTRA_RELOC;
const env = { ...process.env, GT2RELOC, GTULTRA_RELOC: GTULTRA };
const noGt = skipUnless("GT2RELOC", fs.existsSync(GT2RELOC), `gt2reloc not found at ${GT2RELOC}`);
const noUltra = skipUnless("GTULTRA_RELOC", Boolean(GTULTRA) && fs.existsSync(GTULTRA), "GTULTRA_RELOC does not name the gt2reloc of a GTUltra build");

const load = async (song, over = env) => {
  const project = await goatTrackerAdapter.load(song, { env: over });
  assert.equal(project.reason, undefined, project.message);
  return project;
};

test("the adapter imports no SIDWave importer, exporter or parser", () => {
  const graph = importGraph("verify/native/adapters/goattracker.ts");
  assert.ok(graph.includes("verify/native/adapters/goattrackerContainer.ts"), "the graph follows the imports");
  assert.deepEqual(graph.filter((f) => FORBIDDEN_FOR_ADAPTERS.test(f)), []);
});

test("the container reader takes restart settings, the default tempo and GTUltra's settings from the file", () => {
  for (const [magic, fixture] of Object.entries(VERSIONS)) {
    const song = readGoatTracker(fixture());
    assert.deepEqual([song.magic, song.channels, song.instruments[1].ad, song.instruments[1].gateTimer], [magic, 3, 0x08, 2]);
    assert.equal(gtDefaultTempo(song, 1), 5);
  }
  assert.deepEqual([gtCyclesPerCall("PAL", 1), gtCyclesPerCall("NTSC", 1), gtCyclesPerCall("PAL", 2)], [19656, 17095, 9828]);
  // Settings block: multiplier 2, NTSC, six channels; 63 instruments are not needed to read it.
  const block = [0x1f, 0, 1, 1, 1, 0, 0x00, 0x0f, 0, 0, 2, 0, 0, 0, 6, 0, 0, 0, 0];
  const song = readGoatTracker(Buffer.concat([gts("GTS5", { songs: [[0, 1, 2, 0, 1, 2]] }), Buffer.from(block)]));
  assert.deepEqual([song.channels, song.settings], [6, { ntsc: true, sidModel: "6581", adParam: 0x0f00, multiplier: 2, channels: 6 }]);
});

for (const [magic, fixture] of Object.entries(VERSIONS)) {
  test(`${magic}: the first note starts after the startup calls, at the project's pitch and tempo`, { skip: noGt }, async () => {
    const project = await load(fixture());
    assert.equal(project.subtunes.length, 1);
    assert.equal(project.subtunes[0].startupCalls, 7);
    const { registers, gateOns } = play(project.subtunes[0], 110);
    // Rows of 6 calls; the melody sets notes on rows 0, 4, 8 and 12 (C4, E4, G4, C5), the bass on 0 and 4.
    assert.deepEqual(gateOns[0].slice(0, 5), [8, 32, 56, 80, 104]);
    assert.equal(gateOns[1][0], 8);
    assert.deepEqual(gateOns[0].slice(0, 4).map((call) => midiNote(registers[call + 2], 0)), [60, 64, 67, 72]);
    assert.equal(midiNote(registers[10], 1), 36);
  });
}

test("a project compared with itself passes over the complete horizon; player, assumptions and restart window", { skip: noGt }, async () => {
  const [first, second] = [await load(gts()), await load(gts())];
  assert.deepEqual([first.player.name, first.player.version, first.player.options.buffered], ["GoatTracker", "2.77", false]);
  assert.match(first.player.options.binarySha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(first.assumptions.map((a) => a.field), ["clock", "callRate", "speedMultiplier", "hardRestartAdsr", "sidModel"]);
  const window = first.subtunes[0].restartWindow;
  assert.equal(window({ sid: 1, voice: 1, call: 8, attackDecay: 0x09, sustainRelease: 0xa4 }, 1), 2);
  assert.equal(window({ sid: 1, voice: 1, call: 8, attackDecay: 0x12, sustainRelease: 0x34 }, 1), 0);
  const result = compareSelf(first, second);
  assert.deepEqual([result.register.status, result.register.level, result.musical.status], ["PASS", "cycle", "PASS"]);
  assert.equal(result.musical.subtunes[0].horizon.complete, true);
  assert.equal(result.musical.subtunes[0].horizon.loopCalls, 96, "the state recurs after one pass of the 16 rows");
});

test("every subtune of a song is loaded with its own music", { skip: noGt }, async () => {
  const project = await load(gts("GTS5", { songs: [[0, 1, 2], [1, 0, 2]] }));
  assert.equal(project.subtunes.length, 2);
  const [one, two] = project.subtunes.map((s) => play(s, 20));
  assert.deepEqual([midiNote(one.registers[10], 0), midiNote(two.registers[10], 0)], [60, 36]);
});

test("instrument 63 sets the start tempo", { skip: noGt }, async () => {
  // 63 instruments, of which the last has attack/decay 9 and no wave table: nine calls per row.
  const plain = gts();
  const countAt = 100 + 1 + 3 * 4;
  const extra = Array.from({ length: 61 }, (_, i) => [i === 60 ? 9 : 0, 0, 0, 0, 0, 0, 0, 0, 0, ...new Array(16).fill(0)]).flat();
  const afterTwo = countAt + 1 + 2 * 25;
  const song = Buffer.concat([plain.subarray(0, countAt), Buffer.from([63]), plain.subarray(countAt + 1, afterTwo), Buffer.from(extra), plain.subarray(afterTwo)]);
  const project = await load(song);
  assert.equal(project.subtunes[0].startupCalls, 10);
  assert.deepEqual(play(project.subtunes[0], 50).gateOns[0].slice(0, 2), [11, 47]);
});

test("GTUltra plays a stereo song with its own player", { skip: noUltra }, async () => {
  const song = gts("GTS5", { songs: [[0, 1, 2, 1, 0, 2]] });
  const [first, second] = [await load(song), await load(song)];
  assert.deepEqual([first.player.name, first.player.options.buffered, first.subtunes[0].image.sidAddresses], ["GTUltra", true, [0xd400, 0xd420]]);
  const { registers, gateOns } = play(first.subtunes[0], 40);
  const start = first.subtunes[0].startupCalls + 1;
  assert.deepEqual([gateOns[0][0], gateOns[3][0], gateOns[4][0]], [start, start, start]);
  assert.deepEqual([midiNote(registers[start + 2], 0), midiNote(registers[start + 2], 3), midiNote(registers[start + 2], 4)], [60, 36, 60]);
  const result = compareSelf(first, second);
  assert.deepEqual([result.register.status, result.musical.status, result.musical.subtunes[0].horizon.complete], ["PASS", "PASS", true]);
});

test("failures: missing tool, unknown sources, failing relocator, wrong file", async () => {
  const reasonOf = async (song, over) => (await goatTrackerAdapter.load(song, { env: over })).reason;
  assert.equal(await reasonOf(gts(), {}), "player-unavailable");
  assert.equal(await reasonOf(gts(), { GT2RELOC: "/nonexistent/linux/gt2reloc" }), "player-unavailable");
  assert.equal(await reasonOf(gts("GTS5", { songs: [[0, 1, 2, 0, 1, 2]] }), { GT2RELOC }), "player-unavailable", "a stereo song needs GTUltra");
  assert.equal(await reasonOf(Buffer.from("PSID nonsense"), env), "no-adapter");
  assert.equal(await reasonOf(gts().subarray(0, 130), env), "unexplained-bytes");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-adapter-test-"));
  try {
    const binary = path.join(dir, "linux", "gt2reloc");
    fs.mkdirSync(path.dirname(binary));
    fs.writeFileSync(binary, "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    assert.equal(await reasonOf(gts(), { GT2RELOC: binary }), "player-unverified", "no sources next to the binary");
    if (!noGt) {
      fs.cpSync(path.join(path.dirname(GT2RELOC), "..", "src"), path.join(dir, "src"), { recursive: true, filter: (f) => fs.statSync(f).isDirectory() || GOATTRACKER_EDITOR.sources.includes(path.basename(f)) });
      assert.equal(await reasonOf(gts(), { GT2RELOC: binary }), "player-failed");
      assert.equal((await goatTrackerAdapter.load(gts(), { env, signal: AbortSignal.abort() })).reason, "timeout");
      fs.appendFileSync(path.join(dir, "src", "player.s"), ";\n");
      assert.equal(await reasonOf(gts(), { GT2RELOC: binary }), "player-unverified");
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/** The editor settings that GTUltra appends: PAL, single speed, three channels, and the SID model. */
const ultraSong = (model) => Buffer.concat([gts(), Buffer.from([0x1f, 1, 1, 1, 0, model, 0x00, 0x0f, 0, 0, 1, 0, 0, 0, 3, 0, 0, 0, 1])]);

test("the container reader counts the subtunes that the editor stores and reads GTUltra's SID model", () => {
  const stored = (songs) => readGoatTracker(gts("GTS5", { songs })).subtunes;
  assert.deepEqual(stored([[0, 1, 2], [0, null, 2], [1, 0, 2]]), [true, false, true]);
  assert.deepEqual(stored([[0, 1, 2], [null, null, null], [0, null, 2]]), [true]);
  assert.deepEqual([0, 1].map((model) => readGoatTracker(ultraSong(model)).settings.sidModel), ["6581", "8580"]);
});

test("a subtune that the relocator leaves out is a failure that names it; an empty one behind the last is none", { skip: noGt }, async () => {
  const failed = await goatTrackerAdapter.load(gts("GTS5", { songs: [[0, 1, 2], [0, null, 2], [1, 0, 2]] }), { env });
  assert.equal(failed.reason, "player-failed");
  assert.match(failed.message, /2 of 3 subtunes; subtune 2 of the file has an empty voice/);
  const project = await load(gts("GTS5", { songs: [[0, 1, 2], [null, null, null]] }));
  assert.equal(project.subtunes.length, 1);
});

test("a relocator that copies one PSID for every song is refused", { skip: noGt }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-adapter-test-"));
  try {
    const src = path.join(path.dirname(GT2RELOC), "..", "src");
    fs.cpSync(src, path.join(dir, "src"), { recursive: true, filter: (f) => fs.statSync(f).isDirectory() || GOATTRACKER_EDITOR.sources.includes(path.basename(f)) });
    const psid = path.join(dir, "fixed.sid");
    fs.writeFileSync(path.join(dir, "fixed.sng"), gts());
    execFileSync(GT2RELOC, [path.join(dir, "fixed.sng"), psid], { env: { HOME: dir, SDL_VIDEODRIVER: "dummy", SDL_AUDIODRIVER: "dummy" }, stdio: "ignore" });
    const binary = path.join(dir, "linux", "gt2reloc");
    fs.mkdirSync(path.dirname(binary));
    fs.writeFileSync(binary, `#!/bin/sh\ncp '${psid}' "$2"\n`, { mode: 0o755 });
    for (const song of [gts(), gts("GTS5", { songs: [[1, 0, 2]] })]) {
      assert.equal((await goatTrackerAdapter.load(song, { env: { ...env, GT2RELOC: binary } })).reason, "player-unverified");
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a GTUltra song plays on the SID model that it stores, and songs for different models are not compared as equal", { skip: noUltra }, async () => {
  const [old, young] = [await load(ultraSong(0)), await load(ultraSong(1))];
  assert.deepEqual([old, young].map((p) => [p.subtunes[0].image.sidModels, p.assumptions]), [[["6581"], []], [["8580"], []]]);
  const run = (p) => captureExecution(p.subtunes[0].image);
  assert.equal(compareRegister([{ index: 1, alignment: 0, reference: run(old), candidate: run(young) }]).reason, "environment-mismatch");
});

test("a plain song states that its SID model is assumed", { skip: noGt }, async () => {
  const project = await load(gts());
  assert.deepEqual(project.subtunes[0].image.sidModels, ["6581"]);
  assert.equal(project.assumptions.find((a) => a.field === "sidModel")?.value, "6581");
});
