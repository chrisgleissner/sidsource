#!/usr/bin/env node
// Combine unedited files downloaded from the `sidsource replica --abx` page.
import { readFileSync } from "node:fs";
import { evaluateAbxResults } from "../sidsource/dist/replica/abx.js";

const file = process.argv[2];
if (!file) throw new Error("usage: node scripts/evaluate-abx.mjs listeners.json");
const entries = JSON.parse(readFileSync(file, "utf8"));
if (!Array.isArray(entries)) throw new Error(`${file}: expected an array of { listener, pair, result } records`);
const report = evaluateAbxResults(entries);
process.stdout.write(`${JSON.stringify({ ...report, interpretation: report.probabilityByGuessing === null ? "no listener data" : report.probabilityByGuessing < 0.05 ? "listeners performed above chance across the tested excerpts" : "not significant at the 0.05 level" }, null, 2)}\n`);
