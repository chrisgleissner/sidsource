// `convert` checks and stages every requested file, then publishes the output, score and report in that order.
import test from "#test/runner";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../src/cli.ts";
import { convert } from "../src/interchange/convert.ts";
import { gts } from "./helpers/gtFixtures.mjs";
import { fakeAdapter } from "./helpers/fakeNative.mjs";

const SONG = Buffer.from((await convert(gts(), { from: "goattracker", to: "goattracker" })).output);
const canDeny = process.platform !== "win32" && process.getuid?.() !== 0;

function folder() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-targets-")));
  fs.writeFileSync(path.join(dir, "song.sng"), SONG);
  fs.writeFileSync(path.join(dir, "out.sng"), "old");
  fs.mkdirSync(path.join(dir, "folder"));
  return dir;
}
let loads = 0;
const counting = () => {
  const adapter = fakeAdapter("goattracker");
  return [{ format: "goattracker", load: (bytes) => { loads++; return adapter.load(bytes); } }];
};
async function run(dir, args, adapters = counting()) {
  const out = [], err = [];
  const code = await runCli(["convert", "song.sng", ...args], { cwd: dir, out: (t) => out.push(t), err: (t) => err.push(t), outBytes: () => {}, env: {}, nativeAdapters: adapters });
  return { code, out: out.join(""), err: err.join("") };
}
const read = (dir, name) => fs.readFileSync(path.join(dir, name), "utf8");
const listing = (dir) => fs.readdirSync(dir).sort();

const refused = [
  ["--keep-score names a directory", ["out.sng", "--keep-score", "folder"], /folder is a directory/],
  ["--report names a directory", ["out.sng", "--report", "folder"], /folder is a directory/],
  ["--report names the input", ["out.sng", "--report", "song.sng"], /--report file is the input file/],
  ["--keep-score names the input", ["out.sng", "--keep-score", "song.sng"], /--keep-score file is the input file/],
  ["--keep-score names the output", ["out.sng", "--keep-score", "./out.sng"], /output and --keep-score must name different files/],
  ["--report names the score", ["out.sng", "--keep-score", "s.yaml", "--report", "s.yaml"], /--keep-score and --report must name different files/],
  ["--report lies inside the output", ["new", "--to", "goattracker", "--report", "new/report.json"], /neither inside the other/],
  ["--keep-score lies below a file", ["out.sng", "--keep-score", "song.sng/score.yaml"], /cannot write/],
];
for (const [name, args, message] of refused) {
  for (const verification of [[], ["--require", "musical"]]) {
    test(`${name}: refused before the run${verification.length ? " with a required check" : ""}`, async () => {
      const dir = folder();
      loads = 0;
      const result = await run(dir, [...args, ...verification, "--force"]);
      assert.notEqual(result.code, 0);
      assert.match(result.err, message);
      assert.deepEqual([loads, read(dir, "out.sng"), listing(dir)], [0, "old", ["folder", "out.sng", "song.sng"]]);
      assert.deepEqual(fs.readFileSync(path.join(dir, "song.sng")), SONG);
    });
  }
}

test("a folder that cannot be written is refused before the run", { skip: canDeny ? false : "permissions do not apply" }, async () => {
  const dir = folder();
  fs.chmodSync(path.join(dir, "folder"), 0o500);
  for (const flag of ["--keep-score", "--report"]) {
    loads = 0;
    const result = await run(dir, ["out.sng", flag, "folder/new/file", "--require", "musical", "--force"]);
    assert.match(result.err, /cannot write/);
    assert.deepEqual([loads, read(dir, "out.sng")], [0, "old"]);
  }
});

test("the converted file is kept when the report cannot be written after the checks", { skip: canDeny ? false : "permissions do not apply" }, async () => {
  const dir = folder();
  const adapter = fakeAdapter("goattracker");
  const locking = [{ format: "goattracker", load: (bytes) => { fs.chmodSync(path.join(dir, "folder"), 0o500); return adapter.load(bytes); } }];
  const result = await run(dir, ["out.sng", "--require", "musical", "--keep-score", "score.yaml", "--report", "folder/report.json", "--force"], locking);
  assert.match(result.err, /cannot write/);
  assert.deepEqual([read(dir, "out.sng"), listing(dir)], ["old", ["folder", "out.sng", "song.sng"]]);
});

test("an output rename failure preserves the score and report", async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "score.yaml"), "old score");
  fs.writeFileSync(path.join(dir, "report.json"), "old report");
  const adapter = fakeAdapter("goattracker");
  let changed = false;
  const adapters = [{ format: "goattracker", load: (bytes) => {
    if (!changed) {
      // Make the destination unreplaceable after the candidate has been staged.
      fs.renameSync(path.join(dir, "out.sng"), path.join(dir, "original.sng"));
      fs.mkdirSync(path.join(dir, "out.sng"));
      changed = true;
    }
    return adapter.load(bytes);
  } }];
  const result = await run(dir, ["out.sng", "--require", "musical", "--keep-score", "score.yaml", "--report", "report.json", "--force"], adapters);
  assert.equal(changed, true);
  assert.notEqual(result.code, 0);
  assert.deepEqual([read(dir, "original.sng"), read(dir, "score.yaml"), read(dir, "report.json")], ["old", "old score", "old report"]);
  assert.ok(listing(dir).every((file) => !file.endsWith(".tmp")));
});

test("repeated requirements are rejected rather than dropping earlier checks", async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = await run(dir, ["out.sng", "--require", "audio", "--require=project", "--force"]);
  assert.equal(result.code, 2);
  assert.match(result.err, /comma-separated --require/);
  assert.equal(read(dir, "out.sng"), "old");
});

test("a report in a new directory that the output shares stays when nothing is converted", async () => {
  const dir = folder();
  const failing = [{ format: "goattracker", load: async () => ({ reason: "player-failed", message: "no" }) }];
  const result = await run(dir, ["new/deep/out.sng", "--require", "musical", "--report", "new/report.json"], failing);
  assert.equal(result.code, 6, result.err);
  assert.deepEqual(listing(path.join(dir, "new")), ["report.json"]);
});

test("a symbolic link stays a link and the file keeps its mode; a device is written in place", { skip: process.platform === "win32" }, async () => {
  const dir = folder();
  fs.chmodSync(path.join(dir, "out.sng"), 0o600);
  fs.symlinkSync("out.sng", path.join(dir, "link.sng"));
  assert.equal((await run(dir, ["link.sng", "--force"])).code, 0);
  assert.ok(fs.lstatSync(path.join(dir, "link.sng")).isSymbolicLink());
  assert.notEqual(read(dir, "out.sng"), "old");
  assert.equal(fs.statSync(path.join(dir, "out.sng")).mode & 0o777, 0o600);
  const device = await run(dir, ["/dev/null", "--to", "goattracker", "--force"]);
  assert.equal(device.code, 0, device.err);
});
