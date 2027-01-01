import test from "#test/runner";
import assert from "#test/assert";
import { assemblyToPrgDetailed } from "6502-toolkit/assembler";
import { createLibsidplayfpEngine } from "../src/engine/libsidplayfp.js";
import { analyzeFm, compareFm, fmChannelHz, unflaggedFmOption } from "../src/sidFm.js";
import { analyzeSid, formatAnalysis } from "../src/analyze/analysis.js";
import { compare } from "../src/analyze/compare.js";
import { reconstructSid } from "../src/reconstruct/reconstruct.js";
import { editSidHeader } from "../src/sidEdit.js";
import { convert } from "../src/interchange/index.js";
import { parseSmf } from "../src/interchange/smf.js";
import { fmHint, parseSidFile } from "../src/sidFile.js";
import { loadTune, renderTune, sidInfo, traceTune } from "../src/sidSourceTools.js";

// Original diagnostic programs; there is no tune data. A player call is one PAL frame of 19656 cycles.
const FRAME = 19656 / 985248;
const FM_FLAG = 0x800;
const PAL_8580 = 0x24;

/** `lda #register; sta $df40; lda #value; sta $df50` for each pair. */
const fm = (writes) => writes.map(([register, value]) => `  lda #${register}\n  sta $df40\n  lda #${value}\n  sta $df50`).join("\n");
/** Runs `body` on one player call, counted from 1. */
const onCall = (call, body) => `  lda counter\n  cmp #${call}\n  bne skip${call}\n${body}\nskip${call}:`;

// Channel 1: a plain carrier (multiple 1) and a silent modulator. F-number 580 in block 4 is 580 * 3579545 / 72 / 2^16
// = 440.0 Hz (A4); F-number 869 in block 4 is 659.2 Hz (E5).
// Bit 5 of registers $20 and $23 holds the sustain level while the key is down.
const SETUP = [[0x01, 0x20], [0x20, 0x21], [0x23, 0x21], [0x40, 0x3f], [0x43, 0x00], [0x60, 0xf0], [0x63, 0xf0], [0x80, 0x0f], [0x83, 0x0f], [0xc0, 0x00],
  [0x30, 0x01], [0x33, 0x01], [0x50, 0x00], [0x53, 0x00], [0x70, 0xf8], [0x73, 0xf8], [0x90, 0x08], [0x93, 0x08]];

function program({ secondPitch = [0x65, 0x33], sidNotes = true, drum = true, fullInit = false } = {}) {
  return `
init:
${fullInit ? "  ldx #$18\n  lda #0\nclear:\n  sta $d400,x\n  dex\n  bpl clear" : ""}
  lda #$0f
  sta $d418
  lda #0
  sta counter
${fm(SETUP)}
  rts
play:
  lda #$0f
  sta $d418
  inc counter
${onCall(2, `${sidNotes ? "  lda #$45\n  sta $d400\n  lda #$1d\n  sta $d401\n  lda #$f0\n  sta $d406\n  lda #$21\n  sta $d404\n" : ""}${fm([[0xa0, 0x44], [0xb0, 0x32]])}`)}
${onCall(26, `${sidNotes ? "  lda #$20\n  sta $d404\n" : ""}${fm([[0xb0, 0x12]])}`)}
${onCall(51, fm([[0xa0, secondPitch[0]], [0xb0, secondPitch[1]]]))}
${onCall(76, fm([[0xb0, secondPitch[1] & 0xdf]]))}
${drum ? onCall(101, fm([[0xa6, 0x44], [0xb6, 0x0a], [0xbd, 0x30]])) : ""}
${drum ? onCall(106, fm([[0xbd, 0x20]])) : ""}
  rts
counter:
  .byte 0`;
}

function tune(source, { flags = PAL_8580 | FM_FLAG, version = 5 } = {}) {
  const { prg, symbols } = assemblyToPrgDetailed(`.org $1000\n${source}`, { loadAddress: 0x1000 });
  const header = Buffer.alloc(0x7c);
  header.write("PSID", 0, "ascii");
  header.writeUInt16BE(version, 4);
  header.writeUInt16BE(0x7c, 6);
  header.writeUInt16BE(symbols.get("init"), 10);
  header.writeUInt16BE(symbols.get("play"), 12);
  header.writeUInt16BE(1, 14);
  header.writeUInt16BE(1, 16);
  header.writeUInt16BE(flags, 0x76);
  return new Uint8Array(Buffer.concat([header, prg]));
}

const flagged = tune(program());
const unflagged = tune(program(), { flags: PAL_8580, version: 2 });
const plain = tune("init:\n  lda #$0f\n  sta $d418\n  rts\nplay:\n  inc $d400\n  rts", { flags: PAL_8580, version: 2 });
const engine = createLibsidplayfpEngine({ emulation: "sidlite" });
const SECONDS = 3;
const near = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual}, expected ${expected}`);

test("the pitch formula is that of the YM3812 data sheet", () => {
  near(fmChannelHz(580, 4), 440.0, 0.1, "A4");
  near(fmChannelHz(580, 5), 880.0, 0.2, "A5");
});

test("notes, times and the drum hit of a flagged and of an unflagged tune are read from the writes to the chip", async () => {
  for (const [bytes, isFlagged] of [[flagged, true], [unflagged, false]]) {
    const report = await analyzeFm(bytes, { engine, seconds: SECONDS });
    assert.equal(report.flagged, isFlagged);
    assert.equal(report.captured, true);
    // 18 setup writes, 2 + 1 + 2 + 1 for two notes, 3 + 1 for the drum.
    assert.equal(report.registerWrites, 28);
    assert.deepEqual([report.noteCount, report.percussionCount, report.rhythmMode], [2, 1, true]);
    const [first, second, hit] = report.notes;
    assert.deepEqual([first.channel, first.note, second.note, hit.drum, hit.channel], [1, "A4", "E5", "bassdrum", 7]);
    near(first.start, FRAME, 0.002, "first start");
    near(first.duration, 24 * FRAME, 0.002, "first duration");
    near(second.start, 50 * FRAME, 0.002, "second start");
    near(second.duration, 25 * FRAME, 0.002, "second duration");
    near(hit.duration, 5 * FRAME, 0.002, "drum duration");
  }
  assert.equal(await analyzeFm(plain, { engine, seconds: SECONDS }), undefined);
});

/** The frequency of a steady tone from its upward zero crossings. */
function frequencyOf(samples, sampleRate) {
  const mean = samples.reduce((sum, v) => sum + v, 0) / samples.length;
  const crossings = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1] - mean, b = samples[i] - mean;
    if (a < 0 && b >= 0) crossings.push(i - 1 + a / (a - b));
  }
  return (crossings.length - 1) / (crossings.at(-1) - crossings[0]) * sampleRate;
}

test("the decoded pitch is the pitch of the rendered sound, for both chip models", async () => {
  // Carrier multiple 1 and 2, no SID voice: the rendered tone is the FM channel alone.
  for (const [multiple, expected] of [[1, 440], [2, 880]]) {
    const bytes = tune(`init:\n  lda #$0f\n  sta $d418\n${fm([...SETUP, [0x23, 0x20 | multiple], [0xa0, 0x44], [0xb0, 0x32]])}\n  rts\nplay:\n  rts`);
    const report = await analyzeFm(bytes, { engine, seconds: 1 });
    near(report.notes[0].frequencyHz, expected, 0.5, "decoded");
    for (const oplModel of ["YM3812", "YM3526"]) {
      const sound = await engine.render({ sid: bytes, seconds: 1, sampleRate: 48000, oplModel });
      near(frequencyOf(sound.samples.subarray(12000, 36000), 48000), expected, expected * 0.005, `rendered ${oplModel}`);
    }
  }
});

test("the FM writes of the selected subtune are captured", async () => {
  // Two subtunes; init gets the subtune number less one in A, and only the second writes one more register.
  const source = `init:\n  sta song\n  lda #$0f\n  sta $d418\n  rts\nplay:\n  lda #$0f\n  sta $d418\n${fm([[0x01, 0x20]])}\n  rts\nsecond:\n  rts\nsong:\n  .byte 0`
    .replace("sta $d418\n  rts\nplay", `sta $d418\n  lda song\n  beq first\n${fm([[0x02, 0x00]])}\nfirst:\n  rts\nplay`);
  const two = tune(source);
  two[0x0f] = 2;
  const first = await analyzeFm(two, { engine, seconds: 1, song: 1 });
  const second = await analyzeFm(two, { engine, seconds: 1, song: 2 });
  assert.ok(first.registerWrites > 0, "subtune 1");
  assert.equal(second.registerWrites, first.registerWrites + 1, "subtune 2");
});

test("a channel that plays samples through its F-number has no notes", async () => {
  // 256 writes of register $A0, 40 cycles apart, in one call.
  const bytes = tune(`init:\n  lda #$0f\n  sta $d418\n${fm([...SETUP, [0xb0, 0x32]])}\n  rts\nplay:\n  ldx #0\nloop:\n  lda #$a0\n  sta $df40\n  txa\n  and #$1f\n  sta $df50\n  ldy #4\nwait:\n  dey\n  bne wait\n  inx\n  bne loop\n  rts`);
  const report = await analyzeFm(bytes, { engine, seconds: 1 });
  assert.equal(report.streams.length, 1);
  assert.equal(report.noteCount, 0);
});

test("analyze lists the FM notes, also for a tune without a single SID note", async () => {
  // With SID notes the times count from the score's first row, the call of the first note; 49 calls later is 0.98 s.
  // Without them the score starts with the first player call, one call earlier.
  for (const [bytes, times] of [[flagged, /A4@0\.00 E5@0\.98/], [tune(program({ sidNotes: false })), /A4@0\.02 E5@1\.00/]]) {
    const report = await analyzeSid(bytes, { engine, seconds: SECONDS });
    assert.equal(report.fm.noteCount, 2);
    assert.match(formatAnalysis(report), /FM chip \[observed\]: 28 register writes, 2 notes, 1 drum hits/);
    assert.match(formatAnalysis(report), times);
  }
});

test("a reconstruction reports the FM part as lost and is never a match", async () => {
  const { report, fm: part } = await reconstructSid(flagged, { engine, seconds: SECONDS });
  assert.deepEqual([report.strictExact, report.registerStateExact], [false, false]);
  assert.deepEqual([report.fm.registerWrites, report.fm.noteCount, report.fm.percussionCount], [28, 2, 1]);
  const entry = report.unsupported.find((u) => u.kind === "fm");
  assert.match(entry.detail, /28 FM register writes, 2 FM notes and 1 FM drum hits/);
  assert.equal(part.notes.length, 3);
});

test("compare does not call tunes equal on the SID registers alone", async () => {
  // The same SID writes; the second FM note is another pitch (F-number 580 instead of 869).
  // An init call that clears the SID, so that the F-diff has its standard alignment and identical tunes are equal.
  const flagged = tune(program({ fullInit: true }));
  const other = tune(program({ fullInit: true, secondPitch: [0x44, 0x32] }));
  const same = await compare({ kind: "sid", bytes: flagged }, { kind: "sid", bytes: flagged }, { engine, seconds: SECONDS, noLadder: true });
  assert.deepEqual([same.equal, same.fm.equal], [true, true]);
  const report = await compare({ kind: "sid", bytes: flagged }, { kind: "sid", bytes: other }, { engine, seconds: SECONDS, level: "T0" });
  assert.equal(report.fdiff.equal, true, "the SID registers agree");
  assert.equal(report.equal, false);
  // The second note writes $A0 and $B0 at key on and $B0 at key off, each with the other F-number.
  assert.equal(report.fm.differingWrites, 3);
  assert.equal(report.ladder.verdict, "fail");
  assert.equal((await compareFm({ bytes: plain }, { bytes: plain }, { engine, seconds: SECONDS })), undefined);
});

test("a conversion reports the FM voices as lost, with number and place, and writes none of them", async () => {
  const options = { inputName: "fm.sid", seconds: SECONDS, createEngine: () => engine };
  for (const to of ["sidsource", "midi", "events"]) {
    const result = await convert(flagged, { ...options, to });
    const loss = result.losses.find((l) => l.code === "reconstruct.fm");
    assert.deepEqual([loss.severity, loss.count, loss.where], ["lost", 3, "FM channel 1,FM bassdrum"], to);
    assert.match(loss.message, /28 FM register writes.*2 FM voices are lost: FM channel 1 \(2 notes from 0\.00 s\), FM bassdrum \(1 hit from 1\.98 s\)/);
    if (to === "midi") assert.ok(!parseSmf(result.output).tracks.some((t) => t.some((e) => e.type === "text" && e.text.startsWith("FM "))));
    if (to === "events") assert.ok(JSON.parse(Buffer.from(result.output).toString("utf8")).voices.every((v) => !v.name?.startsWith("FM ")));
  }
});

// An unflagged program whose first FM write is in player call 301, 6 s after the start: 250 calls, then 50 more.
const LATE = `init:\n  lda #$0f\n  sta $d418\n  rts\nplay:\n  lda high\n  bne past\n  inc low\n  lda low\n  cmp #250\n  bne done\n  inc high\n  lda #0\n  sta low\n  rts\npast:\n  inc low\n  lda low\n  cmp #51\n  bne done\n${fm([[0xb0, 0x32]])}\ndone:\n  rts\nlow:\n  .byte 0\nhigh:\n  .byte 0`;

test("a tune without the flag that first writes to the chip after 5 s is detected", async () => {
  const late = tune(LATE, { flags: PAL_8580, version: 2 });
  assert.equal((await analyzeFm(late, { engine, seconds: 7 })).registerWrites, 1);
  assert.deepEqual(await unflaggedFmOption(late, { engine, seconds: 7 }), { forceOpl: true });
});

test("the bytes of a store to $DF50 alone do not add the chip, and are reported as a possibility", async () => {
  // `sta $df50` behind the rts is data: it is never executed.
  const bytes = tune("init:\n  rts\nplay:\n  rts\n  sta $df50", { flags: PAL_8580, version: 2 });
  assert.equal(sidInfo(bytes).fm, "stores");
  assert.deepEqual(await unflaggedFmOption(bytes, { engine, seconds: 7 }), {});
  assert.equal(await analyzeFm(bytes, { engine, seconds: 7 }), undefined);
  assert.match(editSidHeader(bytes, { author: "x" }).warnings.join("\n"), /the tune may use the FM chip/);
});

test("info, trace and render name the chip", async () => {
  assert.equal(sidInfo(flagged).fm, "flag");
  assert.equal(sidInfo(unflagged).fm, "stores");
  assert.equal(sidInfo(plain).fm, undefined);
  assert.equal(fmHint(parseSidFile(flagged)), "flag");
  const loaded = { source: "fm.sid", kind: "sid", bytes: unflagged, md5: "" };
  const { summary } = await traceTune(loaded, { seconds: SECONDS, createEngine: () => engine });
  assert.equal(summary.losses[0].severity, "lost");
  assert.equal(summary.losses[0].noteCount, 2);
  const render = await renderTune(loaded, { seconds: 1, sampleRate: 8000, fmChip: "YM3526", createEngine: () => engine });
  assert.deepEqual([render.summary.fm.chip, render.summary.fm.noteCount], ["YM3526", 1]);
});

test("an unflagged tune that writes to the chip is played with it", async () => {
  // The only sound of this program is the FM channel.
  const source = `init:\n  lda #$0f\n  sta $d418\n${fm([...SETUP, [0xa0, 0x44], [0xb0, 0x32]])}\n  rts\nplay:\n  rts`;
  const bytes = tune(source, { flags: PAL_8580, version: 2 });
  const { wav } = await renderTune({ source: "fm.sid", kind: "sid", bytes, md5: "" }, { seconds: 1, sampleRate: 48000, emulation: "sidlite" });
  const samples = new Int16Array(wav.buffer.slice(wav.byteOffset + 44, wav.byteOffset + wav.length));
  near(frequencyOf(samples.subarray(12000, 36000), 48000), 440, 2.5, "rendered by render");
  const local = await engine.render({ sid: bytes, seconds: 1, sampleRate: 48000, ...await unflaggedFmOption(bytes, { engine, seconds: 1 }) });
  near(frequencyOf(local.samples.subarray(12000, 36000), 48000), 440, 2.5, "rendered as play does");
});
