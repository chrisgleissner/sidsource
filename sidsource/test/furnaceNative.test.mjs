// The pinned headless Furnace (scripts/fetch-differential-tools.mjs) loads and renders a module that SIDWave wrote.
import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseSidSource } from "../src/sidsource.js";
import { exportFurnace } from "../src/interchange/furnaceExport.js";
import { skipUnless } from "./helpers/differentialTools.mjs";

const furnace = process.env.FURNACE_BIN;
const skip = skipUnless("FURNACE_BIN", Boolean(furnace) && fs.existsSync(furnace), "FURNACE_BIN does not name a Furnace program");

test("Furnace loads a module that SIDWave wrote and renders the same audio twice", { skip }, () => {
  const score = fileURLToPath(new URL("../examples/game/raster_bars.yaml", import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-furnace-"));
  try {
    fs.writeFileSync(path.join(dir, "a.fur"), exportFurnace(parseSidSource(fs.readFileSync(score, "utf8"))).bytes);
    // Its own HOME, so that a configuration of the user cannot change the SID core; no display variable is passed.
    const run = (...args) => {
      const result = spawnSync(furnace, [...args, "a.fur"], { cwd: dir, encoding: "utf8", timeout: 120_000, env: { PATH: process.env.PATH, HOME: dir } });
      const log = `${result.stdout}${result.stderr}`;
      assert.equal(result.status, 0, log.slice(-2000));
      assert.ok(!log.includes("[ERROR]"), log.slice(-2000));
    };
    run("-txtout", "a.txt");
    const text = fs.readFileSync(path.join(dir, "a.txt"), "utf8");
    for (const [i, name] of ["lead", "arp", "bass"].entries()) assert.ok(text.includes(`## 0${i}: ${name}\n`), `instrument ${name}`);
    assert.match(text, /\|E-5 00 \.\. \.{4}\|E-3 01 \.\. \.{4}\|E-2 02 \.\. \.{4}/, "the first row of the three channels");
    run("-output", "one.wav", "-loops", "0");
    run("-output", "two.wav", "-loops", "0");
    const one = fs.readFileSync(path.join(dir, "one.wav"));
    assert.ok(one.length > 44100 && one.subarray(44).some((b) => b !== 0), "the audio is not silent");
    assert.ok(one.equals(fs.readFileSync(path.join(dir, "two.wav"))), "two renders are byte-identical");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
