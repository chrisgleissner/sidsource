// The test scripts of the packages and the coverage run take every test file, in whatever folder it lies.
import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listTests } from "../../../scripts/run-package-coverage.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const packages = ["sidsource", "6502-toolkit"];

/** Every test file below test/, found here by walking the folders. */
function testFiles(dir, prefix = "test") {
  return fs.readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const name = `${prefix}/${entry.name}`;
    return entry.isDirectory() ? testFiles(dir, name) : name.endsWith(".test.mjs") ? [name] : [];
  });
}

/** Whether an argument of a test script takes the file: a folder ends in `/`, `*` stays in a folder, `**` does not, and `!(a|b)` takes every name but a and b. */
function takes(argument, file) {
  const pattern = argument.replace(/^\.\//, "");
  if (pattern.endsWith("/")) return file.startsWith(pattern);
  const source = pattern.split(/(\*\*\/|\*|!\([\w|]+\))/).map((part) => part === "**/" ? "(?:[^/]+/)*" : part === "*" ? "[^/]*"
    : part.startsWith("!(") ? `(?!(?:${part.slice(2, -1)})\\.test\\.mjs$)[^/]*` : part.replace(/[.]/g, "\\.")).join("");
  return new RegExp(`^${source}$`).test(file);
}

const left = (script, files) => {
  const taking = script.split(/\s+/).map((word) => word.replaceAll('"', "")).filter((word) => /^(\.\/)?test\//.test(word));
  return files.filter((file) => !taking.some((argument) => takes(argument, file)));
};

test("the check notices a folder that a script leaves out", () => {
  const files = ["test/a.test.mjs", "test/new/b.test.mjs", "test/new/deeper/c.test.mjs"];
  assert.deepEqual(left("node --test test/*.test.mjs", files), files.slice(1));
  assert.deepEqual(left('node --test "test/*.test.mjs" test/new/*.test.mjs', files), files.slice(2));
  assert.deepEqual(left('node --test "test/**/*.test.mjs"', files), []);
  assert.deepEqual(left("bun test ./test/", files), []);
  assert.deepEqual(left('node --test "test/**/!(b).test.mjs"', files), ["test/new/b.test.mjs"]);
  assert.deepEqual(left('node --test "test/**/!(b).test.mjs" && node --test test/new/b.test.mjs', files), []);
});

test("npm test runs the files with tight CPU budgets one by one after the others", () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(root, "sidsource", "package.json"), "utf8"));
  const budgets = ["convertMatrix", "convertPerformance", "interchangeBasic", "performanceBudgets"].map((name) => `test/${name}.test.mjs`);
  const [others, alone] = scripts.test.split(" && ");
  assert.deepEqual(left(others, budgets), budgets);
  assert.ok(alone?.includes("--test-concurrency=1"));
  assert.deepEqual(left(alone, budgets), []);
});

for (const name of packages) {
  const dir = path.join(root, name);
  const { scripts } = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  const files = testFiles(dir).sort();
  test(`${name}: test and test:bun take every test file`, () => {
    for (const script of ["test", "test:bun"]) assert.deepEqual(left(scripts[script], files), [], `npm run ${script} leaves files out`);
  });
  test(`${name}: the coverage run takes every test file`, () => {
    assert.deepEqual(listTests(dir), files);
  });
}
