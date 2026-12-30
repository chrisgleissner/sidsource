// The native adapter of SID-Wizard modules. Needs the SID-Wizard sources (SIDSOURCE_SIDWIZARD_DIR) and 64tass. The modules
// are assembled for these tests from the layout in SWM-spec.src.
import { captureExecution } from "../src/verify/native/execution.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import test from "#test/runner";
import { secondSidAddress, sidWizardAdapter } from "../src/verify/native/adapters/sidwizard.ts";
import { readSidWizard } from "../src/verify/native/adapters/sidwizardContainer.ts";
import { buildSwm, instrumentBytes, P1, P2, HAND, HAND_SWS } from "./helpers/swmKit.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";
import { importGraph, FORBIDDEN_FOR_ADAPTERS } from "./helpers/importGraph.mjs";
import { compareSelf, midiNote, play } from "./helpers/nativeAdapterKit.mjs";

const DIR = toolPath("SIDSOURCE_SIDWIZARD_DIR");
const env = { PATH: process.env.PATH, SIDSOURCE_SIDWIZARD_DIR: DIR };
const have64tass = () => { try { execFileSync("64tass", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } };
const skip = skipUnless("SIDSOURCE_SIDWIZARD_DIR", fs.existsSync(path.join(DIR, "native/sources/exporter.asm")) && have64tass(), "no SID-Wizard sources with exporter.asm, or 64tass is not installed");

const load = async (module) => {
  const project = await sidWizardAdapter.load(module, { env });
  assert.equal(project.reason, undefined, project.message);
  return project;
};

/** The module of `HAND` with another frame speed and, per subtune, the patterns of the two sounding channels. */
const song = ({ speed = 1, subtunes = [[1, 2]], tempos = subtunes.map(() => [0x86, 0x83]) } = {}) => buildSwm({
  speed,
  seqs: subtunes.flatMap(([a, b]) => [[a, 0xff, 0x00], [b, 0xff, 0x00], [0xfe]]),
  patterns: [P1, P2],
  instruments: [instrumentBytes({ name: "LEAD", ad: 0x09, sr: 0xa9 }), instrumentBytes({ name: "PULSE", pulse: 0x800, ad: 0x08, sr: 0xa8, ctrl: 0x19 })],
  subtunes: tempos,
});

test("the adapter imports no SIDWave importer, exporter or parser", () => {
  const graph = importGraph("verify/native/adapters/sidwizard.ts");
  assert.ok(graph.includes("verify/native/adapters/sidwizardContainer.ts"), "the graph follows the imports");
  assert.deepEqual(graph.filter((f) => FORBIDDEN_FOR_ADAPTERS.test(f)), []);
});

test("the container reader takes subtunes, start tempos and instrument settings from the module", () => {
  const module = readSidWizard(song({ speed: 2, subtunes: [[1, 2], [2, 1]] }));
  assert.deepEqual([module.sids, module.frameSpeed, module.subtunes, module.startTempos], [1, 2, 2, [6, 6, 6, 6, 6, 6]]);
  assert.deepEqual(module.instruments.map((i) => [i.control, i.ad, i.sr]), [[0x1a, 0x09, 0xa9], [0x19, 0x08, 0xa8]]);
  assert.equal(readSidWizard(HAND_SWS()).sids, 2);
  const withTempoCommand = buildSwm({ seqs: [[0xb2, 0x01, 0xff, 0x00], [0x02, 0xff, 0x00], [0xfe]], patterns: [P1, P2], instruments: [instrumentBytes()] });
  assert.deepEqual(readSidWizard(withTempoCommand).startTempos, [2, 6, 6]);
  assert.deepEqual([0, 1, 6, 12].map(secondSidAddress), [0xd420, 0xd500, 0xd440, 0xd500]);
});

test("the first note starts after the startup calls, at the project's pitch and tempo", { skip }, async () => {
  const project = await load(HAND());
  assert.equal(project.subtunes.length, 1);
  assert.equal(project.subtunes[0].startupCalls, 2);
  const { registers, gateOns } = play(project.subtunes[0], 120);
  assert.deepEqual([gateOns[0][0], gateOns[1][0]], [3, 3]);
  assert.deepEqual([midiNote(registers[5], 0), midiNote(registers[5], 1)], [60, 64]);
  // One pattern of 8 rows at 6 calls per row on each channel; the two patterns alternate.
  assert.deepEqual(gateOns[0].slice(0, 3), [3, 51, 99]);
  assert.equal(midiNote(registers[53], 0), 64);
});

test("every subtune of a module is loaded with its own music", { skip }, async () => {
  const project = await load(song({ subtunes: [[1, 2], [2, 1]] }));
  assert.equal(project.subtunes.length, 2);
  const [one, two] = project.subtunes.map((s) => play(s, 10));
  assert.deepEqual([midiNote(one.registers[5], 0), midiNote(two.registers[5], 0)], [60, 64]);
});

test("at frame speed 2 the player is called twice per frame by its CIA timer and every second call advances the song", { skip }, async () => {
  const project = await load(song({ speed: 2 }));
  const [subtune] = project.subtunes;
  assert.equal(subtune.image.cyclesPerCall, 63 * 312 / 2);
  assert.equal(subtune.startupCalls, 5);
  assert.deepEqual(play(subtune, 110).gateOns[0].slice(0, 2), [6, 102]);
  assert.equal(captureExecution(subtune.image, { maxCalls: 2 }).ciaTimer, true);
  const result = compareSelf(project, await load(song({ speed: 2 })));
  assert.deepEqual([result.register.status, result.register.level, result.musical.status], ["PASS", "cycle", "PASS"]);
});

test("the declared call interval is the one that the player writes into the CIA timer, at every frame speed", { skip }, async () => {
  for (let speed = 3; speed <= 8; speed++) {
    const [subtune] = (await load(song({ speed }))).subtunes;
    const execution = captureExecution(subtune.image, { maxCalls: 2 });
    assert.deepEqual([execution.failure, execution.ciaTimer], [undefined, true], `frame speed ${speed}`);
  }
});

for (const [name, module, sids] of [["mono", HAND, [0xd400]], ["stereo", HAND_SWS, [0xd400, 0xd420]]]) {
  test(`a ${name} module compared with itself passes over the complete horizon; player, assumptions and restart window`, { skip }, async () => {
    const [first, second] = [await load(module()), await load(module())];
    assert.equal(first.player.name, "SID-Wizard");
    assert.match(first.player.options.exporterSha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(first.subtunes[0].image.sidAddresses, sids);
    assert.deepEqual(first.assumptions.map((a) => a.field), ["clock", "sidModel", "callRate"]);
    assert.equal(first.subtunes[0].restartWindow({ sid: 1, voice: 1, call: 3, attackDecay: 0x09, sustainRelease: 0xa9 }, 1), 2);
    const result = compareSelf(first, second);
    assert.deepEqual([result.register.status, result.register.level, result.musical.status], ["PASS", "cycle", "PASS"]);
    assert.equal(result.musical.subtunes[0].horizon.complete, true);
    // The song repeats after 96 calls; a counter of the player makes the machine state recur only after 16 passes.
    assert.equal(result.musical.subtunes[0].horizon.loopCalls, 1536);
  });
}

test("the restart window follows the control byte of the instrument", { skip }, async () => {
  const window = (await load(song())).subtunes[0].restartWindow;
  assert.equal(window({ sid: 1, voice: 2, call: 3, attackDecay: 0x08, sustainRelease: 0xa8 }, 1), 1);
});

test("failures: missing tool, unknown sources, wrong file", async () => {
  const reasonOf = async (module, over) => (await sidWizardAdapter.load(module, { env: over })).reason;
  assert.equal(await reasonOf(HAND(), {}), "player-unavailable");
  assert.equal(await reasonOf(HAND(), { SIDSOURCE_SIDWIZARD_DIR: "/nonexistent" }), "player-unavailable");
  assert.equal(await reasonOf(Buffer.from("not a module at all"), env), "no-adapter");
  assert.equal(await reasonOf(HAND().subarray(0, 90), env), "unexplained-bytes");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-adapter-test-"));
  try {
    fs.mkdirSync(path.join(dir, "native/sources"), { recursive: true });
    fs.writeFileSync(path.join(dir, "native/sources/exporter.asm"), "; another program\n");
    assert.equal(await reasonOf(HAND(), { PATH: process.env.PATH, SIDSOURCE_SIDWIZARD_DIR: dir }), "player-unverified");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  if (skip) return;
  assert.equal(await reasonOf(HAND(), { PATH: "/nonexistent", SIDSOURCE_SIDWIZARD_DIR: DIR }), "player-unavailable");
  assert.equal((await sidWizardAdapter.load(HAND(), { env, signal: AbortSignal.abort() })).reason, "timeout");
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-adapter-test-"));
  try {
    fs.writeFileSync(path.join(bin, "64tass"), "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    assert.equal(await reasonOf(HAND(), { PATH: bin, SIDSOURCE_SIDWIZARD_DIR: DIR }), "player-failed");
  } finally { fs.rmSync(bin, { recursive: true, force: true }); }
});

test("each subtune starts after the calls of its own tempo", { skip }, async () => {
  const project = await load(song({ subtunes: [[1, 2], [1, 2]], tempos: [[0x86, 0x83], [0x82, 0x82]] }));
  assert.deepEqual(project.subtunes.map((s) => s.startupCalls), [2, 1]);
});

test("the SID model is stated as an assumption", { skip }, async () => {
  const project = await load(HAND_SWS());
  assert.deepEqual(project.subtunes[0].image.sidModels, ["6581", "6581"]);
  assert.equal(project.assumptions.find((a) => a.field === "sidModel")?.value, "6581");
});

test("an assembler that writes another exporter is refused", { skip }, async () => {
  const real = (process.env.PATH ?? "").split(path.delimiter).map((d) => path.join(d, "64tass")).find((f) => fs.existsSync(f));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-64tass-"));
  try {
    fs.writeFileSync(path.join(dir, "64tass"), `#!/bin/sh\n'${real}' "$@" || exit 1\nprintf x >> exporter.prg\n`, { mode: 0o755 });
    const result = await sidWizardAdapter.load(HAND(), { env: { ...env, PATH: `${dir}${path.delimiter}${env.PATH}` } });
    assert.equal(result.reason, "player-unverified");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
