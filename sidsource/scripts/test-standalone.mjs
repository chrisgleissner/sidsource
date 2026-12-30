#!/usr/bin/env node
// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

// Tests a built standalone archive on the system it is for: unpacks it into a directory with a space in its name, runs
// its start script with a PATH that has no Node.js, and compares the results with those of the npm package, installed
// from `npm pack` of this checkout.
//
//   node sidsource/scripts/test-standalone.mjs <archive> [<work directory>]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const windows = process.platform === "win32";
const archive = resolve(process.argv[2] ?? "");
if (!process.argv[2] || !existsSync(archive)) throw new Error("usage: test-standalone.mjs <archive> [<work directory>]");
const work = mkdtempSync(join(process.argv[3] ? resolve(process.argv[3]) : tmpdir(), "sidsource standalone "));

function must(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 1 << 26, shell: windows && command === "npm" });
  assert.equal(result.status, 0, `${command} ${args.join(" ")}: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
}

// Unpack with the tool of the system, as a user would.
const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
must(windows ? join(system32, "tar.exe") : "tar", ["-xf", archive, "-C", work]);
const folder = join(work, basename(archive).replace(/\.(zip|tar\.gz)$/, ""));

// The npm package, installed into an empty project.
const project = join(work, "npm");
mkdirSync(project);
const tarballs = ["6502-toolkit", "sidsource"].map((name) => JSON.parse(must("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", windows ? `"${project}"` : project], join(repository, name)))[0].filename);
const manifest = JSON.parse(readFileSync(join(repository, "sidsource", "package.json"), "utf8"));
const engine = manifest.dependencies["libsidplayfp-wasm"];
must("npm", ["install", "--no-audit", "--no-fund", "--no-package-lock", ...tarballs.map((t) => `./${t}`), `libsidplayfp-wasm@${engine}`], project);
const reference = join(project, "node_modules", "sidsource", "bin", "sidsource.js");

// A PATH without Node.js: only what the start script itself calls.
let path = `${system32}${delimiter}${dirname(system32)}`;
if (!windows) {
  path = join(work, "path");
  mkdirSync(path);
  for (const tool of ["dirname", "readlink"]) symlinkSync(["/usr/bin", "/bin"].map((d) => join(d, tool)).find((f) => existsSync(f)), join(path, tool));
}
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(path|node_.*|npm_.*)$/i.test(key)));
env[windows ? "Path" : "PATH"] = path;
for (const directory of path.split(delimiter)) assert.ok(!existsSync(join(directory, windows ? "node.exe" : "node")), `Node.js is on the PATH in ${directory}`);

function standalone(args, cwd) {
  const options = { cwd, env, encoding: "utf8", maxBuffer: 1 << 26 };
  if (!windows) return spawnSync(join(folder, "sidsource"), args, options);
  const line = [join(folder, "sidsource.cmd"), ...args].map((a) => `"${a}"`).join(" ");
  return spawnSync(join(system32, "cmd.exe"), ["/d", "/s", "/c", `"${line}"`], { ...options, windowsVerbatimArguments: true });
}

const outputs = { archive: join(work, "from archive"), package: join(work, "from package") };
for (const directory of Object.values(outputs)) mkdirSync(directory);
const score = join(folder, "example", "chiptune_drive.yaml");

/** Runs one command with both programs; status, standard output and the named file must be equal. */
function same(args, file, status = 0) {
  const a = standalone(args, outputs.archive);
  const b = spawnSync(process.execPath, [reference, ...args], { cwd: outputs.package, encoding: "utf8", maxBuffer: 1 << 26 });
  assert.equal(a.status, status, `archive: sidsource ${args.join(" ")}: ${a.error?.message ?? a.stderr}`);
  assert.equal(b.status, status, `package: sidsource ${args.join(" ")}: ${b.stderr}`);
  console.log(`ok  sidsource ${args.join(" ")} (status ${status})`);
  if (!file) return a;
  const bytes = readFileSync(join(outputs.archive, file));
  assert.ok(bytes.equals(readFileSync(join(outputs.package, file))), `${file} differs from the npm package`);
  return bytes;
}

assert.equal(same(["--version"]).stdout, spawnSync(process.execPath, [reference, "--version"], { encoding: "utf8" }).stdout);
same(["compile", score, "-o", "tune.prg"], "tune.prg");
same(["compile", score, "-o", "tune.sid"], "tune.sid");
const wav = same(["render", score, "-o", "tune.wav", "--seconds", "3"], "tune.wav");
let peak = 0;
for (let at = wav.indexOf("data") + 8; at + 1 < wav.length; at += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(at)));
assert.ok(peak > 1000, `the rendered audio is silent (peak ${peak})`);
same(["convert", score, "-o", "tune.mid"], "tune.mid");
same(["convert", "tune.mid", "-o", "back.yaml"], "back.yaml");
same(["compile", "missing.yaml"], undefined, 3);
console.log(`ok  ${basename(archive)} in "${folder}"`);
