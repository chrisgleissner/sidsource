import test from "#test/runner";
import assert from "#test/assert";
import { assemblyToPrgDetailed } from "6502-toolkit/assembler";
import { parseSidFile, writeSidFile } from "../src/sidFile.js";
import { createLibsidplayfpEngine } from "../src/engine/libsidplayfp.js";

const LOAD = 0x1000;
const HEADER_SIZE = 0x7c;
const PAL_8580 = 0x24;
const LENGTH_TABLE = 0x400;
const FM_OPL = 0x800;
const SAMPLE_RATE = 8000;

// Write raw v5 headers independently of the SIDSource serializer. The payloads are original
// diagnostic programs with no tune data. Each program selects one feature at a time.
function fixture(assembly, { flags = PAL_8580, chipLayout = 0, secondBase = 0, songs = 1, startSong = 1,
  embeddedLoad = true, magic = "PSID", text = Buffer.alloc(96), trailer = Buffer.alloc(0) } = {}) {
  const { prg, symbols } = assemblyToPrgDetailed(`.org $1000\n${assembly}`, { loadAddress: LOAD });
  const header = Buffer.alloc(HEADER_SIZE);
  header.write(magic, 0, "ascii");
  header.writeUInt16BE(5, 4);
  header.writeUInt16BE(HEADER_SIZE, 6);
  header.writeUInt16BE(embeddedLoad ? 0 : LOAD, 8);
  header.writeUInt16BE(symbols.get("init"), 10);
  header.writeUInt16BE(magic === "RSID" ? 0 : symbols.get("play"), 12);
  header.writeUInt16BE(songs, 14);
  header.writeUInt16BE(startSong, 16);
  text.copy(header, 22);
  header.writeUInt16BE(flags, 0x76);
  header[0x7a] = chipLayout;
  header[0x7b] = secondBase;
  return Buffer.concat([header, embeddedLoad ? prg : prg.subarray(2), trailer]);
}

const emptyPlayer = "init: rts\nplay: rts";

test("SID v5 round-trips packed text that fills the header and fixed-width text with no separating NUL", () => {
  const packed = ["T".repeat(46), "Test maker", "R".repeat(38)];
  const longAuthor = ["Register probe", "A".repeat(40), "Release field"];
  const fixed = ["Register probe", "A".repeat(32), "Release field"];
  const fixedBytes = Buffer.alloc(96);
  fixed.forEach((field, index) => fixedBytes.write(field, 32 * index, "ascii"));
  const cases = [packed, longAuthor].map((fields) => [fields, Buffer.from(fields.join("\0"))]);
  for (const [fields, text] of [...cases, [fixed, fixedBytes]]) {
    const input = fixture(emptyPlayer, { text, embeddedLoad: false });
    const parsed = parseSidFile(input);
    assert.deepEqual([parsed.name, parsed.author, parsed.released], fields);
    assert.deepEqual([parsed.version, parsed.headerLoadAddress, parsed.loadAddress, parsed.initAddress, parsed.playAddress],
      [5, LOAD, LOAD, LOAD, LOAD + 1]);
    assert.deepEqual(parsed.warnings, []);
    assert.ok(input.equals(writeSidFile(parsed)));
  }
});

test("RSID v5 preserves an explicit second SID address, reverse center-first panning and the BCD length limit", () => {
  const trailer = Buffer.from([0x99, 0x59, 0x09, 0x99]);
  const input = fixture(emptyPlayer, {
    magic: "RSID", flags: PAL_8580 | 0x180 | LENGTH_TABLE, chipLayout: 0x33, secondBase: 0xe0, trailer,
  });
  const parsed = parseSidFile(input);
  assert.equal(parsed.magic, "RSID");
  assert.deepEqual(parsed.sidAddresses, [0xd400, 0xde00, 0xdf00]);
  assert.deepEqual(parsed.v5, {
    count: 3, addressLayout: 3, start: 0xde00, panLayout: "center-first", panMode: "reverse",
    fmOpl: false, songLengthsMs: [5_999_999],
  });
  assert.deepEqual(parsed.warnings, []);
  assert.ok(input.equals(writeSidFile(parsed)));
});

const trailerProbe = `
init:
  tax
  lda after_program
  cmp #$12
  beq leaked_trailer
  txa
  ora #$40
  bne record
leaked_trailer:
  lda #$ff
record:
  sta $d400
  rts
play:
  rts
after_program:
`;

const stores = (registers) => registers.map(([address, value]) =>
  `  lda #$${value.toString(16)}\n  sta $${address.toString(16)}`).join("\n");
const BASES = [0xd400, 0xd420, 0xd480, 0xd4a0, 0xd500, 0xd520, 0xd580, 0xd5a0];
const distinctFrequencies = BASES.map((base, index) => [base, 0x31 + index]);
const stereoProbe = (active) => `
init:
${stores(distinctFrequencies)}
${stores([[active + 1, 0x19], [active + 5, 0x00], [active + 6, 0xf0], [active + 24, 0x0f], [active + 4, 0x21]])}
  rts
play:
  rts
`;

// Key on a single OPL channel. Only the add-on receives writes.
const oplRegisters = [
  [0x20, 0x01], [0x23, 0x01], [0x40, 0x12], [0x43, 0x00], [0x60, 0xf2],
  [0x63, 0xf2], [0x80, 0x38], [0x83, 0x38], [0xc0, 0x01], [0xa0, 0xa0], [0xb0, 0x31],
];
const oplWrites = oplRegisters.map(([register, value]) => [
  stores([[0xdf40, register]]), "  nop\n".repeat(8),
  stores([[0xdf50, value]]), "  nop\n".repeat(16),
].join("\n"));
const fmProbe = `
init:
${oplWrites.join("\n")}
  rts
play:
  rts
`;

function frequencyWrites(trace) {
  const writes = [];
  for (let i = 0; i < trace.records.length; i += 4) {
    if (trace.records[i + 1] === 0) writes.push([trace.records[i], trace.records[i + 2]]);
  }
  return writes;
}

function signalEnergy(samples, channel = 0, channels = 1) {
  let count = 0;
  let sum = 0;
  let squares = 0;
  for (let i = SAMPLE_RATE / 20 * channels + channel; i < samples.length; i += channels) {
    count++;
    sum += samples[i];
    squares += samples[i] ** 2;
  }
  return squares - sum ** 2 / count;
}

for (const emulation of ["sidlite", "residfp"]) {
  const engine = createLibsidplayfpEngine({ emulation });

  test(`SID v5 excludes the length table from C64 memory and selects each subtune (${emulation})`, async () => {
    // A read just past the program would see $12 if either player loaded the table into RAM.
    const trailer = Buffer.from([0x12, 0x34, 0x05, 0x67, 0, 0, 0, 1]);
    const sid = fixture(trailerProbe, { songs: 2, startSong: 2, flags: PAL_8580 | LENGTH_TABLE, trailer });
    const parsed = parseSidFile(sid);
    assert.deepEqual(parsed.v5.songLengthsMs, [754_567, 1]);
    assert.ok(sid.equals(writeSidFile(parsed)));
    for (const [song, expected] of [[1, 0x40], [2, 0x41], [undefined, 0x41]]) {
      const result = await engine.trace({ sid, song, seconds: 0.06, sampleRate: SAMPLE_RATE });
      assert.equal(result.engine.emulation, emulation);
      assert.deepEqual(frequencyWrites(result).map(([, value]) => value), [expected], `subtune ${song ?? "default"}`);
    }
    const withoutLengthFlag = fixture(trailerProbe, { songs: 2, trailer });
    const loaded = await engine.trace({ sid: withoutLengthFlag, seconds: 0.06, sampleRate: SAMPLE_RATE });
    assert.deepEqual(frequencyWrites(loaded).map(([, value]) => value), [0xff]);
  });

  test(`SID v5 routes all eight indexed chips and mirrors stereo panning (${emulation})`, async () => {
    const reverse = (base) => fixture(stereoProbe(base), { chipLayout: 0x48, flags: PAL_8580 | 0x180 });
    const sid = reverse(BASES[0]);
    assert.deepEqual(parseSidFile(sid).sidAddresses, BASES);
    const req = { seconds: 0.125, channels: 2, sampleRate: SAMPLE_RATE };
    const result = await engine.trace({ ...req, sid });
    assert.deepEqual(frequencyWrites(result), BASES.map((_, index) => [index, 0x31 + index]));
    assert.equal(result.samples.length, 2000);
    for (const [i, side] of [..."RLRLCCCC"].entries()) {
      const { samples } = i === 0 ? result : await engine.render({ ...req, sid: reverse(BASES[i]) });
      const left = signalEnergy(samples, 0, 2);
      const right = signalEnergy(samples, 1, 2);
      const label = `chip ${i + 1} (${side}): left ${left}, right ${right}`;
      if (side === "L") assert.ok(left > 2 * right, label);
      else if (side === "R") assert.ok(right > 2 * left, label);
      else assert.ok(left > 1000 && right > 1000 && Math.abs(left - right) < 0.1 * Math.max(left, right), label);
    }

    const direct = await engine.render({ ...req, sid: fixture(stereoProbe(BASES[0]), { chipLayout: 0x48 }) });
    assert.ok(signalEnergy(direct.samples, 0, 2) > 2 * signalEnergy(direct.samples, 1, 2), "direct panning");
  });

  test(`SID v5 enables FM-only playback through the OPL flag (${emulation})`, async () => {
    const sid = fixture(fmProbe, { flags: PAL_8580 | FM_OPL });
    assert.equal(parseSidFile(sid).v5.fmOpl, true);
    assert.ok(sid.equals(writeSidFile(parseSidFile(sid))));
    const settings = { seconds: 0.25, sampleRate: SAMPLE_RATE };
    const fm = await engine.render({ ...settings, sid });
    const disabled = await engine.render({ ...settings, sid: fixture(fmProbe) });
    assert.ok(fm.samples instanceof Int16Array && disabled.samples instanceof Int16Array);
    const enabledEnergy = signalEnergy(fm.samples);
    const disabledEnergy = signalEnergy(disabled.samples);
    assert.ok(enabledEnergy > 10 * Math.max(1, disabledEnergy), `OPL output energy: enabled ${enabledEnergy}, disabled ${disabledEnergy}`);
  });
}
