// Cases in which a comparison of doc/conversion-guarantees.md must not pass: subtunes without a gate, gates in the lead-in,
// interrupt sources, subtunes after the first one, and the range that `audio` and the recurrence check.
import test from "#test/runner";
import assert from "node:assert/strict";
import { compareMusical } from "../src/verify/native/compareMusical.ts";
import { compareRegister } from "../src/verify/native/compareRegister.ts";
import { captureExecution, mix } from "../src/verify/native/execution.ts";
import { verifyConversion } from "../src/verify/native/verifyConversion.ts";
import { convert } from "../src/interchange/convert.ts";
import { gts } from "./helpers/gtFixtures.mjs";
import { fakeAdapter, INIT, note } from "./helpers/fakeNative.mjs";
import { image, NOTE, pair, run, script } from "./helpers/verifyNativeKit.mjs";

const SONG = Buffer.from((await convert(gts(), { from: "goattracker", to: "goattracker" })).output);
const CHANGED = Buffer.concat([SONG, Buffer.from([1])]);
const file = (bytes) => ({ bytes, format: "goattracker", name: "song.sng" });
/** `source` and `output` describe the players of the two files. */
const verify = (source, output, options) => verifyConversion(file(SONG), file(CHANGED),
  { env: {}, adapters: [fakeAdapter("goattracker", (bytes) => (bytes.length === SONG.length ? source : output))], ...options });
const require = (...names) => ({ require: names.map((guarantee) => ({ guarantee })) });

/** A volume sample player without any gate. */
const samples = (eor) => `  inc $fb\n  lda $fb\n  and #15\n  eor #${eor}\n  sta $d418\n  rts`;

test("V44: a subtune without a gate is left out of musical only", async () => {
  const beside = await verify({ plays: [note(), samples(0)] }, { plays: [note(), samples(15)] }, require("musical", "register", "audio"));
  assert.deepEqual([beside.guarantees.musical.status, beside.guarantees.register.status, beside.guarantees.audio.status], ["PASS", "FAIL", "FAIL"]);
  assert.equal(beside.guarantees.audio.firstDifference.subtune, 2);
  const only = await verify({ play: samples(0) }, { play: samples(15) }, require("musical", "register", "audio"));
  assert.deepEqual([only.guarantees.musical.status, only.guarantees.musical.reason], ["INCONCLUSIVE", "empty-comparison"]);
  assert.deepEqual([only.guarantees.register.status, only.guarantees.audio.status], ["FAIL", "FAIL"]);
  assert.equal(only.subtunes[0].silent, undefined);
});

test("audio compares every subtune, not only the first", async () => {
  const report = await verify({ plays: [note(), note()] }, { plays: [note(), note({ high: 0x30 })] }, require("audio"));
  assert.deepEqual([report.guarantees.audio.status, report.guarantees.audio.firstDifference?.subtune], ["FAIL", 2]);
});

test("perceptual fails for a player that plays another pitch", async () => {
  const report = await verify({}, { play: note({ high: 0x30 }) }, require("perceptual"));
  assert.deepEqual([report.verdict, report.guarantees.perceptual.status], ["FAIL", "FAIL"]);
  assert.ok(report.guarantees.perceptual.badWindows > 0);
});

test("audio checks the trace of the candidate up to the calls of the alignment", async () => {
  // An engine that plays the captured writes: all of the reference, and of the candidate only the calls up to `last`.
  const engine = (last) => {
    let renders = 0;
    return () => ({
      id: "replay", version: "0",
      async trace() {
        const execution = captureExecution(image(INIT, note()), { maxCalls: 100 });
        const end = renders++ % 2 ? last : 100;
        const records = [];
        for (let call = 0; call <= end; call++) {
          const stored = call > execution.calls ? execution.loop.start + ((call - execution.loop.start) % execution.loop.period) : call;
          for (let i = execution.first[stored]; i < execution.first[stored + 1]; i++) {
            records.push(execution.sid[i], execution.register[i], execution.value[i], execution.cycle[i] + (call - stored) * execution.cyclesPerCall);
          }
        }
        return { records: Float64Array.from(records), samples: new Int16Array(10) };
      },
    });
  };
  const audio = (last) => verify({ startupCalls: 2 }, { startupCalls: 4 }, { ...require("audio"), createEngine: engine(last) });
  const full = await audio(100);
  assert.equal(full.guarantees.audio.status, "PASS", full.guarantees.audio.message);
  const short = await audio(full.subtunes[0].horizon.calls);
  assert.deepEqual([short.guarantees.audio.status, short.guarantees.audio.reason], ["INCONCLUSIVE", "unsupported-runtime"]);
});

/** A song on voice 1 with `lead` calls before it; `init` is the writes of the init routine. */
const song = (lead = [], init = []) => script([init, ...lead, NOTE, [[0, 1]], [[0, 2]]]);
const both = (reference, candidate, alignment) => [compareMusical, compareRegister].map((check) => check([pair(reference, candidate, alignment)]));
const kinds = (results) => results.map((r) => [r.status, (r.firstDivergence.tolerance ?? r.firstDivergence).kind]);

test("V35: a gate-on in the lead-in of the reference is found", () => {
  // In one call, and over two calls; the registers are equal again after the lead-in.
  for (const lead of [[[[11, 0x11], [11, 0]], []], [[[11, 0x11]], [[11, 0]]]]) {
    const results = both(song(lead), song(), -2);
    assert.deepEqual(kinds(results), [["FAIL", "missing-write"], ["FAIL", "missing-write"]]);
  }
  assert.deepEqual(both(song([[], []]), song(), -2).map((r) => r.status), ["PASS", "PASS"]);
});

test("V35: with an alignment, a gate set at the end of init fails on either side", () => {
  const raised = () => script([[[11, 0x11]], [], [], [[11, 0]], NOTE, [[0, 1]], [[0, 2]]]);
  const late = () => script([[], [], [], [], NOTE, [[0, 1]], [[0, 2]]]);
  const early = () => script([[], [[11, 0]], NOTE, [[0, 1]], [[0, 2]]]);
  assert.deepEqual(kinds(both(early(), raised(), 2)), [["FAIL", "extra-write"], ["FAIL", "extra-write"]]);
  assert.deepEqual(kinds(both(raised(), early(), -2)), [["FAIL", "missing-write"], ["FAIL", "missing-write"]]);
  const first = script([[[11, 0x11]], [[11, 0]], NOTE, [[0, 1]], [[0, 2]]]);
  assert.deepEqual(kinds(both(first, late(), 2)), [["FAIL", "missing-write"], ["FAIL", "missing-write"]]);
  assert.deepEqual(both(raised(), raised(), 0).map((r) => r.status), ["PASS", "PASS"]);
});

test("section 6: enabling interrupts and starting or loading a CIA timer are unsupported-runtime", () => {
  const reason = (address, value) => run(`  lda #${value}\n  sta $${address}\n  rts`, "  rts", {}, { maxCalls: 2 }).failure?.reason;
  for (const [address, value] of [["dc0d", 0x81], ["dd0d", 0x82], ["dc1d", 0x81], ["d01a", 1], ["d05a", 8], ["dc04", 0], ["dc05", 0x40], ["dd06", 1], ["dd07", 0], ["dc0e", 1], ["dc0f", 0x10], ["dd0e", 0x11]]) {
    assert.equal(reason(address, value), "unsupported-runtime", `$${address} = ${value}`);
  }
  for (const [address, value] of [["dc0d", 0x7f], ["dd0d", 0x1f], ["dc0d", 0x80], ["d019", 0xff], ["d01a", 0], ["d012", 0x80], ["dc0e", 0], ["dd0f", 0x08], ["dc00", 0xff]]) {
    assert.equal(reason(address, value), undefined, `$${address} = ${value}`);
  }
});

/** Stores into CIA 1, then returns. */
const stores = (...writes) => `${writes.map(([address, value]) => `  lda #${value}\n  sta $${address}\n`).join("")}  rts`;
/** A latch of 9827: two calls per PAL frame. */
const HALF_FRAME = [["dc04", 0x63], ["dc05", 0x26]];
const half = { cyclesPerCall: 9828 };

test("section 6: an init routine may set the declared call interval with CIA 1 timer A", () => {
  const reason = (writes, extra = half) => run(stores(...writes), "  rts", extra, { maxCalls: 2 }).failure?.reason;
  assert.equal(reason(HALF_FRAME), undefined);
  assert.equal(reason([["dc0e", 0], ...HALF_FRAME, ["dc0e", 0x11]]), undefined);
  // One byte written: the other keeps the KERNAL value, $4025 for PAL.
  assert.equal(reason([["dc04", 0]], { cyclesPerCall: 0x4001 }), undefined);
  assert.equal(reason([["dc05", 0x26]], { cyclesPerCall: 0x2626 }), undefined);
  assert.equal(reason([["dc04", 0x64], ["dc05", 0x26]]), "unsupported-runtime", "one cycle longer");
  assert.equal(reason([["dc04", 0x62], ["dc05", 0x26]]), "unsupported-runtime", "one cycle shorter");
  assert.equal(reason([["dc04", 0x63]]), "unsupported-runtime", "only the low byte");
  assert.equal(reason([["dc0e", 1]]), "unsupported-runtime", "started with the KERNAL latch");
  for (const value of [0, 0x09, 0x21]) assert.equal(reason([...HALF_FRAME, ["dc0e", value]]), "unsupported-runtime", `$DC0E left at ${value}`);
});

test("section 6: the CIA timer must not change after the init routine", () => {
  for (const [address, value] of [["dc04", 0x63], ["dc05", 0x26], ["dc0e", 1], ["dc0e", 0]]) {
    const execution = run(stores(...HALF_FRAME), `  inc $fb\n  lda $fb\n  cmp #2\n  bne done\n${stores([address, value])}\ndone:\n  rts`, half, { maxCalls: 4 });
    assert.deepEqual([execution.failure?.reason, execution.failure?.call], ["unsupported-runtime", 2], `$${address} = ${value}`);
  }
});

test("V74: the call source is cia when the player sets the timer, and a different interval fails", async () => {
  const timed = { init: stores(...HALF_FRAME), play: note(), ...half };
  const same = await verify(timed, timed, require("register"));
  assert.deepEqual([same.guarantees.register.status, same.environment.clock.callSource], ["PASS", "cia"]);
  const frame = { init: stores(["dc04", 0xc7], ["dc05", 0x4c]), play: note() };
  assert.equal((await verify(frame, frame, require("register"))).environment.clock.callSource, "cia");
  assert.equal((await verify({ play: note() }, { play: note() }, require("register"))).environment.clock.callSource, "frame");
  assert.equal((await verify({ play: note() }, timed, require("register"))).guarantees.register.status, "FAIL");
});

test("V41: states with equal hashes are not a recurrence", () => {
  // The hash of the state is the XOR of one term for each changed byte. Among 40 bytes that change from 0 to 1 there is a set
  // whose terms cancel, so the state with these bytes set has the hash of the state without them.
  const basis = new Map();
  let subset;
  for (let n = 0; n < 64 && !subset; n++) {
    let term = (mix((0x2000 + n) * 256) ^ mix((0x2000 + n) * 256 + 1)) >>> 0, cells = 1n << BigInt(n);
    while (term) {
      const bit = 31 - Math.clz32(term), other = basis.get(bit);
      if (!other) break;
      term = (term ^ other.term) >>> 0;
      cells ^= other.cells;
    }
    if (term) basis.set(31 - Math.clz32(term), { term, cells });
    else subset = [...Array(64).keys()].filter((i) => (cells >> BigInt(i)) & 1n).map((i) => 0x2000 + i);
  }
  const stores = subset.map((address) => `  stx $${address.toString(16)}`).join("\n");
  const execution = run("  ldx #1\n  lda #0\n  rts", `  ldx #1\n${stores}\n  lda #0\n  rts`, {}, { maxCalls: 8 });
  assert.deepEqual(execution.loop, { start: 2, period: 1 });
});

test("a subtune that only one side has, and startups that no alignment covers, are not compared", async () => {
  const fewer = await verify({ plays: [note(), note()] }, {}, require("musical", "register"));
  assert.deepEqual([fewer.verdict, fewer.guarantees.register.status, fewer.guarantees.register.reason], ["INCONCLUSIVE", "INCONCLUSIVE", "empty-comparison"]);
  assert.match(fewer.guarantees.register.message, /subtune 2 exists only in the source/);
  const added = await verify({}, { plays: [note(), note()] }, require("musical"));
  assert.match(added.guarantees.musical.message, /subtune 2 exists only in the output/);
  const late = await verify({ startupCalls: 2 }, { startupCalls: 500 }, require("register"));
  assert.deepEqual([late.verdict, late.guarantees.register.reason], ["INCONCLUSIVE", "no-adapter"]);
  assert.match(late.guarantees.register.message, /alignment of 498 calls/);
});

test("V24: another SID address fails every comparison of two C64 players, unless a file does not store it", async () => {
  const two = (address) => {
    const at = (register) => `$${(address + register).toString(16)}`;
    return {
      sidAddresses: [0xd400, address],
      init: INIT.replace("  rts", `  lda #15\n  sta ${at(24)}\n  lda #$22\n  sta ${at(5)}\n  rts`),
      play: note().replace("  inc $fb", `  lda #$20\n  sta ${at(1)}\n  lda #$21\n  sta ${at(4)}\n  inc $fb`),
    };
  };
  const report = await verify(two(0xd420), two(0xd500), require("musical", "register", "audio"));
  const { musical, register, audio } = report.guarantees;
  assert.deepEqual([musical.status, register.status, audio.status, report.verdict], ["FAIL", "FAIL", "FAIL", "FAIL"]);
  assert.equal(musical.message, "SID addresses differ");
  assert.equal(audio.message, "SID addresses differ");

  const x = run(two(0xd420).init, two(0xd420).play, two(0xd420), { maxCalls: 40 });
  const y = run(two(0xd500).init, two(0xd500).play, two(0xd500), { maxCalls: 40 });
  assert.equal(compareMusical([pair(x, y)]).status, "FAIL");
  assert.equal(compareMusical([{ ...pair(x, y), sidAddressesAssumed: true }]).status, "PASS");
});

test("V24: another clock is a FAIL of audio, not an inconclusive one", async () => {
  const report = await verify({}, { clock: "NTSC", cyclesPerCall: 17_095 }, require("audio"));
  assert.deepEqual([report.guarantees.audio.status, report.verdict], ["FAIL", "FAIL"]);
});

test("V32: two engines timed by call whose songs end at different calls differ in length", () => {
  const calls = (n) => [[], NOTE, ...Array(n - 1).fill([])];
  const engine = (n, stopped) => script(calls(n), { timing: "call", environment: { emulator: {}, songStopped: stopped } });
  for (const compare of [compareMusical, compareRegister]) {
    const short = compare([pair(engine(21, true), engine(3, true))]);
    assert.equal(short.status, "FAIL");
    const found = short.firstDivergence.kind ? short.firstDivergence : short.firstDivergence.call;
    assert.deepEqual([found.kind, found.call], ["length", 4]);
    assert.equal(compare([pair(engine(21, false), engine(21, true))]).status, "FAIL");
    assert.equal(compare([pair(engine(21, true), engine(21, true))]).status, "PASS");
    // A loop that is written twice gives more calls of the same music.
    assert.notEqual(compare([pair(engine(21, false), engine(41, false))]).status, "FAIL");
    // A run cut at the limit says nothing about the length of the song.
    assert.equal(compare([pair(engine(21, false), engine(30, false))], { limitCalls: 10 }).status, "PASS");
  }
});
