// The `project` and `binary` checks of doc/conversion-guarantees.md: section 3, V71 and V72.
import test from "#test/runner";
import assert from "#test/assert";
import { compareBinary, compareProject } from "../src/verify/native/project/compare.ts";
import { BASE, C4, instrument, pattern, sng } from "./helpers/projectKit.mjs";
import { gts, VERSIONS } from "./helpers/gtFixtures.mjs";
import { buildSwm, instrumentBytes, P1, P2, HAND, HAND_SWS } from "./helpers/swmKit.mjs";
import { ctFile, smallSong, structureSong } from "./helpers/ctFixtures.mjs";
import { sf2File, smallSf2, structureSf2, tempoSf2 } from "./helpers/sf2Fixtures.mjs";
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
