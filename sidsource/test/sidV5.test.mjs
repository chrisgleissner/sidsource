import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import { parseSidFile, writeSidFile } from "../src/sidFile.js";
import { editSidHeader } from "../src/sidEdit.js";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { compileSidSourceToPrg, compileSidSourceToSid } from "../src/sidSourceCompiler.js";
import { planSidV5, sidV5Addresses, sidV5Panning, SID_PAN_LAYOUTS, SID_PAN_MODES } from "../src/sidV5.js";

// The placement tables of HVSC DOCUMENTS/SID_file_format.txt, for 1 to 15 SIDs.
const TABLES = JSON.parse(fs.readFileSync(new URL("./fixtures/sidV5Panning.json", import.meta.url), "utf8"));
const PAYLOAD = Uint8Array.from([0xa9, 0x00, 0x60, 0x60]);
const v5 = (over = {}) => ({ count: 8, addressLayout: 4, panLayout: "lcr", panMode: "group", fmOpl: false, ...over });
const file = (over = {}) => ({
  magic: "PSID", version: 5, loadAddress: 0x1000, initAddress: 0x1000, playAddress: 0x1003, songs: 2, startSong: 1, speed: 0,
  name: "Name", author: "Author", released: "2026", clock: "PAL", sidModels: ["8580", "unknown", "unknown"], v5: v5(), payload: PAYLOAD, ...over,
});

test("version 5 panning matches every table of the format", () => {
  for (const layout of SID_PAN_LAYOUTS) for (const mode of SID_PAN_MODES) {
    const rows = Array.from({ length: 15 }, (_, i) => sidV5Panning(i + 1, layout, mode).join(""));
    assert.deepEqual(rows, TABLES[`${layout}/${mode}`], `${layout}/${mode}`);
  }
});

test("version 5 addresses follow the layouts, their limits and an own start", () => {
  const limits = [15, 15, 12, 6, 15, 12, 4];
  limits.forEach((limit, layout) => {
    const all = sidV5Addresses(limit, layout);
    assert.equal(new Set(all).size, limit);
    assert.ok(all.every((address) => (address >= 0xd400 && address <= 0xd7e0) || (address >= 0xde00 && address <= 0xdfe0)));
    assert.equal(sidV5Addresses(limit + 1, layout), undefined);
  });
  assert.deepEqual(sidV5Addresses(4, 4), [0xd400, 0xd420, 0xd480, 0xd4a0]);
  assert.deepEqual(sidV5Addresses(4, 6), [0xd400, 0xd500, 0xde00, 0xdf00]);
  assert.deepEqual(sidV5Addresses(3, 3, 0xde00), [0xd400, 0xde00, 0xdf00]);
  assert.equal(sidV5Addresses(4, 3, 0xde00), undefined);
});

test("version 5 files survive writing and reading", () => {
  const long = "A title that is longer than thirty-two characters";
  for (const over of [
    {}, { v5: v5({ count: 1, addressLayout: 0, fmOpl: true }) }, { v5: v5({ count: 3, addressLayout: 3, start: 0xde00 }) },
    { v5: v5({ songLengthsMs: [164_554, 5_999_999] }) }, { name: long, author: "Somebody", released: "2026 Somewhere" },
  ]) {
    const input = file(over);
    const parsed = parseSidFile(writeSidFile(input));
    assert.deepEqual(parsed.v5, input.v5);
    assert.deepEqual([parsed.name, parsed.author, parsed.released, [...parsed.payload]], [input.name, input.author, input.released, [...PAYLOAD]]);
    assert.deepEqual(parsed.sidAddresses, sidV5Addresses(input.v5.count, input.v5.addressLayout, input.v5.start));
    assert.deepEqual(parsed.warnings, []);
  }
  // The length table is not part of the C64 data: 2:44.554 is $02 $44 $05 $54.
  assert.deepEqual([...writeSidFile(file({ v5: v5({ songLengthsMs: [164_554, 1000] }) })).slice(-8)], [2, 0x44, 5, 0x54, 0, 1, 0, 0]);
});

test("version 5 refuses what the format does not allow", () => {
  const bad = (over, code) => assert.throws(() => writeSidFile(file(over)), (e) => e.code === code, code);
  bad({ v5: v5({ count: 16 }) }, "bad_sid_address");
  bad({ v5: v5({ addressLayout: 7 }) }, "bad_sid_address");
  bad({ v5: v5({ count: 4, addressLayout: 6, fmOpl: true }) }, "bad_sid_address");
  bad({ v5: v5({ songLengthsMs: [1] }) }, "bad_field");
  bad({ v5: undefined }, "bad_field");
  bad({ version: 4 }, "bad_field");
  bad({ name: "n".repeat(60), author: "a".repeat(40) }, "bad_string");
  const broken = writeSidFile(file({ v5: v5({ songLengthsMs: [1000, 2000] }) }));
  broken[broken.length - 7] = 0x75;
  const parsed = parseSidFile(broken);
  assert.equal(parsed.v5.songLengthsMs, undefined);
  assert.match(parsed.warnings.join(), /song lengths/);
  assert.equal(parsed.payload.length, PAYLOAD.length);
});

test("the header editor changes texts and the model of a version 5 file and refuses what it cannot keep", () => {
  const bytes = writeSidFile(file({ v5: v5({ songLengthsMs: [1000, 2000] }) }));
  const title = "Another title that needs more than 32 characters";
  const edited = editSidHeader(bytes, { name: title, sidModel: "6581" });
  const parsed = parseSidFile(edited.bytes);
  assert.deepEqual([parsed.name, parsed.author, parsed.sidModels[0], parsed.v5.songLengthsMs], [title, "Author", "6581", [1000, 2000]]);
  assert.deepEqual(parsed.v5.panLayout, "lcr");
  assert.deepEqual(edited.warnings, []);
  for (const fields of [{ version: 4 }, { secondSidAddress: 0xd420 }, { sid2Model: "6581" }, { songs: 1 }]) assert.throws(() => editSidHeader(bytes, fields), /version 5|song lengths/);
});

const sid = (id, address, pan, model) => ({ id: `s${id}`, address, ...(pan ? { pan } : {}), ...(model ? { model } : {}) });
const LAYOUT8 = [0xd400, 0xd480, 0xd500, 0xd580, 0xd420, 0xd4a0, 0xd520, 0xd5a0];
const sidesOf = (sids, plan) => {
  const slots = sidV5Addresses(plan.count, plan.addressLayout, plan.start);
  const sides = sidV5Panning(plan.count, plan.panLayout, plan.panMode);
  return plan.addresses.map((address) => sides[slots.indexOf(address)]);
};

test("the export keeps addresses, sides and models that version 5 can hold, without a note", () => {
  const plain = planSidV5(LAYOUT8.map((address, i) => sid(i, address)));
  assert.deepEqual([plain.addresses, plain.addressLayout, plain.notes, plain.model], [LAYOUT8, 4, [], undefined]);
  const one = planSidV5([sid(1, 0xd400, "Right 5", "8580"), sid(2, 0xd420, "Left 5")]);
  assert.deepEqual([one.addresses, one.panMode, one.model, one.notes], [[0xd400, 0xd420], "reverse", "8580", []]);
});

test("the export moves a SID to another address when that keeps its side", () => {
  // Left, left, right, right at $20 steps is a placement of its own; left, right, right, left is not.
  const sids = ["Left 5", "Right 5", "Right 5", "Left 5"].map((pan, i) => sid(i, 0xd400 + 0x20 * i, pan));
  const plan = planSidV5(sids);
  assert.deepEqual(sidesOf(sids, plan), ["L", "R", "R", "L"]);
  assert.deepEqual([...plan.addresses].sort(), sids.map(({ address }) => address));
  assert.deepEqual(plan.notes.map(({ code, loss }) => [code, loss]), [["SID-ADDRESS", false]]);
});

test("the export names what version 5 cannot hold, always decides alike, and follows the composer", () => {
  const sids = [sid(1, 0xd400, "Left 3", "6581"), sid(2, 0xd460, "Left 5", "8580"), sid(3, 0xd520, "Left 5", "8580"), sid(4, 0xde00, "Center", "8580")];
  const plan = planSidV5(sids);
  assert.deepEqual(planSidV5(sids), plan);
  assert.deepEqual(plan.addresses.length, new Set(plan.addresses).size);
  assert.equal(plan.model, "8580");
  assert.deepEqual([...new Set(plan.notes.map(({ code }) => code))].sort(), ["SID-ADDRESS", "SID-MODEL", "SID-PAN"]);
  const own = planSidV5(sids, { model: "6581", panLayout: "centered", panMode: "direct", addressLayout: 1 });
  assert.deepEqual([own.model, own.panLayout, own.addressLayout, [...own.addresses].sort()], ["6581", "centered", 1, [0xd400, 0xd440, 0xd480, 0xd4c0]]);
  // Equal numbers of both models: the first one that the score names.
  assert.equal(planSidV5(sids.slice(0, 2)).model, "6581");
  assert.throws(() => planSidV5(sids, { addressLayout: 6, }, false) && planSidV5(Array.from({ length: 5 }, (_, i) => sid(i, 0xd400 + 0x20 * i)), { addressLayout: 6 }), /does not hold 5 SIDs/);
});

const score = (sids, extra = "") => `sidsource: 1.8
title: T
tempo: 120
mode: PAL
sids:
${sids.map(([address, rest], i) => `  - { id: s${i + 1}, address: "$${address.toString(16).toUpperCase()}"${rest ?? ""} }`).join("\n")}
instruments: { lead: { waveform: saw, adsr: [0, 4, 12, 4] } }
voices:
${sids.map((_, i) => `  - { id: ${3 * i + 1}, name: v${3 * i + 1}, instrument: lead, patterns: { a: { groove: "C4*4 E4*4 G4*4 C5*4" } } }`).join("\n")}
timeline: [{ section: a, bars: 1, layers: { ${sids.map((_, i) => `v${3 * i + 1}: a`).join(", ")} } }]
${extra}`;
const parse = (...args) => parseSidSource(score(...args));

test("a score with four SIDs compiles to a version 5 file that writes to the addresses of its header", () => {
  const doc = parse([[0xd400, ", pan: Left 5"], [0xd460, ", pan: Right 5"], [0xd520, ", pan: Right 5"], [0xde00, ", pan: Left 5"]]);
  const { bytes, summary } = compileSidSourceBytes(doc, { format: "sid" });
  const parsed = parseSidFile(bytes);
  assert.deepEqual([parsed.version, parsed.v5.count, parsed.warnings], [5, 4, []]);
  assert.deepEqual([...summary.sidExport.sids.map(({ address }) => address)].sort(), parsed.sidAddresses);
  assert.match(summary.warnings.join("\n"), /SID-ADDRESS/);
  // The code is the one of the same score written for these addresses.
  const moved = { ...doc, sids: doc.sids.map((entry, i) => ({ ...entry, address: summary.sidExport.sids[i].address })) };
  assert.deepEqual([...bytes.subarray(0x7c)], [...compileSidSourceToPrg(moved).prg]);
});

test("up to three SIDs keep their version 4 file, and strict refuses to lose their placement", () => {
  const doc = parse([[0xd400, ", pan: Left 5, model: 6581"], [0xd420, ", pan: Right 5, model: 8580"]].map(([a, r]) => [a, r.replace(/model: (\d+)/, 'model: "$1"')]));
  const plain = compileSidSourceBytes(doc, { format: "sid" });
  assert.equal(parseSidFile(plain.bytes).version, 3);
  assert.deepEqual([...plain.bytes], [...compileSidSourceToSid(doc, compileSidSourceToPrg(doc).prg).sid]);
  assert.match(plain.summary.warnings.join("\n"), /SID-PAN.*version 5/);
  assert.throws(() => compileSidSourceBytes(doc, { format: "sid", sid: { strict: true } }), /would not hold the whole score/);
  const five = parseSidFile(compileSidSourceBytes(doc, { format: "sid", sid: { version: 5, model: "8580" } }).bytes);
  assert.deepEqual([five.version, five.sidModels[0], five.v5.panLayout, five.v5.panMode], [5, "8580", "standard", "direct"]);
});

test("a code that is compiled already keeps its addresses or is refused", () => {
  const good = parse([[0xd400], [0xd420], [0xd480], [0xd4a0]]);
  assert.deepEqual(parseSidFile(compileSidSourceToSid(good, compileSidSourceToPrg(good).prg).sid).sidAddresses, [0xd400, 0xd420, 0xd480, 0xd4a0]);
  const odd = parse([[0xd400], [0xd460], [0xd520], [0xde00]]);
  assert.throws(() => compileSidSourceToSid(odd, compileSidSourceToPrg(odd).prg), /no address layout/);
});
