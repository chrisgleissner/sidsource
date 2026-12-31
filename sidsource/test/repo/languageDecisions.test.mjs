// The language grows only through accepted decision records (doc/adr/0005-language-extensions.md).
import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import path from "node:path";
import { fieldsPath, languageFields, schemaPath } from "../../../scripts/language-fields.mjs";

const adr = path.dirname(fieldsPath);
const records = fs.readdirSync(adr).filter((name) => /^\d{4}-.*\.md$/.test(name)).sort();
const text = (name) => fs.readFileSync(path.join(adr, name), "utf8");
const headings = (name) => [...text(name).matchAll(/^## (.+)$/gm)].map((match) => match[1]);
const status = (name) => /^Status: (.+)$/m.exec(text(name))?.[1] ?? "";
const EXTENSION = ["Need", "Songs", "What was tried", "Scenarios", "Text", "Default", "Validation", "Cost", "Decision"];
const RECORD = ["Context", "Decision", "Consequences", "How it is checked", "Links"];

/** The reasons why the fields of a schema are not covered; empty when they are. */
function problems(schema, { baseline, extensions }) {
  const known = new Set(baseline.fields), found = [];
  for (const field of languageFields(schema)) {
    if (known.has(field)) continue;
    const record = records.find((name) => name.startsWith(`${extensions[field]}-`));
    if (!record) { found.push(`${field}: no decision record`); continue; }
    if (!status(record).startsWith("Accepted")) found.push(`${field}: record ${extensions[field]} is not accepted`);
    const spec = /\(\.\.\/specs\/(\d{4}-[\w-]+\.md)\)/.exec(text(record))?.[1];
    if (!spec) { found.push(`${field}: record ${extensions[field]} links to no spec`); continue; }
    for (const heading of EXTENSION) if (!headings(path.join("..", "specs", spec)).includes(heading)) found.push(`${field}: spec ${spec} has no section "${heading}"`);
  }
  return found;
}

const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8")), fields = JSON.parse(fs.readFileSync(fieldsPath, "utf8"));

test("every field and value of the language is in SIDSource 1.8 or has an accepted record", () => {
  assert.deepEqual(problems(schema, fields), []);
});

test("a new field, a new nested field and a new value are found", () => {
  const changed = structuredClone(schema);
  changed.properties.magic = { type: "number" };
  changed.$defs.instrument.properties.magic = { enum: ["on"] };
  assert.deepEqual(problems(changed, fields), ["$defs.instrument.magic: no decision record", "$defs.instrument.magic=on: no decision record", "magic: no decision record"]);
});

test("a record that is not about an extension does not cover a field", () => {
  const changed = structuredClone(schema);
  changed.properties.magic = { type: "number" };
  const found = problems(changed, { ...fields, extensions: { magic: "0001" } });
  assert.ok(found.some((line) => line.includes("links to no spec")), found.join("\n"));
});

test("the overview lists every record with its status, under its topic", () => {
  const overview = text("README.md");
  for (const name of records) {
    const row = overview.split("\n").find((line) => line.includes(`(${name})`));
    assert.ok(row, `${name} is missing in the overview`);
    assert.ok(row.includes(`| ${status(name).split(/[,.]/)[0]} |`), `${name}: the status in the overview differs`);
    const heading = overview.slice(0, overview.indexOf(row)).match(/^### .+$/gm)?.at(-1);
    const topic = /^Topic: (.+)$/m.exec(text(name))?.[1];
    assert.equal(heading, `### ${topic}`, `${name}: the topic in the overview differs`);
  }
});

test("every record has the sections of a record, and the spec template those of an extension", () => {
  for (const name of ["_TEMPLATE.md", ...records]) {
    assert.deepEqual(headings(name), RECORD, name);
    assert.match(text(name), /^# (\d{4}|NNNN)\. .+\n\nDate: .+\n\nTopic: .+\n\nStatus: .+\n/, name);
  }
  for (const heading of EXTENSION) assert.ok(headings("../specs/_TEMPLATE.md").includes(heading), heading);
});

test("the numbers of the records run from 0001 without a gap or a repeat", () => {
  assert.deepEqual(records.map((name) => name.slice(0, 4)), records.map((_, index) => String(index + 1).padStart(4, "0")));
  for (const name of records) assert.ok(text(name).startsWith(`# ${name.slice(0, 4)}. `), `${name}: the title has another number`);
});
