// `convert --verify-native`, `--require`, `--lossless` and `--explain` (doc/conversion-guarantees.md). The players here
// are small routines of the test; the tests with the editors' own players are in convertLosslessNative.test.mjs.
import test from "#test/runner";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../src/cli.ts";
import { convert } from "../src/interchange/convert.ts";
import { verifyConversion } from "../src/verify/native/verifyConversion.ts";
import { renderReport, reportJson } from "../src/verify/native/report.ts";
import { goatTrackerAdapter } from "../src/verify/native/adapters/goattracker.ts";
import { gts } from "./helpers/gtFixtures.mjs";
import { fakeAdapter, note } from "./helpers/fakeNative.mjs";
import { script } from "./helpers/verifyNativeKit.mjs";

/** A GoatTracker file that a conversion to GoatTracker reproduces byte for byte. */
// Written from the score, so that it differs from gts(): GoatTracker to GoatTracker would return gts() unchanged.
const SONG = Buffer.from((await convert((await convert(gts(), { to: "sidwave" })).output, { from: "sidwave", to: "goattracker" })).output);
const file = (bytes = SONG, format = "goattracker", name = "song.sng") => ({ bytes, format, name });
const CHANGED = Buffer.concat([SONG, Buffer.from([1])]);
const isOutput = (bytes) => bytes.length !== SONG.length;
/** The adapter plays the source with `note()` and the other file with `output`. */
const players = (output = {}) => [fakeAdapter("goattracker", (bytes) => (isOutput(bytes) ? output : {}))];
const verify = (options = {}, output = file(CHANGED), source = file()) => verifyConversion(source, output, { env: {}, adapters: players(), ...options });
const req = (...names) => names.map((n) => { const [guarantee, level] = n.split(":"); return { guarantee, ...(level ? { level } : {}) }; });
const statuses = (report, ...names) => names.map((n) => report.guarantees[n].status);

test("an identical project passes project, musical and register over a complete horizon", async () => {
  const report = await verify({ lossless: true }, file());
  assert.equal(report.verdict, "PASS", JSON.stringify(report.guarantees));
  assert.deepEqual(statuses(report, "project", "musical", "register", "audio", "binary"), ["PASS", "PASS", "PASS", "NOT_RUN", "NOT_RUN"]);
  assert.equal(report.guarantees.register.level, "cycle");
  assert.deepEqual(report.subtunes.map((s) => [s.alignment, s.horizon.complete, s.horizon.basis]), [[0, true, "recurrence"]]);
  assert.deepEqual(report.required, ["project", "musical"]);
});

test("--verify-native alone reports and requires nothing", async () => {
  const report = await verify({ adapters: players({ play: note({ high: 0x30 }) }) });
  assert.equal(report.verdict, "NOT_RUN");
  assert.equal(report.guarantees.musical.status, "FAIL");
});

test("a changed pitch fails musical and register with a counterexample", async () => {
  const report = await verify({ require: req("musical"), adapters: players({ play: note({ high: 0x30 }) }) });
  assert.equal(report.verdict, "FAIL");
  assert.equal(report.guarantees.musical.firstDivergence.expected, 0x2000);
  assert.equal(report.guarantees.register.status, "FAIL");
});

test("register:cycle is not reached by writes that only arrive later within the call", async () => {
  const adapters = players({ play: note({ before: "  nop" }) });
  const loose = await verify({ require: req("register"), adapters });
  assert.deepEqual([loose.verdict, loose.guarantees.register.level], ["PASS", "call"]);
  assert.equal((await verify({ require: req("register:call"), adapters })).verdict, "PASS");
  const strict = await verify({ require: req("register:cycle"), adapters });
  assert.deepEqual([strict.verdict, strict.guarantees.register.status, strict.guarantees.register.level], ["FAIL", "FAIL", "call"]);
});

test("--lossless fails on an approximated property without running a player", async () => {
  let loads = 0;
  const adapters = [{ format: "goattracker", load: async () => { loads++; throw new Error("must not run"); } }];
  for (const severity of ["approx", "lost"]) {
    const report = await verify({ lossless: true, adapters, losses: [{ stage: "write", code: "note", severity, count: 1, message: "x" }] });
    assert.equal(report.verdict, "FAIL");
    assert.deepEqual(statuses(report, "project", "musical", "register"), ["NOT_RUN", "NOT_RUN", "NOT_RUN"]);
    assert.equal(report.losses.length, 1);
  }
  assert.equal(loads, 0);
});

const RAM_COUNTER = { play: note({ before: "  inc $2000\n  bne go\n  inc $2001\ngo:" }) };
const reasons = [
  ["no-adapter", { adapters: [] }],
  ["player-unavailable", { adapters: [goatTrackerAdapter] }],
  ["player-unverified", { adapters: players({ failure: { reason: "player-unverified", message: "wrong hash" } }) }],
  ["player-failed", { adapters: players({ play: "  .byte 2" }) }],
  ["unsupported-runtime", { adapters: players({ play: "  lda $d012\n  rts" }) }],
  ["timeout", { timeLimitMs: -1 }],
  ["environment-mismatch", { adapters: [fakeAdapter("goattracker", (bytes) => ({ sidModels: [isOutput(bytes) ? "8580" : "6581"] }))] }],
  ["horizon-limited", { adapters: [fakeAdapter("goattracker", () => RAM_COUNTER)], limitCalls: 200 }],
  ["empty-comparison", { adapters: [fakeAdapter("goattracker", () => ({ play: note({ gate: 0x20 }) }))] }],
];
for (const [reason, options] of reasons) {
  test(`a required check that cannot decide is INCONCLUSIVE with the reason ${reason}`, async () => {
    const report = await verify({ require: req("musical"), ...options });
    assert.equal(report.verdict, "INCONCLUSIVE", JSON.stringify(report.guarantees.musical));
    assert.equal(report.guarantees.musical.reason, reason);
  });
}

test("a limited horizon leaves a check PASS unless it is required", async () => {
  const report = await verify({ adapters: [fakeAdapter("goattracker", () => RAM_COUNTER)], limitCalls: 200 });
  assert.equal(report.guarantees.musical.status, "PASS");
  assert.equal(report.subtunes[0].horizon.complete, false);
});

test("a subtune that only one side has is reported and never passes", async () => {
  for (const [a, b] of [[2, 1], [1, 2]]) {
    const report = await verify({ require: req("musical"), adapters: [fakeAdapter("goattracker", (bytes) => ({ subtunes: isOutput(bytes) ? b : a }))] });
    assert.equal(report.verdict, "INCONCLUSIVE");
    assert.deepEqual(report.subtunes.map((s) => s.index), [1, 2]);
    assert.match(report.guarantees.musical.message, /subtune 2 exists only/);
  }
});

test("bytes of a project that no element explains, and targets without a project reader, are INCONCLUSIVE", async () => {
  const project = (report) => [report.verdict, report.guarantees.project.reason];
  assert.deepEqual(project(await verify({ require: req("project") })), ["INCONCLUSIVE", "unexplained-bytes"]);
  assert.deepEqual(project(await verify({ require: req("project") }, file(SONG, "midi", "song.mid"))), ["INCONCLUSIVE", "no-adapter"]);
});

test("audio passes for the same player and fails for a changed one; perceptual is approximate", async () => {
  const same = await verify({ require: req("audio", "perceptual") }, file());
  assert.deepEqual(statuses(same, "audio", "perceptual"), ["PASS", "PASS"], JSON.stringify(same.guarantees));
  assert.ok(same.guarantees.audio.compared > 40_000);
  assert.equal(same.guarantees.perceptual.approximate, true);
  const other = await verify({ require: req("audio"), adapters: players({ play: note({ high: 0x30 }) }) });
  assert.deepEqual([other.verdict, other.guarantees.audio.status], ["FAIL", "FAIL"]);
  assert.ok(other.guarantees.audio.firstDifference.sample > 0);
});

test("audio is INCONCLUSIVE when the engine does not play the captured writes", async () => {
  const createEngine = () => ({ id: "silent", version: "0", trace: async () => ({ records: new Float64Array(0), samples: new Int16Array(10) }) });
  const report = await verify({ require: req("audio"), createEngine }, file());
  assert.deepEqual([report.verdict, report.guarantees.audio.reason], ["INCONCLUSIVE", "unsupported-runtime"]);
});

test("perceptual is INCONCLUSIVE when a complete silent capture has no windows to compare", async () => {
  const adapters = [fakeAdapter("goattracker", () => ({ play: "  rts" }))];
  const same = file();
  const report = await verify({ require: req("audio", "perceptual"), adapters }, same, same);
  assert.deepEqual([report.guarantees.audio.status, report.guarantees.perceptual.status], ["PASS", "INCONCLUSIVE"]);
  assert.equal(report.guarantees.perceptual.reason, "empty-comparison");
  assert.equal(report.guarantees.perceptual.compared, 0);
  assert.equal(report.verdict, "INCONCLUSIVE");
});

test("an error without a reason code is not turned into a result", async () => {
  const adapters = [{ format: "goattracker", load: async () => { throw new TypeError("broken adapter"); } }];
  await assert.rejects(verify({ require: req("musical"), adapters }), /broken adapter/);
});

test("the report is the same for the same input and holds no absolute path; the readable form has the same results", async () => {
  const options = { require: req("musical"), adapters: [goatTrackerAdapter], env: { GT2RELOC: "/nonexistent/dir/gt2reloc" } };
  const source = file(SONG, "goattracker", "/some/where/song.sng");
  const [a, b] = [await verify(options, file(CHANGED), source), await verify(options, file(CHANGED), source)];
  assert.equal(reportJson(a), reportJson(b));
  assert.doesNotMatch(reportJson(a), /nonexistent|\/some\/where|null/);
  assert.equal(a.source.file, "song.sng");
  assert.match(a.guarantees.musical.message, /gt2reloc cannot be read/);
  const text = renderReport(a);
  assert.match(text.split("\n")[0], /^verification: INCONCLUSIVE \(required: musical\).*musical INCONCLUSIVE \[player-unavailable\].*register INCONCLUSIVE \[player-unavailable\] \(level none\)/);
  assert.ok(text.includes(a.guarantees.musical.message) && text.includes(a.output.sha256));
});

/** A side as the Furnace adapter returns it: an execution instead of a machine image, without a time inside a call. */
const furnaceSide = (frequency = 0x20) => ({
  format: "furnace",
  async capture() {
    const calls = [[[24, 15], [5, 0x22], [6, 0xa9]], [[1, frequency], [4, 0x41]], [[0, 1]], [[4, 0x40]]];
    const execution = script(calls.map((writes, n) => writes.map(([register, value]) => [register, value, 0])), { timing: "call", sidModels: ["6581"] });
    return { player: { name: "furnace", version: "1", sha256: "0".repeat(64), options: {} }, subtunes: [{ execution, startupCalls: 0, restartWindow: () => 0 }], assumptions: [] };
  },
});
const furnace = (bytes) => file(bytes, "furnace", "song.fur");

test("Furnace sides are compared over a limited horizon and have no audio", async () => {
  const options = { require: req("musical", "register", "audio"), adapters: [furnaceSide()] };
  const report = await verify(options, furnace(CHANGED), furnace(SONG));
  assert.equal(report.verdict, "INCONCLUSIVE", JSON.stringify(report.guarantees));
  assert.deepEqual(["musical", "register", "audio"].map((n) => report.guarantees[n].reason), ["horizon-limited", "horizon-limited", "no-adapter"]);
  assert.equal(report.guarantees.register.level, "call");
  const cycle = await verify({ ...options, require: req("register:cycle") }, furnace(CHANGED), furnace(SONG));
  assert.deepEqual([cycle.verdict, cycle.guarantees.register.level, cycle.guarantees.register.reason],
    ["INCONCLUSIVE", "call", "unsupported-runtime"]);
  assert.equal(cycle.guarantees.register.firstDivergence.cycle, undefined);
  assert.equal(report.subtunes[0].horizon.complete, false);
  assert.deepEqual([report.environment.clock.callSource, report.environment.emulator.register.name, report.environment.startup], ["engine-tick", "script", undefined]);
  assert.doesNotMatch(renderReport(report), /undefined/);
  let n = 0;
  const changing = [{ format: "furnace", capture: () => furnaceSide(n++ ? 0x30 : 0x20).capture() }];
  assert.equal((await verify({ require: req("musical"), adapters: changing }, furnace(CHANGED), furnace(SONG))).verdict, "FAIL");
});

test("the Furnace adapter is registered", async () => {
  const report = await verifyConversion(furnace(SONG), furnace(CHANGED), { env: {}, require: req("musical") });
  assert.deepEqual([report.guarantees.musical.reason, report.guarantees.musical.message], ["player-unavailable", "reference: FURNACE_REGDUMP is not set"]);
});

/** A player whose file stores `stored`, or that stores no model and assumes `assumed`. */
const modelled = (pick) => [{
  format: "goattracker",
  async load(bytes) {
    const { stored, assumed } = pick(bytes);
    const project = await fakeAdapter("goattracker", () => (stored || assumed ? { sidModels: [stored ?? assumed] } : {})).load(bytes);
    return { ...project, assumptions: assumed ? [{ field: "sidModel", value: assumed, reason: "r" }] : [] };
  },
}];
const models = (report) => [report.environment.sids.map((s) => s.model), report.environment.assumptions.map((a) => [a.side, a.field, a.value])];

test("V24: a side that assumes the SID model takes the stored one, on either side", async () => {
  const bySide = (source, output) => modelled((bytes) => (isOutput(bytes) ? output : source));
  for (const [source, output, side] of [
    [{ stored: "8580" }, { assumed: "6581" }, "candidate"], [{ assumed: "6581" }, { stored: "8580" }, "reference"],
    [{ stored: "8580" }, {}, "candidate"], [{}, { stored: "8580" }, "reference"],
  ]) {
    const report = await verify({ require: req("musical", "audio"), adapters: bySide(source, output) });
    assert.equal(report.verdict, "PASS", JSON.stringify(report.guarantees));
    assert.deepEqual(models(report), [["8580"], [[side, "sidModel", "8580"]]]);
  }
  const both = await verify({ require: req("musical", "audio"), adapters: bySide({ assumed: "8580" }, { assumed: "6581" }) });
  assert.equal(both.verdict, "PASS", JSON.stringify(both.guarantees));
  assert.deepEqual(models(both), [["8580"], [["reference", "sidModel", "8580"], ["candidate", "sidModel", "8580"]]]);
  const stored = await verify({ require: req("musical"), adapters: bySide({ stored: "8580" }, { stored: "6581" }) });
  assert.deepEqual([stored.verdict, stored.guarantees.musical.reason], ["INCONCLUSIVE", "environment-mismatch"]);
});

test("V74: the report lists the assumptions of both sides", async () => {
  const assuming = [{
    format: "goattracker",
    load: async (bytes) => ({ ...(await fakeAdapter("goattracker", () => ({ sidModels: ["6581"] })).load(bytes)), assumptions: [{ field: "clock", value: "PAL", reason: isOutput(bytes) ? "o" : "s" }] }),
  }];
  const report = await verify({ adapters: assuming });
  assert.deepEqual(report.environment.assumptions.map((a) => [a.side, a.reason]), [["reference", "s"], ["candidate", "o"]]);
});

// The command line.

async function run(args, extra = {}) {
  const dir = extra.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-lossless-"));
  if (!extra.dir) fs.writeFileSync(path.join(dir, "song.sng"), SONG);
  const out = [], err = [];
  const code = await runCli(args, { cwd: dir, out: (t) => out.push(t), err: (t) => err.push(t), outBytes: () => {}, env: {}, nativeAdapters: [fakeAdapter("goattracker")], ...extra.io });
  return { code, dir, out: out.join(""), err: err.join(""), files: fs.readdirSync(dir).sort() };
}
const failing = { nativeAdapters: [{ format: "goattracker", load: async () => ({ reason: "player-failed", message: "no" }) }] };
const withOld = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-lossless-"));
  fs.writeFileSync(path.join(dir, "song.sng"), SONG);
  fs.writeFileSync(path.join(dir, "out.sng"), "old");
  fs.writeFileSync(path.join(dir, "score.yaml"), "old");
  return dir;
};
const read = (dir, name) => fs.readFileSync(path.join(dir, name));

test("CLI: a passing required check replaces the output and leaves no temporary file", async () => {
  const dir = withOld();
  const result = await run(["convert", "song.sng", "out.sng", "--require", "musical,register", "--keep-score", "score.yaml", "--report", "report.json", "--force"], { dir });
  assert.equal(result.code, 0, result.out + result.err);
  assert.deepEqual(result.files, ["out.sng", "report.json", "score.yaml", "song.sng"]);
  assert.deepEqual(read(dir, "out.sng"), Buffer.from((await convert(SONG, { from: "goattracker", to: "goattracker", inputName: "song.sng" })).output));
  assert.match(read(dir, "score.yaml").toString(), /sidsource:/);
  const report = JSON.parse(read(dir, "report.json"));
  assert.deepEqual([report.schema, report.verdict, report.output.written], ["sidsource.verification/1", "PASS", true]);
  assert.match(result.out, /verification: PASS \(required: musical, register\)/);
});

for (const [name, args, io, code] of [
  ["a failed check", ["--require", "register"], { nativeAdapters: [fakeAdapter("goattracker", (() => { let n = 0; return () => (n++ ? { play: note({ high: 0x30 }) } : {}); })())] }, 1],
  ["an inconclusive check", ["--require", "musical"], failing, 6],
  ["a loss under --lossless", ["--lossless", "--voices", "2"], {}, 1],
]) {
  test(`CLI: after ${name} the exit code is ${code}, existing files keep their content and only the report is written`, async () => {
    const dir = withOld();
    const result = await run(["convert", "song.sng", "out.sng", ...args, "--keep-score", "score.yaml", "--report", "report.json", "--force"], { dir, io });
    assert.equal(result.code, code, result.out + result.err);
    assert.deepEqual(result.files, ["out.sng", "report.json", "score.yaml", "song.sng"]);
    assert.equal(read(dir, "out.sng").toString() + read(dir, "score.yaml").toString(), "oldold");
    assert.equal(JSON.parse(read(dir, "report.json")).output.written, false);
  });
}

test("CLI: --verify-native writes the output whatever the results are", async () => {
  const result = await run(["convert", "song.sng", "out.sng", "--verify-native", "--json"], { io: failing });
  assert.equal(result.code, 0, result.err);
  assert.ok(result.files.includes("out.sng"));
  const body = JSON.parse(result.out);
  assert.deepEqual([body.ok, body.result.verification.verdict, body.result.verification.guarantees.musical.status], [true, "NOT_RUN", "INCONCLUSIVE"]);
});

test("CLI: an interrupt leaves the existing output and no temporary file", async () => {
  const dir = withOld();
  const controller = new AbortController();
  const nativeAdapters = [{ format: "goattracker", load: async () => { assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")).length, 1); controller.abort(); return { reason: "timeout", message: "aborted" }; } }];
  const result = await run(["convert", "song.sng", "out.sng", "--require", "musical", "--force"], { dir, io: { nativeAdapters, signal: controller.signal } });
  assert.equal(result.code, 5, result.err);
  assert.deepEqual(result.files, ["out.sng", "score.yaml", "song.sng"]);
  assert.equal(read(dir, "out.sng").toString(), "old");
});

test("CLI: nothing is created for a failed check in a new directory", async () => {
  const result = await run(["convert", "song.sng", "new/out.sng", "--require", "musical"], { io: failing });
  assert.equal(result.code, 6);
  assert.deepEqual(result.files, ["song.sng"]);
});

test("CLI: --explain classifies the source elements and lists the losses; --dry-run writes nothing", async () => {
  const result = await run(["convert", "song.sng", "out.sng", "--voices", "2", "--explain", "--dry-run"]);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.files, ["song.sng"]);
  // The source writes no level or volume, so no volume loss is listed (the loss codes follow the score).
  assert.match(result.out, /loss codes: hard-restart\.approximated/);
  assert.doesNotMatch(result.out, /volume\.dropped/);
  assert.match(result.out, /source features in the output:\n  EXACT +\S/);
  assert.doesNotMatch(result.out, /verification:/);
  const other = await run(["convert", "song.sng", "out.mid", "--explain", "--dry-run", "--json"]);
  assert.match(JSON.parse(other.out).result.explain.message, /no project reader for midi/);
});

test("CLI: a wrong --require list and a report that names the output are usage errors", async () => {
  assert.match((await run(["convert", "song.sng", "out.sng", "--require", "musical,loud"])).err, /--require takes/);
  const clash = await run(["convert", "song.sng", "out.sng", "--require", "musical", "--report", "out.sng"]);
  assert.equal(clash.code, 2, clash.err);
  assert.match((await run(["convert", "--help"])).out, /GT2RELOC[\s\S]*SIDSOURCE_SIDWIZARD_DIR[\s\S]*6 a required check is inconclusive/);
});

test("binary passes when the output converts back to the source and fails when it does not", async () => {
  const back = await verify({ require: req("binary") }, file());
  assert.deepEqual([back.verdict, back.guarantees.binary.status, back.guarantees.binary.compared], ["PASS", "PASS", SONG.length]);
  const other = await verify({ require: req("binary") }, file(Buffer.from(gts())), file());
  assert.deepEqual([other.verdict, other.guarantees.binary.status], ["FAIL", "FAIL"]);
});

test("the alignment comes from the startup calls of the two players and one drifted call is a failure", async () => {
  const report = await verify({ require: req("musical"), adapters: players({ startupCalls: 5 }) });
  assert.equal(report.subtunes[0].alignment, 3);
  assert.equal(report.verdict, "FAIL");
});

test("elements of another format that no rule classifies are unknown, never passed", async () => {
  const swm = Buffer.from((await convert(SONG, { from: "goattracker", to: "sidwizard" })).output);
  const report = await verify({ require: req("project"), explain: true }, file(swm, "sidwizard", "song.swm"));
  assert.notEqual(report.verdict, "PASS");
  assert.ok(report.explain.features.some((f) => f.classification === "UNKNOWN"));
});
