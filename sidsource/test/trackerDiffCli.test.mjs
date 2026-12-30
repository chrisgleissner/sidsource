// `sidwave diff` on tracker files, through the command line.
import test from "#test/runner";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../src/cli.ts";
import { fileURLToPath } from "node:url";
import { convert } from "../src/interchange/convert.ts";
import { BASE, C4, instrument, pattern, sng } from "./helpers/projectKit.mjs";
import { ctFile, smallSong } from "./helpers/ctFixtures.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";

const BIN = fileURLToPath(new URL("../bin/sidsource.js", import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-diff-"));
const write = (name, bytes) => { const file = path.join(dir, name); fs.writeFileSync(file, bytes); return file; };
// Without the relocator unless a test names it, so that the output does not depend on the machine.
const { GT2RELOC: _gt, ...bare } = process.env;
/** Runs the command in this process, with the result in the form of spawnSync. */
async function run(args, env = bare) {
  let stdout = "", stderr = "";
  const status = await runCli([...args], { cwd: dir, env, out: (t) => { stdout += t; }, err: (t) => { stderr += t; }, outBytes: () => {} });
  return { status, stdout, stderr };
}
const diff = (a, b, ...rest) => run(["diff", a, b, ...rest]);

const edited = (change) => { const song = BASE(); change(song); return sng(song); };
const a = write("a.sng", sng(BASE()));

test("diff of two GoatTracker songs names notes, instruments, tables, order lists and the loop in the editor's numbering", async () => {
  const b = write("b.sng", edited((s) => {
    s.patterns[0] = pattern([[0, C4 + 2, 1], [2, C4 + 4, 0, 0xf, 3]]);
    s.instruments[1] = instrument("bass", { wave: 3, pulse: 1, sr: 0xac });
    s.subtunes = [[[0, 1], [2, 2], [3]]];
    s.restarts = [1, 0, 0];
    s.patterns.push(pattern([[0, C4, 1]]));
    s.wave = [[0x21, 0], [0xff, 0], [0x41, 0], [0xff, 0]];
  }));
  const out = await diff(a, b);
  assert.equal(out.status, 1, out.stderr);
  for (const line of [
    "pattern 00 row 00: note C-4 -> D-4",
    "pattern 00 row 02: tempo 3 added",
    'instrument 02 "bass": release 4 -> C',
    "wave table row 01: 11 00 -> 21 00",
    "voice 2 order list position 01: pattern 02 inserted",
    "voice 3 order list position 00: plays pattern 03 instead of 02",
    "voice 1 order list: loop moved from position 00 to 01",
    "pattern 02: no longer shared: voice 3 order list position 00 now plays pattern 03",
    "pattern 03: added",
    "player cycles: not measured (player-unavailable: GT2RELOC does not name the gt2reloc of GoatTracker)",
  ]) assert.ok(out.stdout.includes(line), `${line}\n${out.stdout}`);
  assert.match(out.stdout, /file size: \d+ -> \d+ bytes \(\+\d+\)\n/);
  assert.match(out.stdout, /\nsummary: \d+ changes \([^)]*\)\n$/);
});

test("diff matches renumbered patterns and instruments by content and groups equal changes", async () => {
  const renumbered = write("renumbered.sng", edited((s) => {
    s.patterns = [s.patterns[1], s.patterns[0], s.patterns[2]];
    s.subtunes = [[[1, 0], [2], [2]]];
  }));
  const out = await diff(a, renumbered);
  assert.match(out.stdout, /patterns: renumbered: 00 -> 01, 01 -> 00\n/);
  assert.doesNotMatch(out.stdout, /note |order list|added|removed/);

  const twice = write("twice.sng", edited((s) => { s.patterns[0] = pattern([[0, C4, 2], [2, C4 + 4, 2]]); }));
  const once = write("once.sng", edited((s) => { s.patterns[0] = pattern([[0, C4, 1], [2, C4 + 4, 1]]); }));
  assert.match((await diff(once, twice)).stdout, /pattern 00 rows 00, 02: instrument 01 -> 02\n/);
});

test("diff exit codes, --json and stored data that is not music", async () => {
  const same = await diff(a, a);
  assert.equal(same.status, 0, same.stderr);
  assert.match(same.stdout, /summary: no differences/);

  const json = await diff(a, write("c.sng", edited((s) => { s.title = "Other"; })), "--json");
  assert.equal(json.status, 1);
  const { ok, result } = JSON.parse(json.stdout);
  assert.equal(ok, false);
  assert.deepEqual(result.changes, [{ kind: "name", scope: "song", what: 'title "Fixture" -> "Other"' }]);
  assert.deepEqual(result.size.file, { a: fs.statSync(a).size, b: fs.statSync(path.join(dir, "c.sng")).size });

  const trailer = write("trailer.sng", Buffer.concat([sng(BASE()), Buffer.from([1, 2, 3])]));
  assert.equal((await diff(a, trailer)).status, 1);
  assert.equal((await diff(a, trailer, "--ignore-formatting")).status, 0);
  assert.equal((await diff(a, "missing.sng")).status, 3);
});

test("diff refuses two formats with the conversion check as the hint", async () => {
  const swm = write("a.swm", (await convert(sng(BASE()), { inputName: "a.sng", to: "sidwizard" })).output);
  const out = await diff(a, swm);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /GoatTracker file.*SID-Wizard file.*convert .*--verify-native/s);
});

test("diff reads SID-Wizard and CheeseCutter files", async () => {
  const swm = async (name, song) => write(name, (await convert(sng(song), { inputName: "x.sng", to: "sidwizard" })).output);
  const changed = BASE();
  changed.patterns[0] = pattern([[0, C4 + 2, 1], [2, C4 + 4]]);
  const out = await diff(await swm("one.swm", BASE()), await swm("two.swm", changed));
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, /\(SID-Wizard\)\n\s+pattern 01 row 00: note C-4 -> D-4\n/);

  const ct = await diff(write("a.ct", ctFile(smallSong())), write("b.ct", ctFile(smallSong({ speed: 4 }))));
  assert.equal(ct.status, 1, ct.stderr);
  assert.match(ct.stdout, /start tempo: \d+ -> \d+ calls per row/);

});

const sf2Driver = path.join(toolPath("SIDSOURCE_SF2_DIR") ?? "", "SIDFactoryII/drivers/sf2driver11_05.prg");
test("diff reads SID Factory II files and measures them in their own driver",
  { skip: skipUnless("SIDSOURCE_SF2_DIR", fs.existsSync(sf2Driver), "the SID Factory II drivers are not available") }, async () => {
    const driver = fs.readFileSync(sf2Driver);
    const sf2 = async (name, song) => write(name, (await convert(sng(song), { inputName: "x.sng", to: "sf2", driver })).output);
    const changed = BASE();
    changed.patterns[0] = pattern([[0, C4 + 2, 1], [2, C4 + 4]]);
    const out = await diff(await sf2("one.sf2", BASE()), await sf2("two.sf2", changed));
    assert.equal(out.status, 1, out.stderr);
    assert.match(out.stdout, /\(SID Factory II\)\n\s+pattern 00 row 00: note C-4 -> D-4\n/);
    assert.match(out.stdout, /peak player cycles per call \(measured\): \d+ -> \d+/);
  });

test("git shows the musical diff of a tracker file with the configured driver", async () => {
  const repo = fs.mkdtempSync(path.join(dir, "repo-"));
  const git = (...args) => {
    const out = spawnSync("git", args, { cwd: repo, env: { ...bare, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout;
  };
  git("init", "-q");
  git("config", "user.email", "t@example.invalid");
  git("config", "user.name", "t");
  git("config", "diff.sidwave.command", `"${process.execPath}" "${BIN}" diff --git`);
  fs.writeFileSync(path.join(repo, ".gitattributes"), "*.sng diff=sidwave\n");
  fs.writeFileSync(path.join(repo, "song.sng"), sng(BASE()));
  git("add", ".");
  git("commit", "-qm", "one");
  fs.writeFileSync(path.join(repo, "song.sng"), edited((s) => { s.title = "Other"; }));
  assert.match(git("diff"), /a\/song\.sng -> b\/song\.sng \(GoatTracker\)\n\s+song: title "Fixture" -> "Other"\nfile size: .*\nsummary: 1 change /);
});

const relocator = toolPath("GT2RELOC");
test("diff measures packed size, peak cycles and audible ranges in the GoatTracker player",
  { skip: skipUnless("GT2RELOC", Boolean(relocator) && fs.existsSync(relocator), "gt2reloc is not available") }, async () => {
    const b = write("d.sng", edited((s) => { s.patterns[0] = pattern([[0, C4 + 2, 1], [2, C4 + 4]]); }));
    const out = await run(["diff", a, b, "--audible", "--json"], { ...bare, GT2RELOC: relocator });
    assert.equal(out.status, 1, out.stderr);
    const { result } = JSON.parse(out.stdout);
    assert.ok(result.size.packed.a > 0 && result.peakCycles.a > 0, out.stdout);
    assert.ok(result.audible.ranges.length > 0 && result.audible.ranges.every((r) => r.end > r.start && r.voices.includes("voice 1")), out.stdout);
    const same = await run(["diff", a, a, "--audible"], { ...bare, GT2RELOC: relocator });
    assert.match(same.stdout, /playback: same register writes/);
  });
