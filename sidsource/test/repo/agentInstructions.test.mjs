// Every instruction file for language models leads to the architecture decision records.
import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("AGENTS.md requires reading all decision records and stopping at a conflict", () => {
  const text = read("AGENTS.md");
  assert.match(text, /read all \[architecture decision records\]\(doc\/adr\/README\.md\)/);
  assert.match(text, /If a task conflicts with a record, stop/);
});

test("the instruction files of other tools lead to AGENTS.md", () => {
  for (const file of ["CLAUDE.md", "GEMINI.md", ".github/copilot-instructions.md"]) assert.match(read(file), /AGENTS\.md/, file);
});

test("CLAUDE.md loads the overview and every record that applies, and its imports exist", () => {
  const imports = [...read("CLAUDE.md").matchAll(/^@(\S+)$/gm)].map((match) => match[1]);
  for (const file of imports) assert.ok(fs.existsSync(path.join(root, file)), file);
  const adr = fs.readdirSync(path.join(root, "doc", "adr")).filter((name) => /^\d{4}-.*\.md$/.test(name));
  const superseded = (name) => /^Status: Superseded by \d{4}$/m.test(read(`doc/adr/${name}`));
  for (const name of adr.filter(superseded)) {
    assert.ok(!imports.includes(`doc/adr/${name}`), `${name} no longer applies and is loaded`);
    // A record leaves the list only when an accepted record says that it takes its place.
    const next = adr.find((other) => other.startsWith(`${/^Status: Superseded by (\d{4})$/m.exec(read(`doc/adr/${name}`))[1]}-`));
    assert.ok(next && /^Status: Accepted$/m.test(read(`doc/adr/${next}`)), `${name}: its replacement is not accepted`);
    assert.match(read(`doc/adr/${next}`), new RegExp(`^Replaces .*\\(${name}\\)`, "m"), `${next} does not name ${name}`);
  }
  const needed = adr.filter((name) => !superseded(name)).map((name) => `doc/adr/${name}`);
  for (const file of ["AGENTS.md", "doc/adr/README.md", ...needed]) assert.ok(imports.includes(file), `${file} is not loaded`);
});
