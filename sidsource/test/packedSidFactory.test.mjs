// Tunes packed by SID Factory II. The first tests use a driver made up here, so they need no checkout: its code only names
// its tables, and the packed bytes are laid out by hand by the rules of the editor's packer (packer.cpp). The other tests
// use the drivers of SIDSOURCE_SF2_DIR and check that the driver plays a packed tune as it plays the song.
import test from "#test/runner";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { codeHash, driverLayout } from "../src/interchange/packed/sidFactoryLayout.ts";
import { runCli } from "../src/cli.js";
import { workBudget } from "../src/interchange/packed/types.ts";
import { packSf2, sidFactoryFormat, SID_FACTORY_PACKED } from "../src/interchange/packed/sidFactory.ts";
import { cell, parseSf2, tableOf } from "../src/interchange/sf2.ts";
import { convert } from "../src/interchange/convert.ts";
import { captureExecution, FRAME_CYCLES } from "../src/verify/native/execution.ts";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";

const DRIVERS = path.join(toolPath("SIDSOURCE_SF2_DIR"), "SIDFactoryII/drivers");
const noDriver = skipUnless("SIDSOURCE_SF2_DIR", fs.existsSync(path.join(DRIVERS, "sf2driver11_00.prg")), "the SID Factory II drivers are not available");

const lo = (v) => v & 255, hi = (v) => v >> 8;

/**
 * A driver of version 12 in eight instructions. From $1000: init, stop and play entry, then loads that name the first
 * column of each table and both halves of the order list and sequence pointers. Code $1000 to $1022, data from $1030.
 * The .sf2 file keeps the tables at $1030 (Init 2 x 4), $1038 (Commands 2 x 4), $1040 (Instruments 4 x 4), $1050 (Tempo
 * 1 x 8), the pointers at $1058, $105B, $105E and $1062, the order lists at $1066 and the sequences at $1366.
 */
const AT = { init: 0x1030, commands: 0x1038, instruments: 0x1040, tempo: 0x1050, orderLow: 0x1058, orderHigh: 0x105b, sequenceLow: 0x105e, sequenceHigh: 0x1062, lists: 0x1066, sequence0: 0x1366 };
const LOADS = [AT.init, AT.commands, AT.instruments, AT.tempo, AT.orderLow, AT.orderHigh, AT.sequenceLow, AT.sequenceHigh];
const ENTRIES = [0x4c, 0x09, 0x10, 0x4c, 0x22, 0x10, 0x4c, 0x22, 0x10];
/** The code with every table address moved by `place` and the zero page at `zeroPage`. */
const code = (place, delta, zeroPage, extra = []) => [
  ...ENTRIES.map((v, i) => (i % 3 === 2 ? v + (delta >> 8) : v)),
  ...LOADS.flatMap((address) => [0xbd, lo(place(address) + delta), hi(place(address) + delta)]),
  ...extra.flatMap((address) => [0xbd, lo(address), hi(address)]),
  0xa5, zeroPage, 0x60,
];

/** The driver as an .sf2 file with the header blocks that the decoder writes. */
/** `extra` are loads after the eight above, for an operand that does not name the start of a section. */
function fakeDriverFile(extra = []) {
  const load = 0x0e00, memory = new Uint8Array(0x10000);
  const word = (v) => [lo(v), hi(v)];
  const text = (t) => [...Array.from(t, (c) => c.charCodeAt(0)), 0];
  const block = (id, data) => [id, data.length, ...data];
  const table = (type, id, name, address, columns, rows) => [type, id, 0, ...text(name), 1, 0, 0xff, 0xff, 0xff, ...word(address), ...word(columns), ...word(rows), rows];
  memory.set([
    ...word(0x1337),
    ...block(1, [0, ...word(0x30), ...text("Test 12"), ...word(0x1000), ...word(0x24 + 3 * extra.length), 12, 0, 1]),
    ...block(2, [...word(0x1000), ...word(0x1003), ...word(0x1006)]),
    ...block(3, [
      ...table(0x81, 0, "Commands", AT.commands, 2, 4), ...table(0x80, 1, "Instruments", AT.instruments, 4, 4),
      ...table(0, 8, "Init", AT.init, 2, 4), ...table(0, 7, "Tempo", AT.tempo, 1, 8), 0xff,
    ]),
    ...block(5, [3, ...word(AT.orderLow), ...word(AT.orderHigh), 4, ...word(AT.sequenceLow), ...word(AT.sequenceHigh), ...word(256), ...word(AT.lists), ...word(256), ...word(AT.sequence0)]),
    0xff,
  ], load);
  memory.set(code((a) => a, 0, 0x02, extra), 0x1000);
  return Uint8Array.from([...word(load), ...memory.subarray(load, 0x1030)]);
}
const LAYOUT = driverLayout(fakeDriverFile());

/**
 * The packed tune at $2000 with the zero page at $FB. Used: 1 row of Init, 1 command, 2 instruments, 2 rows of Tempo,
 * 2 sequences. So from $1030 (before the move): Init at $1030 and $1031, Commands at $1032 and $1033, Instruments at
 * $1034, $1036, $1038 and $103A, Tempo at $103C, the pointers at $103E, $1041, $1044 and $1046, the lists of 4 bytes at
 * $1048, $104C and $1050 and the sequences at $1054 and $1058, 4 bytes each. The tune ends at $105C.
 */
const PLACES = new Map([AT.init, AT.commands, AT.instruments, AT.tempo, AT.orderLow, AT.orderHigh, AT.sequenceLow, AT.sequenceHigh].map((a, i) => [a, [0x1030, 0x1032, 0x1034, 0x103c, 0x103e, 0x1041, 0x1044, 0x1046][i]]));
function packedTune(extra = []) {
  const delta = 0x1000;
  const driver = [...code((a) => PLACES.get(a), delta, 0xfb, extra), ...new Array(12 - 3 * extra.length).fill(0)];
  const lists = [[0xa0, 1, 0xff, 0], [0xa0, 0, 0xff, 0], [0xa0, 0, 0xff, 0]];
  return Uint8Array.from([
    ...driver,
    0, 15, // Init: tempo row 0, volume 15
    0, 0, // command 0
    0, 0x12, 0, 0x34, 0, 0x41, 0, 0x08, // instrument columns: instruments 0 and 1
    3, 0x7f,
    ...[0x1048, 0x104c, 0x1050].map((a) => lo(a + delta)), ...[0x1048, 0x104c, 0x1050].map((a) => hi(a + delta)),
    ...[0x1054, 0x1058].map((a) => lo(a + delta)), ...[0x1054, 0x1058].map((a) => hi(a + delta)),
    ...lists.flat(),
    0xa1, 0x83, 0x30, 0x7f, // sequence 0: instrument 1, note $30 for four rows
    0x81, 0x32, 0x00, 0x7f,
  ]);
}
const FIXTURE = packedTune();
const image = (data, load = 0x2000) => ({ data, load });
const decoderFor = (layout) => {
  const format = sidFactoryFormat(() => [layout]);
  return { recognise: (tune) => format.recognise(tune, workBudget()), decode: (tune, match) => format.decode(tune, match, {}, workBudget()) };
};
const format = decoderFor(LAYOUT);
const decodeTune = (tune) => {
  const match = SID_FACTORY_PACKED.recognise(tune, workBudget());
  return match && SID_FACTORY_PACKED.decode(tune, match, {}, workBudget());
};

test("a packed tune is turned back into its song", () => {
  assert.deepEqual([LAYOUT.size, LAYOUT.codeSize, LAYOUT.zeroPage, LAYOUT.refs.length], [0x30, 0x24, 2, 8]);
  const found = format.recognise(image(FIXTURE));
  assert.ok(found);
  const song = format.decode(image(FIXTURE), found);
  assert.equal(song.player, "SID Factory II driver 12.00.1");
  const out = parseSf2(song.bytes), m = out.music;
  assert.deepEqual([out.driver.major, out.driver.minor, out.driver.revision], [12, 0, 1]);
  const at = (address, length) => [...out.image.subarray(address, address + length)];
  assert.deepEqual([0, 1, 2].map((t) => at(m.orderList1 + t * m.orderListSize, 4)), [[0xa0, 1, 0xff, 0], [0xa0, 0, 0xff, 0], [0xa0, 0, 0xff, 0]]);
  assert.deepEqual(at(m.sequence0 + m.sequenceSize, 4), [0x81, 0x32, 0x00, 0x7f]);
  const instruments = tableOf(out, 1);
  assert.deepEqual([0, 1, 2, 3].map((c) => cell(out, instruments, 1, c)), [0x12, 0x34, 0x41, 0x08]);
  assert.deepEqual([0, 1].map((r) => cell(out, tableOf(out, 7), r, 0)), [3, 0x7f]);
  // The driver is the code as it was assembled: no address is left moved.
  const bytes = song.bytes, load = bytes[0] | (bytes[1] << 8);
  assert.deepEqual([...bytes.subarray(2 + 0x1000 - load, 2 + 0x1024 - load)], code((a) => a, 0, 0x02));
});

test("a tune of the first packer, which moved only operands that name the start of a section, is decoded", () => {
  // $1045 is row 1 of the second column of the instrument table, which starts at $1044. The first packer left such an operand alone.
  const layout = driverLayout(fakeDriverFile([0x1045]));
  const tune = packedTune([0x2045]);
  const song = decoderFor(layout).decode(image(tune), layout);
  assert.ok(song.notes.some((n) => n.code === "unpack.early-packer" && n.severity === "approx"));
  // The editor's packer of today moves it with its column: $1037 after trimming, $2037 after the move. That tune is decoded without the note.
  const today = packedTune([0x2037]);
  assert.ok(!decoderFor(layout).decode(image(today), layout).notes.some((n) => n.code === "unpack.early-packer"));
});

test("a tune with a byte that packing the song does not give is refused", () => {
  // A byte behind the code, in the driver's variables, is copied; one in the data is not.
  const extra = Uint8Array.from([...FIXTURE, 0]);
  assert.throws(() => format.decode(image(extra), LAYOUT), /1 bytes after the song data that the packer does not write/);
  const stale = Uint8Array.from(FIXTURE);
  stale[0x3e] ^= 1; // the low byte of the first order list pointer
  assert.throws(() => format.decode(image(stale), LAYOUT), /do not follow the pointer tables/);
  // The second sequence pointer is read from nowhere: only packing the decoded song again shows that it is wrong.
  const pointer = Uint8Array.from(FIXTURE);
  pointer[0x45] ^= 1;
  assert.throws(() => format.decode(image(pointer), LAYOUT), /packing the decoded song again differs at \$2045/);
  assert.equal(format.recognise(image(Uint8Array.from(FIXTURE, (v, i) => (i === 9 ? 0xb9 : v)))), undefined);
});

/** Header fields of a PSID that enters the fake driver as the packer's files do. */
const header = (changes = {}) => ({ init: 0x2000, play: 0x2006, songs: 1, startSong: 1, clock: "PAL", model: "6581", cia: [false], ...changes });
const withHeader = (changes) => format.decode({ ...image(FIXTURE), sid: header(changes) }, LAYOUT);

test("a tune that its header does not play through the driver once per frame is refused", () => {
  assert.equal(withHeader({}).player, "SID Factory II driver 12.00.1");
  assert.throws(() => withHeader({ play: 0x2009 }), /does not call the driver to play it/);
  assert.throws(() => withHeader({ cia: [true] }), /CIA timer/);
  // On NTSC the KERNAL's timer and the video frame have the same rate.
  assert.equal(withHeader({ cia: [true], clock: "NTSC" }).settings.clock, "NTSC");
});

test("a start song other than the first is reported as a difference", () => {
  const note = withHeader({ startSong: 2, songs: 2 }).notes.find((n) => n.code === "unpack.start-song");
  assert.equal(note?.severity, "approx");
});

test("a changed immediate value or I/O address is another driver; a moved address is not", () => {
  // LDA #$0F, STA $D418, LDA $1100, RTS.
  const hash = (volume, sid, data) => codeHash(Uint8Array.from([0xa9, volume, 0x8d, lo(sid), hi(sid), 0xad, lo(data), hi(data), 0x60]));
  assert.notEqual(hash(0x03, 0xd418, 0x1100), hash(0x0f, 0xd418, 0x1100));
  assert.notEqual(hash(0x0f, 0xd438, 0x1100), hash(0x0f, 0xd418, 0x1100));
  assert.equal(hash(0x0f, 0xd418, 0x2200), hash(0x0f, 0xd418, 0x1100));
});

// --- the drivers of SID Factory II -------------------------------------------------------------------------------------

/** Every write to the SID in the first calls of song `song`. */
function writes(memory, init, play, song) {
  const run = captureExecution({ memory, initAddress: init, playAddress: play, a: song, x: 0, y: 0, clock: "PAL", cyclesPerCall: FRAME_CYCLES.PAL, sidAddresses: [0xd400], bankRegister: 0x35 }, { maxCalls: 400 });
  assert.equal(run.failure, undefined);
  return [Array.from(run.register), Array.from(run.value)];
}

/**
 * An original song that plays on all three tracks, put into the driver `file` of the distribution at the addresses its
 * header blocks name. Instruments are [AD, SR, waveform, pulse] for driver 12; driver 11 takes them from a wave table.
 */
function songFor(file, { songs = 1, waveRow = 1 } = {}) {
  const prg = fs.readFileSync(path.join(DRIVERS, `sf2driver${file}.prg`));
  const driver = parseSf2(prg), m = driver.music, image = driver.image.slice(), major = driver.driver.major;
  const put = (id, row, values) => { const t = tableOf(driver, id); values.forEach((v, c) => { image[t.address + c * t.rows + row] = v; }); };
  // The table ids of the editor: 1 instruments, 2 wave, 3 pulse, 7 tempo, 8 init.
  put(7, 0, [3]);
  put(7, 1, [0x7f]);
  if (major === 11) {
    put(8, 0, [0, 15]);
    put(1, 1, [0x12, 0x34, 0x80, 0, 1, waveRow]);
    put(2, 1, [0x41, 0]);
    put(2, 2, [0x7f, 1]);
    put(3, 1, [0x88, 0, 0x7f]);
  } else {
    put(8, 0, [0, 15]);
    put(1, 1, [0x12, 0x34, 0x41, 0x28]);
  }
  // The order lists of further songs take the place of the first sequences; the editor moves those behind the lists.
  const sequence0 = Math.max(m.sequence0, m.orderList1 + songs * 3 * m.orderListSize);
  const sequences = [[0x80, 0, 0x7f], [0xa1, 0x83, 0x30, 0x32, 0x7f], [0x80, 0, 0x7f], [0xa1, 0x87, 0x20, 0x7f]];
  for (let n = 0; n < m.sequenceCount; n++) {
    const at = sequence0 + n * m.sequenceSize;
    if (n < sequences.length) image.set(sequences[n], at);
    image[m.sequencePointersLow + n] = lo(at);
    image[m.sequencePointersHigh + n] = hi(at);
  }
  for (let song = 0; song < songs; song++) {
    put(8, song, [0, 15]); // The init table has one row for each song: the tempo row and the volume.
    for (const [track, sequence] of [1, 3, 1].entries()) {
      const at = m.orderList1 + (song * 3 + track) * m.orderListSize;
      image.set([0xa0 + (song && track === 0 ? 7 : 0), sequence, 0xff, 0], at);
      if (song === 0) { image[m.orderListPointersLow + track] = lo(at); image[m.orderListPointersHigh + track] = hi(at); }
    }
  }
  const end = sequence0 + sequences.length * m.sequenceSize;
  return Uint8Array.from([lo(driver.loadAddress), hi(driver.loadAddress), ...image.subarray(driver.loadAddress, end)]);
}

test("the driver plays a packed tune as it plays the song, and the tune decodes to a song that packs to it", { skip: noDriver }, () => {
  for (const [file, load, zeroPage, songs] of [["11_00", 0x1000, 2, 1], ["11_00", 0xe000, 0xfb, 2], ["12_00_01", 0x0900, 0x80, 1]]) {
    const sf2 = songFor(file, { songs });
    const layout = driverLayout(sf2);
    const data = packSf2(sf2, layout, load, zeroPage, songs);
    const bytes = Uint8Array.from(sf2), origin = bytes[0] | (bytes[1] << 8);
    const memory = new Uint8Array(0x10000);
    memory.set(bytes.subarray(2), origin);
    const decoded = SID_FACTORY_PACKED.recognise(image(data, load), workBudget());
    assert.ok(decoded, file);
    const song = decodeTune(image(data, load));
    assert.equal(song.facts.songs, songs);
    for (let s = 0; s < songs; s++) {
      // The editor selects a song by the order list pointers.
      const selected = Uint8Array.from(memory);
      const { orderPointersLow, orderPointersHigh, orderList1 } = layout.music;
      for (let t = 0; t < 3; t++) { const at = orderList1 + (s * 3 + t) * 256; selected[orderPointersLow + t] = lo(at); selected[orderPointersHigh + t] = hi(at); }
      const expected = writes([{ address: 0, data: selected }], 0x1000, 0x1006, s);
      // All three voices are gated on, so the comparison is of a song that sounds.
      for (const control of [4, 11, 18]) assert.ok(expected[0].some((register, i) => register === control && expected[1][i] & 1), `voice at register ${control}`);
      assert.deepEqual(writes([{ address: load, data }], load, load + 6, s), expected, `${file} song ${s + 1}`);
    }
    assert.deepEqual(packSf2(song.bytes, decoded, load, zeroPage, songs), data);
  }
});

test("a song that plays a table row which the packer drops is reported", { skip: noDriver }, () => {
  const notes = (sf2) => {
    const data = packSf2(sf2, driverLayout(sf2), 0x1000, 2, 1);
    return decodeTune(image(data, 0x1000)).notes.map((n) => n.code);
  };
  assert.ok(!notes(songFor("11_00")).includes("unpack.plays-differently"));
  // Wave row 40 is empty, so the packer drops it; the tune then reads the data that follows the wave table.
  assert.ok(notes(songFor("11_00", { waveRow: 40 })).includes("unpack.plays-differently"));
});

test("convert reads a packed .prg and writes every target from the SIDSource text", { skip: noDriver }, async () => {
  const sf2 = songFor("11_00");
  const prg = Uint8Array.from([0x00, 0x10, ...packSf2(sf2, driverLayout(sf2), 0x1000, 2, 1)]);
  const through = (target) => ["read:prg", "unpack:sf2", "normalise", `plan:${target}`, `write:${target}`];
  const text = await convert(prg, { inputName: "tune.prg", to: "sidsource", method: "decode" });
  assert.deepEqual([text.method, text.chain], ["decode", through("sidsource")]);
  // Back into the editor's own format: written from the text with the driver that is given, not the decoded file.
  const back = await convert(prg, { inputName: "tune.prg", to: "sf2", method: "decode", driver: fs.readFileSync(path.join(DRIVERS, "sf2driver11_00.prg")) });
  assert.deepEqual(back.chain, through("sf2"));
  await assert.rejects(() => convert(prg, { inputName: "tune.prg", to: "sf2", method: "decode" }), /--driver/);
  assert.ok(text.losses.some((loss) => loss.code === "unpack.names"));
  // An NTSC header gives an NTSC score, in convert and in import.
  // Without --method decode nothing is read from the song data: a .prg cannot be traced.
  await assert.rejects(() => convert(prg, { inputName: "tune.prg", to: "sidsource" }), /packed by SID Factory II, which cannot be traced/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "packed-sf2-"));
  const tune = packSf2(sf2, driverLayout(sf2), 0x1000, 2, 1);
  const psid = Buffer.alloc(0x7c);
  psid.write("PSID", 0);
  for (const [at, value] of [[4, 2], [6, 0x7c], [8, 0x1000], [10, 0x1000], [12, 0x1006], [14, 1], [16, 1], [0x76, 0x0018]]) psid.writeUInt16BE(value, at);
  const sid = Buffer.concat([psid, Buffer.from(tune)]);
  assert.match(String.fromCharCode(...(await convert(sid, { inputName: "tune.sid", to: "sidsource", method: "decode" })).output), /mode: NTSC/);
  fs.writeFileSync(path.join(dir, "tune.sid"), sid);
  let out = "", err = "";
  assert.equal(await runCli(["import", "tune.sid", "-o", "tune.yaml", "--json"], { cwd: dir, env: {}, out: (s) => { out += s; }, err: (s) => { err += s; }, outBytes: () => {} }), 0, err);
  const said = JSON.stringify(JSON.parse(out).result.report.warnings);
  assert.match(fs.readFileSync(path.join(dir, "tune.yaml"), "utf8"), /mode: NTSC/);
  assert.match(said, /sound match of the score has not been measured.*sidsource convert[^a-z]*traces it/);
  assert.match(said, /same register values on NTSC/);
});
