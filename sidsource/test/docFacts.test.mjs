// Statements of the documentation that follow from the package are compared with it, so that they cannot go stale.
import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import { commandNames } from "../src/cli.ts";
import { listSidSourceExamples } from "../src/sidSourceOps.ts";

const doc = (name) => fs.readFileSync(new URL(`../doc/${name}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("the tutorial names the number of bundled and of listed examples", () => {
  const text = doc("tutorial.md");
  const files = fs.readdirSync(new URL("../data/sound/examples/", import.meta.url)).filter((name) => name.endsWith(".yaml"));
  assert.equal(Number(/The package ships (\d+) example scores/.exec(text)?.[1]), files.length);
  assert.equal(Number(/`sidsource examples` lists (\d+) of them/.exec(text)?.[1]), listSidSourceExamples().length);
});

test("the command line page lists every command", () => {
  const synopsis = /```text\n([\s\S]*?)\n```/.exec(doc("command-line.md"))[1];
  const listed = new Set([...synopsis.matchAll(/^sidsource ([a-z][a-z-]*)/gm)].map((match) => match[1]));
  assert.deepEqual(commandNames().filter((name) => !listed.has(name)), []);
});
