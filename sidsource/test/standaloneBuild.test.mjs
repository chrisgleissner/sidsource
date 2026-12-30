// The parts of the standalone archive build that need no download. A stand-in takes the place of the Node.js release:
// a shell script that hands its arguments to the runtime of this test run.
import assert from "#test/assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "#test/runner";

const sidsource = join(dirname(fileURLToPath(import.meta.url)), "..");
const posix = process.platform !== "win32";

async function script(name) {
  const file = join(sidsource, "scripts", name);
  assert.ok(existsSync(file), `scripts/${name} is missing`);
  return import(pathToFileURL(file).href);
}

const entry = (name, text, mode = 0o644) => ({ name, data: Buffer.from(text), mode });
const long = `d/${"segment/".repeat(14)}file.txt`;
const sample = [entry("d/b", "second", 0o755), entry("d/a ä", "first ".repeat(100)), entry(long, "deep")];

for (const format of ["TarGz", "Zip"]) {
  test(`the ${format} writer keeps names, content and modes and ignores the order of its input`, async () => {
    const archive = await script("standalone-archive.mjs");
    const bytes = archive[`write${format}`](sample, 1_700_000_000);
    assert.ok(bytes.equals(archive[`write${format}`]([...sample].reverse(), 1_700_000_000)));
    assert.ok(!bytes.equals(archive[`write${format}`](sample, 1_700_000_100)));
    const read = archive[`read${format}`](bytes);
    assert.deepEqual([...read.keys()], ["d/a ä", "d/b", long]);
    for (const { name, data, mode } of sample) {
      assert.equal(read.get(name).data.toString(), data.toString());
      assert.equal(read.get(name).mode, mode);
    }
  });
}

test("ZIP timestamps outside the DOS date range are clamped, and invalid times are rejected", async () => {
  const archive = await script("standalone-archive.mjs");
  assert.doesNotThrow(() => archive.writeZip(sample, 0));
  assert.doesNotThrow(() => archive.writeZip(sample, Date.UTC(2200, 0, 1) / 1000));
  assert.throws(() => archive.writeZip(sample, Number.NaN), /invalid ZIP timestamp/);
});

test("every system has one pinned runtime of one version", async () => {
  const { runtimeLock, hostTarget } = await script("build-standalone.mjs");
  const lock = runtimeLock();
  assert.deepEqual(Object.keys(lock.targets).sort(), ["linux-arm64", "linux-x64", "macos-arm64", "macos-x64", "windows-x64"]);
  for (const { file, sha256 } of Object.values(lock.targets)) {
    assert.ok(file.startsWith(`node-v${lock.version}-`), file);
    assert.match(sha256, /^[0-9a-f]{64}$/);
  }
  assert.equal(hostTarget("win32", "x64"), "windows-x64");
  assert.equal(hostTarget("darwin", "arm64"), "macos-arm64");
});

test("a runtime with another SHA-256 is refused, from the network and from the cache", async () => {
  const { fetchRuntime, sha256 } = await script("build-standalone.mjs");
  const cache = mkdtempSync(join(tmpdir(), "sidsource-runtime-"));
  const lock = { version: "1.0.0", baseUrl: "https://example.invalid", targets: { "linux-x64": { file: "node.tar.gz", sha256: sha256("good") } } };
  const serve = (body) => async () => ({ ok: true, arrayBuffer: async () => Buffer.from(body) });
  await assert.rejects(fetchRuntime(lock, "linux-x64", cache, serve("bad")), /SHA-256/);
  assert.ok(!existsSync(join(cache, "node.tar.gz")), "refused bytes are not cached");
  assert.equal((await fetchRuntime(lock, "linux-x64", cache, serve("good"))).toString(), "good");
  assert.deepEqual(readdirSync(cache), ["node.tar.gz"]);
  writeFileSync(join(cache, "node.tar.gz"), "changed");
  await assert.rejects(fetchRuntime(lock, "linux-x64", cache, serve("good")), /SHA-256/);
  await assert.rejects(fetchRuntime(lock, "plan9-x64", cache, serve("good")), /no runtime is pinned/);
});

test("the Windows start script uses the runtime beside it and passes the exit status on", async () => {
  const { launcher } = await script("build-standalone.mjs");
  const { name, text } = launcher("windows-x64");
  assert.equal(name, "sidsource.cmd");
  assert.ok(text.startsWith('@echo off\r\nset "NODE_OPTIONS="\r\nset "NODE_PATH="\r\n'));
  assert.ok(text.includes('"%~dp0runtime\\node.exe" "%~dp0app\\node_modules\\sidsource\\bin\\sidsource.js" %*\r\n'));
  assert.ok(text.endsWith("exit /b %errorlevel%\r\n"));
});

test("an archive built around a stand-in runtime has sidsource, the engine with its source, licences and an example, and starts", { skip: !posix }, async () => {
  const { buildStandalone, sha256 } = await script("build-standalone.mjs");
  const { readTarGz, writeTarGz } = await script("standalone-archive.mjs");
  const temp = mkdtempSync(join(tmpdir(), "sidsource standalone "));
  const runtime = writeTarGz([entry("node-v0.0.0-linux-x64/bin/node", `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, 0o755), entry("node-v0.0.0-linux-x64/LICENSE", "stand-in")], 0);
  writeFileSync(join(temp, "node-v0.0.0-linux-x64.tar.gz"), runtime);
  const lock = { version: "0.0.0", baseUrl: "https://example.invalid", targets: { "linux-x64": { file: "node-v0.0.0-linux-x64.tar.gz", sha256: sha256(runtime) } } };
  const options = { target: "linux-x64", cache: temp, lock, mtime: 1_700_000_000 };
  const built = await buildStandalone({ ...options, out: join(temp, "one") });
  const again = await buildStandalone({ ...options, out: join(temp, "two") });
  assert.equal(built.sha256, again.sha256, "the same input gives the same archive");
  assert.equal(readFileSync(`${built.file}.sha256`, "utf8"), `${sha256(readFileSync(built.file))}  ${built.file.slice(built.file.lastIndexOf("/") + 1)}\n`);

  const version = JSON.parse(readFileSync(join(sidsource, "package.json"), "utf8")).version;
  const root = `sidsource-${version}-linux-x64`;
  const files = readTarGz(readFileSync(built.file));
  for (const name of ["README.txt", "LICENSE", "LICENSE-EXCEPTION.md", "THIRD-PARTY-NOTICES.txt", "runtime/LICENSE", "example/chiptune_drive.yaml", "source/COPYING", "source/LICENSES.md", "source/sidsource/src/bin.ts", "source/6502-toolkit/src/assembler.ts",
    "app/node_modules/libsidplayfp-wasm/LICENSE", "app/node_modules/libsidplayfp-wasm/THIRD-PARTY-NOTICES.md", "app/node_modules/libsidplayfp-wasm/dist/libsidplayfp.wasm", "app/node_modules/libsidplayfp-wasm/dist/complete-source.tar.gz", "app/node_modules/yaml/LICENSE"]) {
    assert.ok(files.has(`${root}/${name}`), `${name} is missing`);
  }
  assert.ok(![...files.keys()].some((name) => name.includes("libsidplayfp-wasm/fixtures/")));

  // Unpack and start it through a symbolic link, from a directory with a space in its name.
  const unpacked = join(temp, "un packed");
  for (const [name, file] of files) {
    mkdirSync(dirname(join(unpacked, name)), { recursive: true });
    writeFileSync(join(unpacked, name), file.data, { mode: file.mode });
  }
  assert.deepEqual(readdirSync(unpacked), [root]);
  symlinkSync(join(unpacked, root, "sidsource"), join(temp, "link"));
  const env = { ...process.env, NODE_OPTIONS: "--require=./missing-standalone-hook.cjs", NODE_PATH: join(temp, "missing-node-path") };
  const run = (...args) => spawnSync(join(temp, "link"), args, { cwd: temp, env, encoding: "utf8" });
  assert.equal(run("--version").stdout.trim().split(" ").pop(), version);
  assert.equal(run("compile", join(unpacked, root, "example", "chiptune_drive.yaml"), "-o", "tune.prg").status, 0);
  assert.equal(run("compile", "missing.yaml").status, 3);
});

test("the package ships the guide without publishing the checkout-only builder", () => {
  const manifest = JSON.parse(readFileSync(join(sidsource, "package.json"), "utf8"));
  assert.ok(!manifest.scripts["build:standalone"], "the checkout-only builder is not advertised in the installed package");
  assert.ok(manifest.files.includes("doc/standalone.md"));
});
