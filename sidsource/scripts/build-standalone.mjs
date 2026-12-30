#!/usr/bin/env node
// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

// Builds the standalone archive of one system: the official Node.js runtime, the sidsource package as npm would install
// it, the engine libsidplayfp-wasm, a start script, licences, sources and one example. See doc/standalone.md.
//
//   npm ci && npm run build
//   node sidsource/scripts/build-standalone.mjs [--target <system>] [--out <dir>] [--cache <dir>]
//
// The runtime is the version and file that standalone-runtime.json pins; its SHA-256 is checked on every run.
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readTarGz, readZip, writeTarGz, writeZip } from "./standalone-archive.mjs";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sidsource = join(repository, "sidsource");
const ENGINE = "libsidplayfp-wasm";
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const runtimeLock = () => readJson(join(sidsource, "scripts", "standalone-runtime.json"));

export function hostTarget(platform = process.platform, arch = process.arch) {
  return `${{ linux: "linux", win32: "windows", darwin: "macos" }[platform] ?? platform}-${arch}`;
}

const POSIX_LAUNCHER = `#!/bin/sh
# Starts sidsource with the Node.js runtime of this folder. It also works through a symbolic link.
unset NODE_OPTIONS NODE_PATH
self=$0
while [ -h "$self" ]; do
  link=$(readlink "$self")
  case $link in
    /*) self=$link ;;
    *) self=$(dirname "$self")/$link ;;
  esac
done
dir=$(CDPATH= cd -- "$(dirname -- "$self")" && pwd -P) || exit 2
exec "$dir/runtime/node" "$dir/app/node_modules/sidsource/bin/sidsource.js" "$@"
`;

const WINDOWS_LAUNCHER = `@echo off
set "NODE_OPTIONS="
set "NODE_PATH="
"%~dp0runtime\\node.exe" "%~dp0app\\node_modules\\sidsource\\bin\\sidsource.js" %*
exit /b %errorlevel%
`.replaceAll("\n", "\r\n");

export function launcher(target) {
  return target.startsWith("windows-") ? { name: "sidsource.cmd", text: WINDOWS_LAUNCHER } : { name: "sidsource", text: POSIX_LAUNCHER };
}

function readme(target, version, runtimeVersion) {
  const windows = target.startsWith("windows-");
  const run = windows ? ".\\sidsource.cmd" : "./sidsource";
  const example = windows ? "example\\chiptune_drive.yaml" : "example/chiptune_drive.yaml";
  return `SIDSource ${version} for ${target}

SIDSource is a music language and compiler for the Commodore 64 SID chip. This folder contains everything it needs;
you do not have to install Node.js.

First steps, in a ${windows ? "PowerShell or Command Prompt window" : "terminal"} opened in this folder:

  ${run} --help
  ${run} compile ${example} -o chiptune_drive.prg
  ${run} render ${example} -o chiptune_drive.wav

chiptune_drive.prg runs on a Commodore 64; chiptune_drive.wav plays on this computer. To write your own tune, copy the
example and edit it in a text editor.

${windows ? "Windows" : target.startsWith("macos-") ? "macOS" : "Your system"} may warn about a downloaded program that it does not know. Read
https://github.com/chrisgleissner/sidsource/blob/main/sidsource/doc/standalone.md before you allow it. The same page explains
how to verify the download.

Contents:
  ${windows ? "sidsource.cmd" : "sidsource"}   the start script
  app/       the sidsource package and the libraries it uses, with their licences
  runtime/   the official Node.js ${runtimeVersion} program and its licence
  source/    the source code of sidsource and 6502-toolkit
  example/   an example score
  LICENSE, LICENSE-EXCEPTION.md, THIRD-PARTY-NOTICES.txt

Guides are in app/node_modules/sidsource/doc (start with tutorial.md).
`;
}

function notices(runtimeVersion, packages) {
  return `SIDSource is licensed under GPL-2.0-or-later with the SIDSource Player Exception (LICENSE, LICENSE-EXCEPTION.md).
Its source code is in source/.

This archive also contains these works, each under its own licence:

Node.js ${runtimeVersion} (runtime/node), the unchanged program from https://nodejs.org. Licence: runtime/LICENSE, which also
lists the libraries built into Node.js. Source: https://nodejs.org/dist/v${runtimeVersion}/node-v${runtimeVersion}.tar.gz

${packages.map((p) => `${p.name} ${p.version} (app/node_modules/${p.name}), licence ${p.license}.`).join("\n")}

The SID engine is ${ENGINE}, a WebAssembly build of libsidplayfp. Its licence, notices and modifications are in
app/node_modules/${ENGINE}, and its complete corresponding source is
app/node_modules/${ENGINE}/dist/complete-source.tar.gz.
`;
}

function run(command, args, cwd) {
  // npm is npm.cmd on Windows, which only a shell can start. No argument given here contains a space.
  const result = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 1 << 26, shell: command === "npm" && process.platform === "win32" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
}

/** The files that `npm pack` would put into the package, relative to its directory. */
function packedFiles(directory) {
  return JSON.parse(run("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], directory))[0].files.map((f) => f.path);
}

function walk(directory, skip = () => false, under = "") {
  return readdirSync(join(directory, under), { withFileTypes: true }).flatMap((item) => {
    const path = under ? `${under}/${item.name}` : item.name;
    if (skip(path) || item.name === "node_modules") return [];
    return item.isDirectory() ? walk(directory, skip, path) : [path];
  });
}

/** The entries below app/node_modules: sidsource, its dependencies and the engine. */
function applicationEntries() {
  if (!existsSync(join(sidsource, "dist", "bin.js"))) throw new Error("sidsource is not built: run npm ci and npm run build");
  const manifest = readJson(join(sidsource, "package.json"));
  const nodeModules = join(repository, "node_modules");
  const installed = run("npm", ["ls", "--workspace=sidsource", "--omit=dev", "--all", "--parseable"], repository)
    .split(/\r?\n/)
    .filter(Boolean)
    .map((directory) => resolve(directory))
    .map((directory) => ({ directory, relative: relative(nodeModules, directory) }))
    .filter(({ relative: path }) => path && path !== ".." && !path.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`));
  if (!installed.some(({ relative: path }) => path.replaceAll("\\", "/") === "sidsource")) {
    throw new Error("npm ls did not find the installed sidsource workspace; run npm ci");
  }
  const packages = [];
  const entries = [];
  for (const { directory, relative: installedPath } of installed) {
    const info = readJson(join(directory, "package.json"));
    const name = info.name;
    const packagePath = installedPath.replaceAll("\\", "/");
    // sidsource and 6502-toolkit are packages of this repository: take the files npm would publish.
    const local = existsSync(join(repository, name, "package.json"));
    const expectedVersion = manifest.dependencies?.[ENGINE] ?? manifest.optionalDependencies?.[ENGINE] ?? manifest.devDependencies?.[ENGINE];
    if (name === ENGINE && expectedVersion && info.version !== expectedVersion.replace(/^[^0-9]*/, "")) throw new Error(`${ENGINE} ${info.version} is installed, ${expectedVersion} is expected: run npm ci`);
    // The engine's fixtures are test data.
    const files = local ? packedFiles(directory) : walk(directory, (path) => name === ENGINE && path === "fixtures");
    for (const file of files) entries.push({ name: `app/node_modules/${packagePath}/${file}`, data: readFileSync(join(directory, file)), mode: file.startsWith("bin/") ? 0o755 : 0o644 });
    if (name !== "sidsource") packages.push({ name, version: info.version, license: info.license });
  }
  return { entries, packages, version: manifest.version };
}

/** The sources of the two packages of this repository, as tracked by git. */
function sourceEntries() {
  const paths = ["package.json", "package-lock.json", "COPYING", "LICENSES.md", ...["sidsource", "6502-toolkit"].flatMap((p) => [`${p}/src`, `${p}/scripts`, `${p}/data`, `${p}/bin`, `${p}/package.json`, `${p}/tsconfig.json`, `${p}/LICENSE`])];
  return run("git", ["ls-files", "-z", "--", ...paths], repository)
    .split("\0")
    .filter(Boolean)
    .map((file) => ({ name: `source/${file}`, data: readFileSync(join(repository, file)), mode: 0o644 }));
}

/** The pinned Node.js archive, from the cache or the network. Bytes with another SHA-256 are refused. */
export async function fetchRuntime(lock, target, cache, fetcher = fetch) {
  const pin = lock.targets[target];
  if (!pin) throw new Error(`no runtime is pinned for ${target}; known: ${Object.keys(lock.targets).join(", ")}`);
  const file = join(cache, pin.file);
  const cached = existsSync(file);
  let bytes;
  if (cached) bytes = readFileSync(file);
  else {
    const url = `${lock.baseUrl}/v${lock.version}/${pin.file}`;
    const response = await fetcher(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  const found = sha256(bytes);
  if (found !== pin.sha256) throw new Error(`${pin.file}: SHA-256 is ${found}, pinned is ${pin.sha256}`);
  if (!cached) {
    mkdirSync(cache, { recursive: true });
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, bytes, { flag: "wx" });
      renameSync(temporary, file);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  }
  return bytes;
}

function runtimeEntries(lock, target, archive) {
  const { file } = lock.targets[target];
  const windows = file.endsWith(".zip");
  const root = file.replace(/\.(zip|tar\.gz)$/, "");
  const files = windows ? readZip(archive) : readTarGz(archive);
  const take = (from, to, mode) => {
    const found = files.get(`${root}/${from}`);
    if (!found) throw new Error(`${file} has no ${from}`);
    return { name: to, data: found.data, mode };
  };
  return [windows ? take("node.exe", "runtime/node.exe", 0o755) : take("bin/node", "runtime/node", 0o755), take("LICENSE", "runtime/LICENSE", 0o644)];
}

function sourceDate() {
  const value = Number(process.env.SOURCE_DATE_EPOCH ?? run("git", ["log", "-1", "--format=%ct"], repository).trim());
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("SOURCE_DATE_EPOCH must be a non-negative integer");
  return value;
}

/** Writes <out>/sidsource-<version>-<target>.<tar.gz|zip> and its .sha256 file. */
export async function buildStandalone({ target = hostTarget(), out = join(repository, "artifacts", "standalone"), cache = join(repository, "artifacts", "standalone-cache"), lock = runtimeLock(), mtime = sourceDate() } = {}) {
  const runtime = runtimeEntries(lock, target, await fetchRuntime(lock, target, cache));
  const { entries: application, packages, version } = applicationEntries();
  const start = launcher(target);
  const text = (name, value, mode = 0o644) => ({ name, data: Buffer.from(value), mode });
  const copy = (name, file) => ({ name, data: readFileSync(join(sidsource, file)), mode: 0o644 });
  const root = `sidsource-${version}-${target}`;
  const entries = [
    ...runtime,
    ...application,
    ...sourceEntries(),
    text(start.name, start.text, 0o755),
    text("README.txt", readme(target, version, lock.version)),
    text("THIRD-PARTY-NOTICES.txt", notices(lock.version, packages)),
    copy("LICENSE", "LICENSE"),
    copy("LICENSE-EXCEPTION.md", "LICENSE-EXCEPTION.md"),
    copy("example/chiptune_drive.yaml", "data/sound/examples/chiptune_drive.yaml"),
  ].map((entry) => ({ ...entry, name: `${root}/${entry.name}` }));
  const zip = target.startsWith("windows-");
  const file = `${root}.${zip ? "zip" : "tar.gz"}`;
  const bytes = (zip ? writeZip : writeTarGz)(entries, mtime);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, file), bytes);
  writeFileSync(join(out, `${file}.sha256`), `${sha256(bytes)}  ${file}\n`);
  return { file: join(out, file), sha256: sha256(bytes), size: bytes.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const options = {};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
    const key = /^--(target|out|cache)$/.exec(args[i])?.[1];
    if (!key || args[i + 1] === undefined) {
      process.stderr.write("usage: build-standalone.mjs [--target <system>] [--out <dir>] [--cache <dir>]\n");
      process.exit(2);
    }
    options[key] = key === "target" ? args[i + 1] : resolve(args[i + 1]);
  }
  const result = await buildStandalone(options);
  process.stdout.write(`${result.file}\n${result.size} bytes, SHA-256 ${result.sha256}\n`);
}
