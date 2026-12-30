// Original style examples stay runnable as complete, short SIDSource scores.
import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSidFile } from "../src/sidFile.js";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes, confinedReadOptions, lintSidSource } from "../src/sidSourceOps.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const examplesDir = path.join(root, "data", "sound", "examples");
const examples = [
  "glass_current.yaml", "tide_and_echo.yaml", "blue_hour_extensions.yaml", "sidewalk_cypher.yaml",
  "courtyard_clave.yaml", "seven_stone_dance.yaml", "copper_moon_scale.yaml",
];

for (const name of examples) {
  test(`${name} compiles as a 30–60 second, lint-clean PRG and SID file`, () => {
    const file = path.join(examplesDir, name);
    const doc = parseSidSource(fs.readFileSync(file, "utf8"), confinedReadOptions(examplesDir, [], file));
    const prg = compileSidSourceBytes(doc, { format: "prg" });
    const sid = compileSidSourceBytes(doc, { format: "sid" });
    assert.ok(prg.bytes.length > 1000);
    assert.equal(parseSidFile(sid.bytes).magic, doc.samples ? "RSID" : "PSID");
    assert.ok(prg.summary.durationSeconds >= 30 && prg.summary.durationSeconds <= 60, `${prg.summary.durationSeconds} seconds`);
    const lint = lintSidSource(doc);
    assert.deepEqual(lint.findings.filter((f) => f.code !== "TEMPO-GRID").map((f) => f.code), [], lint.formatted.join("\n"));
  });
}

test("style examples cover single and multi SID scores and both SID models", () => {
  const docs = examples.map((name) => {
    const file = path.join(examplesDir, name);
    return parseSidSource(fs.readFileSync(file, "utf8"), confinedReadOptions(examplesDir, [], file));
  });
  assert.ok(docs.some((doc) => doc.sids.length === 1));
  assert.ok(docs.some((doc) => doc.sids.length > 1));
  assert.ok(docs.some((doc) => doc.sids.some((sid) => sid.model === "6581")));
  assert.ok(docs.some((doc) => doc.sids.some((sid) => sid.model === "8580")));
  assert.ok(docs.some((doc) => doc.tuning?.classes?.some((cents) => cents !== 0)));
  assert.ok(docs.some((doc) => doc.samples?.defs && doc.samples.defs.size > 0));
});
