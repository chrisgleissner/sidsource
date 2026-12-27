// V51: a native adapter imports no SIDWave importer, exporter or tracker parser, directly or through another module.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../src", import.meta.url));

/** The source modules and packages reached from `file`, type-only imports included. */
function reached(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const [, name] of fs.readFileSync(file, "utf8").matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*)"([^"]+)"/g)) {
    if (name.startsWith(".")) reached(path.resolve(path.dirname(file), name.replace(/\.js$/, ".ts")), seen);
    else seen.add(name);
  }
  return seen;
}

for (const adapter of ["cheesecutter", "sf2"]) {
  test(`the ${adapter} adapter imports only the verifier and Node`, () => {
    const modules = [...reached(path.join(SRC, "verify/native/adapters", `${adapter}.ts`))].map((m) => (path.isAbsolute(m) ? path.relative(SRC, m) : m));
    assert.deepEqual(modules.filter((m) => !/^(node:(crypto|zlib)$|verify\/native\/)/.test(m)), []);
    assert.ok(modules.length >= 4, modules.join(" "));
  });
}
