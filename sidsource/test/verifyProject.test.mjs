// The `project` and `binary` checks of doc/conversion-guarantees.md: section 3, V71 and V72.
import test from "#test/runner";
import assert from "#test/assert";
import { compareBinary, compareProject } from "../src/verify/native/project/compare.ts";
import { BASE, C4, instrument, pattern, sng } from "./helpers/projectKit.mjs";
import { gts, VERSIONS } from "./helpers/gtFixtures.mjs";
import { buildSwm, instrumentBytes, P1, P2, HAND, HAND_SWS } from "./helpers/swmKit.mjs";
import { ctFile, rowsToSequence, smallSong, structureSong } from "./helpers/ctFixtures.mjs";
import { seqBytes, sf2File, smallSf2, structureSf2, tempoSf2 } from "./helpers/sf2Fixtures.mjs";
import { FORBIDDEN_FOR_ADAPTERS, importGraph } from "./helpers/importGraph.mjs";

const gt = (song) => ({ format: "goattracker", bytes: sng(song) });
const change = (mutate) => { const song = BASE(); mutate(song); return song; };
const check = (a, b, options) => compareProject(gt(a), gt(b), options);
const of = (result, element) => result.classifications.find((r) => r.element === element)?.classification;

test("an identical project passes with every element EXACT, in all four formats", () => {
  const projects = [
    ["goattracker", gts()], ...Object.values(VERSIONS).map((make) => ["goattracker", make()]),
    ["goattracker", gts("GTS5", { songs: [[0, 1, 2, 0, 1, 2]] })],
    ["sidwizard", HAND()], ["sidwizard", HAND_SWS()],
    ["cheesecutter", ctFile(smallSong())], ["cheesecutter", ctFile(structureSong())],
    ["sf2", smallSf2()], ["sf2", structureSf2()], ["sf2", tempoSf2()],
  ];
  for (const [format, bytes] of projects) {
    const result = compareProject({ format, bytes }, { format, bytes: Uint8Array.from(bytes) });
    assert.equal(result.status, "PASS", `${format}: ${JSON.stringify(result.differences.slice(0, 3))} ${result.message}`);
    assert.ok(result.compared > 10);
    assert.deepEqual(result.elements, { EXACT: result.compared });
    assert.equal(result.differenceCount, 0);
  }
});

test("renumbered patterns with adjusted order lists are EQUIVALENT", () => {
  const result = check(BASE(), change((s) => {
    s.patterns = [s.patterns[1], s.patterns[0], s.patterns[2]];
    s.subtunes = [[[1, 0], [2], [2]]];
  }));
  assert.equal(result.status, "PASS", JSON.stringify(result.differences));
  assert.equal(of(result, "pattern 0"), "EQUIVALENT");
  assert.equal(of(result, "order list 1.1"), "EQUIVALENT");
});

test("shared table programs that moved, with their pointers adjusted, are EQUIVALENT", () => {
  const result = check(BASE(), change((s) => {
    s.wave = [[0x41, 0], [0xff, 0], [0x11, 0], [0xff, 0]];
    s.instruments = [instrument("lead", { wave: 3 }), instrument("bass", { wave: 1, pulse: 1 })];
  }));
  assert.equal(result.status, "PASS", JSON.stringify(result.differences));
  assert.equal(of(result, "wave table 0"), "EQUIVALENT");
  assert.equal(of(result, "instrument 1"), "EQUIVALENT");
});

test("a shared pattern that became two copies is EXPANDED, and merged patterns are too", () => {
  const source = change((s) => { s.subtunes = [[[0, 0], [1], [2]]]; });
  const copied = change((s) => { s.patterns.push(s.patterns[0]); s.subtunes = [[[0, 3], [1], [2]]]; });
  const result = check(source, copied);
  assert.equal(result.status, "FAIL");
  assert.equal(of(result, "pattern 0"), "EXPANDED");
  const merged = check(copied, source);
  assert.equal(merged.status, "FAIL");
  assert.equal(of(merged, "pattern 0"), "EXPANDED");
});

test("a missing unused instrument and a missing unreferenced pattern are UNSUPPORTED", () => {
  const unused = change((s) => { s.instruments.push(instrument("spare", { ad: 0x33 })); });
  assert.equal(check(unused, BASE()).status, "FAIL");
  assert.equal(of(check(unused, BASE()), "instrument 3"), "UNSUPPORTED");
  const extra = change((s) => { s.patterns.push(pattern([[1, C4 + 7, 1]])); });
  assert.equal(check(extra, BASE()).status, "FAIL");
  assert.equal(of(check(extra, BASE()), "pattern 3"), "UNSUPPORTED");
});

test("an added element fails when playback reaches it, and is only listed otherwise (V14)", () => {
  const unreached = check(BASE(), change((s) => { s.patterns.push(pattern([[1, C4 + 7, 1]])); }));
  assert.equal(unreached.status, "PASS", JSON.stringify(unreached.differences));
  assert.deepEqual(unreached.differences, [{ element: "pattern 3", classification: "added", reachable: false }]);
  assert.deepEqual(unreached.counts.patterns, { source: 3, candidate: 4 });
  const reached = check(BASE(), change((s) => {
    s.patterns.push(pattern([[1, C4 + 7, 1]]));
    s.subtunes[0][2] = [2, 3];
  }));
  assert.equal(reached.status, "FAIL");
  assert.ok(reached.differences.some((d) => d.element === "pattern 3" && d.classification === "added" && d.reachable));
});

test("a changed value of each kind of element is APPROXIMATE", () => {
  const source = change((s) => { s.speed = [[1, 2]]; s.filter = [[0x90, 0xf1], [0xff, 0]]; s.instruments[0].fields[4] = 1; s.instruments[0].fields[5] = 1; });
  const cases = [
    ["title", (s) => { s.title = "Other"; }],
    ["pattern 0", (s) => { s.patterns[0][2][0] += 1; }],
    ["instrument 1", (s) => { s.instruments[0].fields[0] ^= 1; }],
    ["wave table 0", (s) => { s.wave[0][0] = 0x21; }],
    ["pulse table 0", (s) => { s.pulse[0][1] = 1; }],
    ["filter table 0", (s) => { s.filter[0][1] = 0xf2; }],
    ["speed table 0", (s) => { s.speed[0][1] = 3; }],
    ["order list 1.1", (s) => { s.subtunes[0][0] = [0xf1, 0, 1]; }],
  ];
  for (const [element, mutate] of cases) {
    const other = structuredClone(source);
    mutate(other);
    const result = check(source, other);
    assert.equal(result.status, "FAIL", element);
    assert.equal(of(result, element), "APPROXIMATE", `${element}: ${JSON.stringify(result.differences)}`);
  }
});

test("a renumbered element that playback never reaches needs a probe (V15)", () => {
  const a = change((s) => { s.patterns.push(pattern([[1, C4 + 7, 1]]), pattern([[2, C4 + 9, 1]])); });
  const b = change((s) => { s.patterns.push(a.patterns[4], a.patterns[3]); });
  const open = check(a, b);
  assert.equal(open.status, "INCONCLUSIVE");
  assert.equal(open.reason, "unknown-element");
  assert.equal(of(open, "pattern 3"), "UNKNOWN");
  const asked = [];
  const confirmed = check(a, b, { probe: (request) => (asked.push(request.element), "confirmed") });
  assert.equal(confirmed.status, "PASS");
  assert.deepEqual(asked.sort(), ["pattern 3", "pattern 4"]);
  assert.equal(check(a, b, { probe: () => "different" }).status, "FAIL");
  assert.equal(check(a, b, { probe: () => "unavailable" }).status, "INCONCLUSIVE");
});

test("bytes that belong to nothing make the result INCONCLUSIVE, unless a difference was found (V13, V06)", () => {
  const padded = { format: "goattracker", bytes: Uint8Array.from([...sng(BASE()), 0, 0]) };
  const result = compareProject(padded, gt(BASE()));
  assert.equal(result.status, "INCONCLUSIVE");
  assert.equal(result.reason, "unexplained-bytes");
  assert.equal(compareProject(gt(BASE()), padded).reason, "unexplained-bytes");
  assert.equal(compareProject(padded, gt(change((s) => { s.title = "Other"; }))).status, "FAIL");
  const ct = ctFile(smallSong());
  assert.equal(compareProject({ format: "cheesecutter", bytes: ct }, { format: "cheesecutter", bytes: Buffer.concat([ct, Buffer.from([1])]) }).reason, "unexplained-bytes");
});

test("a damaged file is INCONCLUSIVE in every format, on either side", () => {
  for (const [format, bytes] of [["goattracker", sng(BASE())], ["sidwizard", HAND()], ["cheesecutter", ctFile(smallSong())], ["sf2", smallSf2()]]) {
    for (const damaged of [bytes.subarray(0, 40), new Uint8Array(0), Uint8Array.from({ length: 200 }, (_, i) => i)]) {
      for (const pair of [[bytes, damaged], [damaged, bytes]]) {
        const result = compareProject({ format, bytes: pair[0] }, { format, bytes: pair[1] });
        assert.equal(result.status, "INCONCLUSIVE", format);
        assert.ok(["no-adapter", "unexplained-bytes"].includes(result.reason), result.reason);
        assert.ok(result.message);
      }
    }
  }
});

test("a cut difference list says so and keeps the full number (V71); the result is deterministic (V72)", () => {
  const many = change((s) => { for (let i = 0; i < 130; i++) s.patterns.push(pattern([[i % 4, C4 + (i % 12), 1, 0, i]])); });
  const result = check(many, BASE());
  assert.equal(result.status, "FAIL");
  assert.equal(result.differences.length, 100);
  assert.equal(result.differenceCount, 130);
  assert.equal(result.differencesCut, true);
  assert.equal(result.classifications.filter((r) => r.classification === "UNSUPPORTED").length, 130);
  assert.equal(JSON.stringify(check(many, BASE())), JSON.stringify(result));
  assert.equal(check(BASE(), BASE()).differencesCut, undefined);
});

test("across formats only elements with a rule are classified, all others are UNKNOWN", () => {
  const source = gt(change((s) => { s.title = "Fixture"; s.author = "Tester"; }));
  const swm = ({ author = "Tester:Fixture", second = "bass" } = {}) => ({ format: "sidwizard", bytes: buildSwm({
    author, seqs: [[0x01, 0x02, 0xff, 0x00], [0x03, 0xff, 0x00], [0x03, 0xff, 0x00]], patterns: [P1, P2, P1],
    instruments: [instrumentBytes({ name: "lead" }), instrumentBytes({ name: second })],
  }) });
  const result = compareProject(source, swm());
  assert.equal(result.status, "INCONCLUSIVE", JSON.stringify(result.differences));
  assert.equal(result.reason, "unknown-element");
  for (const element of ["title", "author", "subtune count", "SID count", "instrument count", "pattern count", "order list 1.1", "name of instrument 1"]) {
    assert.ok(["EXACT", "EQUIVALENT"].includes(of(result, element)), `${element} ${of(result, element)}`);
  }
  assert.equal(of(result, "instrument 1"), "UNKNOWN");
  assert.equal(of(result, "pattern 0"), "UNKNOWN");
  assert.equal(of(result, "wave table 0"), "UNKNOWN");
  assert.equal(of(result, "notes 1.1"), "UNKNOWN", "the two files do not hold the same notes");
  assert.equal(new Set(result.classifications.map((r) => r.element)).size, result.classifications.length, "each element once (V10)");

  const other = compareProject(source, swm({ author: "Tester:Else", second: "ba" }));
  assert.equal(other.status, "FAIL");
  assert.equal(of(other, "title"), "APPROXIMATE");
  assert.equal(of(other, "name of instrument 2"), "APPROXIMATE");
  assert.equal(of(compareProject(source, swm({ second: "zzz" })), "name of instrument 2"), "UNSUPPORTED");
  const owned = gt(change((s) => { s.copyright = "2026"; }));
  assert.equal(of(compareProject(owned, swm()), "copyright"), "UNSUPPORTED");
  const spare = gt(change((s) => { s.instruments.push(instrument("lead")); }));
  assert.equal(of(compareProject(spare, swm()), "name of instrument 3"), "UNKNOWN", "an unreached element stays open");
  assert.equal(of(compareProject(spare, swm(), { probe: () => "confirmed" }), "name of instrument 3"), "EQUIVALENT");
});

test("the same pitches in another format's numbering are the same notes", () => {
  const patterns = [
    { packed: [0xb1, 0x01, 0xb5, 0x01], unpacked: 4, rows: 2 },
    { packed: [0x99, 0x02, 0x7e], unpacked: 3, rows: 2 },
    { packed: [0x00], unpacked: 1, rows: 1 },
  ];
  const bytes = buildSwm({ seqs: [[1, 2, 0xff, 0], [3, 0xff, 0], [3, 0xff, 0]], patterns, instruments: [instrumentBytes({ name: "lead" }), instrumentBytes({ name: "bass" })] });
  const result = compareProject(gt(BASE()), { format: "sidwizard", bytes });
  for (const voice of [1, 2, 3]) assert.equal(of(result, `notes 1.${voice}`), "EQUIVALENT");
});

test("no project reader imports a SIDWave importer, exporter or tracker parser (V51)", () => {
  const files = importGraph("verify/native/project/compare.ts");
  assert.ok([...files].some((f) => f.endsWith("sf2.ts")));
  assert.deepEqual([...files].filter((f) => FORBIDDEN_FOR_ADAPTERS.test(f)), []);
});

test("binary passes only when converting back gives the source bytes", async () => {
  const source = { format: "goattracker", bytes: sng(BASE()) };
  const output = Uint8Array.from([1, 2, 3]);
  const seen = [];
  const pass = await compareBinary(source, output, (bytes, format) => (seen.push([bytes, format]), Uint8Array.from(source.bytes)));
  assert.equal(pass.status, "PASS");
  assert.equal(pass.compared, source.bytes.length);
  assert.deepEqual(seen, [[output, "goattracker"]]);
  const changed = Uint8Array.from(source.bytes);
  changed[10] ^= 1;
  const fail = await compareBinary(source, output, async () => changed);
  assert.deepEqual(fail.firstDifference, { offset: 10, expected: source.bytes[10], observed: changed[10] });
  assert.equal(fail.status, "FAIL");
  const short = await compareBinary(source, output, () => source.bytes.subarray(0, -1));
  assert.equal(short.status, "FAIL");
  assert.equal(short.firstDifference.offset, source.bytes.length - 1);
  const error = await compareBinary(source, output, () => { throw new Error("no exporter"); });
  assert.equal(error.status, "INCONCLUSIVE");
  assert.equal(error.reason, "player-failed");
});

test("SID Factory II table names are read from screen codes", () => {
  // The drivers store lower-case letters as the screen codes 1 to 26.
  const ascii = sf2File({ tracks: [[[0xa0, 0]]], sequences: { 0: [0xa0, 0x30] }, wave: { 0: [0x41, 0x00], 1: [0x7f, 0x00] } });
  const screen = Buffer.from(ascii);
  const at = screen.indexOf("Wave\0");
  screen.set([0x57, 0x01, 0x16, 0x05], at);
  const result = compareProject({ format: "sf2", bytes: ascii }, { format: "sf2", bytes: screen });
  // The bytes of the name belong to the driver, which is compared as bytes.
  assert.deepEqual(result.differences.map((d) => d.element), ["driver"]);
});

test("an element that the player selects by number pairs by that number, not along the references", () => {
  // Pattern 0 starts without an instrument, so the channel plays instrument 1 (`initsong` of gplay.c).
  const source = change((s) => { s.patterns[0] = pattern([[0, C4], [2, C4 + 4, 2]]); });
  const swapped = change((s) => {
    s.instruments = [s.instruments[1], s.instruments[0]];
    s.patterns[0] = pattern([[0, C4], [2, C4 + 4, 1]]);
    s.patterns[1][0][1] = 1;
  });
  const result = check(source, swapped);
  assert.equal(result.status, "FAIL", JSON.stringify(result.differences));
  assert.equal(of(result, "instrument 1"), "APPROXIMATE");
});

test("an added instrument 63 sets the start tempo, so playback reaches it", () => {
  const source = change((s) => { while (s.instruments.length < 62) s.instruments.push(instrument(`x${s.instruments.length}`)); });
  const added = structuredClone(source);
  added.instruments.push(instrument("tempo", { ad: 0x0c, wave: 0 }));
  const result = check(source, added);
  assert.equal(result.status, "FAIL");
  assert.deepEqual(result.differences, [{ element: "instrument 63", classification: "added", reachable: true }]);
});

test("CheeseCutter and SID Factory II start every voice with instrument 0", () => {
  // Both instruments are named on notes; the note before the first of them plays instrument 0.
  const ct = (first, a, b) => ({ format: "cheesecutter", bytes: ctFile(smallSong({
    sequences: {
      1: rowsToSequence([{ note: 36 }, { note: 40, inst: first }, { note: 43, inst: 1 - first }, { note: 1 }]),
      2: rowsToSequence([{ note: 24, inst: 1 - first }, { note: 1 }]),
    },
    instruments: { 0: a, 1: b },
  })) });
  const one = [0x08, 0xa5, 0x80, 0x41, 0, 1, 0, 1], two = [0x2a, 0x89, 0x00, 0x21, 0, 0, 0, 3];
  const cc = compareProject(ct(1, one, two), ct(0, two, one));
  assert.equal(cc.status, "FAIL", JSON.stringify(cc.differences));
  assert.equal(of(cc, "instrument 0"), "APPROXIMATE");

  const sf = (first, a, b) => ({ format: "sf2", bytes: sf2File({
    tracks: [[[0, 1]], [[0, 0]], [[0, 0]]],
    sequences: { 1: seqBytes([[null, 0x30], [first, 0x34], [1 - first, 0x37], [null, 0]]) },
    instruments: { 0: a, 1: b },
    wave: { 0: [0x41, 0], 1: [0x7f, 0], 2: [0x21, 0], 3: [0x7f, 2] },
  }) });
  const x = [0x08, 0xa5, 0x80, 0, 0, 0], y = [0x2a, 0x89, 0x80, 0, 0, 2];
  const other = compareProject(sf(1, x, y), sf(0, y, x));
  assert.equal(other.status, "FAIL", JSON.stringify(other.differences));
  assert.equal(of(other, "instrument 0"), "APPROXIMATE");
});

test("SID Factory II instrument flags select HR rows by number, so swapped rows are a difference", () => {
  const sf = (hr) => ({ format: "sf2", bytes: smallSf2({ hr }) });
  const result = compareProject(sf({ 0: [0x0f, 0], 1: [0x11, 0x22], 2: [0x33, 0x44] }), sf({ 0: [0x0f, 0], 1: [0x33, 0x44], 2: [0x11, 0x22] }));
  assert.equal(result.status, "FAIL", JSON.stringify(result.differences));
  assert.equal(of(result, "hr 1"), "APPROXIMATE");
});

test("SID-Wizard reads instrument 1 for a note before any instrument, so it pairs by its number", () => {
  const lead = instrumentBytes({ name: "lead", ad: 0x19 }), other = instrumentBytes({ name: "other", ad: 0x2a, wave: 0x11 });
  const swm = (second, instruments) => {
    const packed = [0x31, 0x7e, 0xb5, second, 0x7e];
    return { format: "sidwizard", bytes: buildSwm({ seqs: [[1, 0xff, 0], [0xfe], [0xfe]], patterns: [{ packed, unpacked: packed.length, rows: 4 }], instruments }) };
  };
  const result = compareProject(swm(2, [lead, other]), swm(1, [other, lead]));
  assert.equal(result.status, "FAIL", JSON.stringify(result.differences));
  assert.equal(of(result, "instrument 1"), "APPROXIMATE");
});

test("V17: across formats no probe confirms an instrument, a pattern or a table", () => {
  const source = gt(change((s) => { s.title = "Fixture"; s.author = "Tester"; }));
  const swm = { format: "sidwizard", bytes: buildSwm({
    author: "Tester:Fixture", seqs: [[0x01, 0x02, 0xff, 0x00], [0x03, 0xff, 0x00], [0x03, 0xff, 0x00]], patterns: [P1, P2, P1],
    instruments: [instrumentBytes({ name: "lead" }), instrumentBytes({ name: "bass" })],
  }) };
  const result = compareProject(source, swm, { probe: () => "confirmed" });
  for (const element of ["instrument 1", "instrument 2", "pattern 0", "pattern 1", "pattern 2", "wave table 0", "pulse table 0"]) {
    assert.equal(of(result, element), "UNKNOWN", element);
  }
  assert.equal(result.status, "INCONCLUSIVE");
});

test("V16: instruments that every note names may be renumbered, the start instrument included", () => {
  // Both instruments are swapped and every reference follows.
  const source = change((s) => { s.patterns = [pattern([[0, C4, 1], [2, C4 + 4, 1]]), pattern([[0, C4 - 24, 2], [2, 0xbe]]), pattern([])]; });
  const output = structuredClone(source);
  output.instruments.reverse();
  output.patterns = [pattern([[0, C4, 2], [2, C4 + 4, 2]]), pattern([[0, C4 - 24, 1], [2, 0xbe]]), pattern([])];
  const result = check(source, output);
  assert.equal(result.status, "PASS", JSON.stringify(result.differences));

  const ct = (a, b, one, two) => ({ format: "cheesecutter", bytes: ctFile(smallSong({
    sequences: { 1: rowsToSequence([{ note: 36, inst: a }, { note: 40, inst: b }, { note: 1 }]), 2: rowsToSequence([{ note: 24, inst: b }, { note: 1 }]) },
    instruments: { 0: one, 1: two },
  })) });
  const i = [0x08, 0xa5, 0x80, 0x41, 0, 1, 0, 1], j = [0x2a, 0x89, 0x00, 0x21, 0, 0, 0, 3];
  const cc = compareProject(ct(0, 1, i, j), ct(1, 0, j, i));
  assert.equal(cc.status, "PASS", JSON.stringify(cc.differences));

  const sf = (a, b, one, two) => ({ format: "sf2", bytes: sf2File({
    tracks: [[[0, 1]], [[0, 0]], [[0, 0]]],
    sequences: { 1: seqBytes([[a, 0x30], [b, 0x34], [null, 0]]) },
    instruments: { 0: one, 1: two },
    wave: { 0: [0x41, 0], 1: [0x7f, 0], 2: [0x21, 0], 3: [0x7f, 2] },
  }) });
  const x = [0x08, 0xa5, 0x80, 0, 0, 0], y = [0x2a, 0x89, 0x80, 0, 0, 2];
  const other = compareProject(sf(0, 1, x, y), sf(1, 0, y, x));
  assert.equal(other.status, "PASS", JSON.stringify(other.differences));

  const lead = instrumentBytes({ name: "lead", ad: 0x19 }), bass = instrumentBytes({ name: "bass", ad: 0x2a, wave: 0x11 });
  const swm = (first, second, instruments) => {
    const packed = [0xb1, first, 0xb5, second, 0x7e];
    return { format: "sidwizard", bytes: buildSwm({ seqs: [[1, 0xff, 0], [0xfe], [0xfe]], patterns: [{ packed, unpacked: packed.length, rows: 3 }], instruments }) };
  };
  const wizard = compareProject(swm(1, 2, [lead, bass]), swm(2, 1, [bass, lead]));
  assert.equal(wizard.status, "PASS", JSON.stringify(wizard.differences));
});

test("V16: the wave program at row 0 of CheeseCutter and SID Factory II pairs by its place while the start instrument plays", () => {
  // A note comes before the first instrument column. The output moves the program of instrument 0 from row 0 to row 2.
  const ct = (at, rows) => ({ format: "cheesecutter", bytes: ctFile(smallSong({
    sequences: { 1: rowsToSequence([{ note: 36 }, { note: 1 }]), 2: rowsToSequence([{ note: 1 }]) },
    instruments: { 0: [0x08, 0xa5, 0x80, 0x41, 0, 0, 0, at] },
    wave: rows,
  })) });
  // Row 0 of the CheeseCutter wave table is empty, so `wave` starts at row 1.
  const cc = compareProject(ct(0, [[0, 0x41], [0x7f, 0]]), ct(3, [[0, 0x21], [0x7f, 0], [0, 0], [0, 0x41], [0x7f, 3]]));
  assert.equal(of(cc, "wave program 0"), "APPROXIMATE", JSON.stringify(cc.differences));

  const sf = (at, wave) => ({ format: "sf2", bytes: sf2File({
    tracks: [[[0, 1]], [[0, 0]], [[0, 0]]],
    sequences: { 1: seqBytes([[null, 0x30], [null, 0]]) },
    instruments: { 0: [0x08, 0xa5, 0x80, 0, 0, at] },
    wave,
  }) });
  const other = compareProject(sf(0, { 0: [0x41, 0], 1: [0x7f, 0], 2: [0x21, 0], 3: [0x7f, 2] }),
    sf(2, { 0: [0x21, 0], 1: [0x7f, 0], 2: [0x41, 0], 3: [0x7f, 2] }));
  assert.equal(of(other, "wave program 0"), "APPROXIMATE", JSON.stringify(other.differences));
});

test("V16: blank instruments up to number 63 leave the start tempo, so they are only listed", () => {
  const padded = change((s) => { while (s.instruments.length < 63) s.instruments.push(instrument("", { ad: 0, sr: 0, wave: 0, gate: 0, first: 0 })); });
  const result = check(BASE(), padded);
  assert.equal(result.status, "PASS", JSON.stringify(result.differences));
  assert.equal(result.differences.filter((d) => d.classification === "added" && d.reachable).length, 0);
});
