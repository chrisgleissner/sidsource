// The GitHub page (site/): its npm scripts, the build-up of its score, its credits and the commands it names.
import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";
import { spawnSync } from "node:child_process";
import yaml from "yaml";
import { parseSidSource } from "../../src/sidsource.js";
import { arrangeSidSource, compileSidSourceToPrg, compileSidSourceToSid } from "../../src/sidSourceCompiler.js";
import { runPsidWrites } from "../helpers/sidSourceEmulator.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const { scripts } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

test("the page scripts of the repository exist and start existing files", () => {
  for (const [name, file] of [
    ["build:site", "site/build.mjs"],
    ["serve:site", "site/serve.mjs"],
    ["test:site", "site/playwright.config.mjs"],
    ["record:site", "site/record.mjs"],
  ]) {
    assert.ok(scripts[name]?.includes(file), `npm run ${name} starts ${file}`);
    assert.ok(fs.existsSync(path.join(root, file)), `${file} exists`);
  }
});

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const { HEADLINE } = await import("../../../site/songs.mjs");
const headline = read(`sidsource/data/sound/examples/${HEADLINE.name}.yaml`);
const steps = (await import("../../../site/buildup.mjs")).buildup(headline);
const compiled = (source) => {
  const doc = parseSidSource(source);
  const result = compileSidSourceToPrg(doc);
  return { doc, result, sid: Buffer.from(compileSidSourceToSid(doc, result.prg).sid), clock: arrangeSidSource(doc).clock };
};

test("the page builds eight bars up in five steps that compile", () => {
  assert.equal(steps.length, 5);
  for (const { name, line, source } of steps) {
    assert.ok(line.split(/\s+/).length <= 12, `${name}: one short line`);
    assert.ok(compiled(source).result.prg.length > 0, name);
  }
});

/** What is missing in `more` of everything `less` holds; a rest may have become a note or a drum. */
function missing(less, more, at = "") {
  if (Array.isArray(less)) {
    if (at.endsWith(".groove")) {
      const words = (bars) => bars.join(" ").match(/\([^)]*\)\S*|\S+/g);
      const [a, b] = [words(less), words(more ?? [])];
      return a.length === b?.length && a.every((word, i) => word === "-" || word === b[i] || (word === "~" && b[i] === "~")) ? [] : [at];
    }
    if (at === ".voices") return less.flatMap((voice) => missing(voice, more?.find((v) => v.id === voice.id), `${at}.${voice.id}`));
    return less.flatMap((value, i) => missing(value, more?.[i], `${at}.${i}`));
  }
  if (less && typeof less === "object") return Object.entries(less).flatMap(([key, value]) => missing(value, more?.[key], `${at}.${key}`));
  return less === more ? [] : [at];
}

test("each step of the build-up contains the one before it", () => {
  for (let i = 1; i < steps.length; i++) {
    assert.deepEqual(missing(yaml.parse(steps[i - 1].source), yaml.parse(steps[i].source)), [], steps[i].name);
    assert.ok(steps[i].source !== steps[i - 1].source, `${steps[i].name} adds something`);
  }
});

test("the last step writes the registers of the song's own passage", () => {
  const song = compiled(headline);
  const five = compiled(steps[4].source);
  const section = song.clock.sections.find((s) => s.section.section === "b");
  const from = song.clock.frameAt(section.startBeat);
  const calls = five.clock.frameAt(32);
  const passage = runPsidWrites(song.sid, from + calls).calls.slice(from);
  const loop = runPsidWrites(five.sid, calls).calls;
  // Left out: the fade-in of the volume at the start of a tune, and at the end what already prepares the next bar.
  const differ = [];
  for (let k = 32; k < calls - 8; k++) {
    if (passage[k].regs.slice(0, 25).join() !== loop[k].regs.slice(0, 25).join()) differ.push(k);
  }
  assert.ok(calls > 1000);
  assert.deepEqual(differ, []);
});

test("the page and the README credit every dependency of the package", () => {
  const { dependencies } = JSON.parse(read("sidsource/package.json"));
  const page = read("site/src/index.html");
  const credits = page.slice(page.indexOf('id="credits"'), page.indexOf("</main>"));
  const standing = read("README.md").split("## Acknowledgements")[1]?.split("\n## ")[0] ?? "";
  for (const name of Object.keys(dependencies)) {
    assert.ok(credits.includes(`>${name}</a>`), `the page credits ${name}`);
    // The author's own packages are listed under "Related projects", not acknowledged.
    if (!["6502-toolkit", "libsidplayfp-wasm"].includes(name)) assert.ok(standing.includes(`[${name}]`), `the README credits ${name}`);
  }
});

test("the three things the page says one can do with text work", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidsource-why-"));
  const song = path.join(dir, "song.yaml");
  fs.writeFileSync(song, headline);
  const sidsource = (...args) => spawnSync(process.execPath, [path.join(root, "sidsource/bin/sidsource.js"), ...args], { cwd: dir, encoding: "utf8" });
  const page = read("site/src/index.html");
  for (const command of ["sidsource diff", "--target game --origin 0x1000", "--transpose 2"]) assert.ok(page.includes(command), command);
  assert.equal(sidsource("transform", "song.yaml", "--transpose", "2", "-o", "up.yaml").status, 0);
  assert.match(sidsource("diff", "song.yaml", "up.yaml").stdout, /voices/);
  assert.equal(sidsource("compile", "song.yaml", "--target", "game", "--origin", "0x1000").status, 0);
});
