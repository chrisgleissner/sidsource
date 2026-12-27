// The npm scripts that build, serve, test and record the GitHub page (site/).
import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
