// Guard against silent export losses: every field of the score schema that changes the compiled output is exported to
// every lossy target, with and without the field. An export that is identical both ways must have a loss that names it.
import fs from "node:fs";
import test from "#test/runner";
import assert from "#test/assert";
import { convert } from "../src/interchange/convert.ts";
import { listFormats } from "../src/interchange/registry.ts";
import { driverOptions } from "./helpers/convertMatrix.mjs";
import { CASES, EXCEPTIONS, score } from "./helpers/exportLossCases.mjs";

/** Targets that keep the score (`sidsource`) or render the compiled player itself. */
const EXACT_TARGETS = new Set(["sidsource", "sid", "prg", "wav", "vice-dump"]);
const TARGETS = listFormats().filter((f) => f.write && !EXACT_TARGETS.has(f.id)).map((f) => f.id);

const run = async (doc, to) => convert(Buffer.from(JSON.stringify(doc)), { from: "sidsource", to, ...driverOptions(to) });
const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));
const keys = (losses) => new Set(losses.map((l) => `${l.code}|${l.count}|${l.message}`));

const plain = {};

/** The silent targets of a case: identical output and no loss, added by the field, that names it. */
async function silentTargets(item) {
  const without = score(...item.base), with_ = score(...item.base, item.mutate);
  const [a, b] = [await run(without, "sid"), await run(with_, "sid")];
  if (!item.headerOnly) assert.ok(!same(a.output, b.output), `${item.name}: the field does not change the compiled output; fix the case`);
  const silent = [];
  for (const target of TARGETS) {
    let x, y;
    if (item.fails?.includes(target)) { await assert.rejects(run(with_, target), `${item.name}: ${target} now exports; remove it from fails`); continue; }
    // A target that refuses the score is not silent.
    try { x = await run(without, target); y = await run(with_, target); } catch (error) {
      if (!/InterchangeLimitError|InterchangeUsageError|SwmError|Sf2Error|CheeseCutterError|UsageError|RangeError|SidSourceOperationError/.test(`${error.name} ${error.constructor?.name}`)) throw error;
      continue;
    }
    if (!same(x.output, y.output)) continue;
    // A loss names the field when the field adds it. A change of a value may leave the text as it is: then the loss counts
    // only if the plain score does not get it, so a line that every export carries never counts.
    const key = (l) => `${l.code}|${l.count}|${l.message}`;
    const before = keys(x.losses);
    plain[target] ??= run(score(), target).then((r) => keys(r.losses));
    const generic = await plain[target];
    const named = y.losses.some((l) => item.names.test(l.message) && (!before.has(key(l)) || item.inBase || !generic.has(key(l))));
    if (!named) silent.push(target);
  }
  return silent;
}

test("the guard covers the lossy targets", () => {
  assert.deepEqual([...TARGETS].sort(), ["basic", "cheesecutter", "events", "furnace", "goattracker", "midi", "musicxml", "sf2", "sidwizard"]);
});

test("every field of the score schema has a case or a stated exception", () => {
  const schema = JSON.parse(fs.readFileSync(new URL("../data/sound/sidsource.schema.json", import.meta.url), "utf8"));
  const fields = new Set();
  const walk = (def, node) => {
    if (!node || typeof node !== "object") return;
    for (const name of Object.keys(node.properties ?? {})) fields.add(`${def}.${name}`);
    for (const key of ["oneOf", "anyOf", "allOf"]) for (const part of node[key] ?? []) walk(def, part);
    walk(def, node.items);
  };
  walk("root", schema);
  for (const [name, def] of Object.entries(schema.$defs)) walk(name, def);
  const covered = new Set(CASES.flatMap((item) => item.fields));
  const missing = [...fields].filter((field) => !covered.has(field) && !EXCEPTIONS[field] && !EXCEPTIONS[`${field.split(".")[0]}.*`]);
  assert.deepEqual(missing, []);
});

for (const item of CASES) {
  test(`export loss guard: ${item.name}`, async () => {
    assert.deepEqual(await silentTargets(item), [], `silent in these targets: identical output and no loss that matches ${item.names}`);
  });
}
