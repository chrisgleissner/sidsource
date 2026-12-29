import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const docs = ["README.md", "sidsource/README.md", "guide/src/02-setting-up.md", "site/src/index.html"];
const win = process.platform === "win32";
const work = mkdtempSync(join(tmpdir(), "sidsource-first-"));
const bin = join(work, "bin");

function commands(doc) {
  const source = readFileSync(join(root, doc), "utf8").replaceAll("\r\n", "\n");
  const blocks = [...source.matchAll(/<!-- first-path -->([\s\S]*?)<!-- \/first-path -->/g)];
  assert.ok(blocks.length, `No first path in ${doc}`);
  return blocks.flatMap(([, block]) => {
    const code = /^\s*```sh\n([\s\S]*?)\n```\s*$/.exec(block)?.[1] ?? /<pre><code[^>]*>([\s\S]*?)<\/code><\/pre>/.exec(block)?.[1];
    assert.ok(code, `Missing command block in ${doc}`);
    return code.split("\n");
  });
}

function checked(result) {
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
  noWarnings(result.stdout + result.stderr);
  return result.stdout;
}

function noWarnings(output) {
  assert.doesNotMatch(output.replaceAll(/\bno warnings\b/gi, ""), /\bwarn(?:ing)?s?\b|playback failed|\] error /i);
}

function makePlayer() {
  mkdirSync(bin);
  if (win) {
    // Windows cannot spawn a shell script as an audio program. The system .NET compiler makes a tiny stand-in.
    const source = join(work, "Capture.cs");
    writeFileSync(source, `using System;
using System.Diagnostics;
using System.IO;
class Capture {
  static void Main() {
    string path = Path.Combine(Environment.GetEnvironmentVariable("SIDSOURCE_CAPTURE"), Process.GetCurrentProcess().Id + ".pcm");
    using (var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.Read)) {
      var input = Console.OpenStandardInput();
      var buffer = new byte[8192];
      int size;
      while ((size = input.Read(buffer, 0, buffer.Length)) > 0) {
        file.Write(buffer, 0, size);
        file.Flush();
      }
    }
  }
}`);
    checked(spawnSync(join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
      ["/nologo", `/out:${join(bin, "paplay.exe")}`, source], { encoding: "utf8" }));
  } else {
    writeFileSync(join(bin, "paplay"), `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
process.stdin.pipe(fs.createWriteStream(path.join(process.env.SIDSOURCE_CAPTURE, process.pid + ".pcm")));
`, { mode: 0o755 });
  }
}

function soundingFiles(dir) {
  return readdirSync(dir).filter((file) => {
    const pcm = readFileSync(join(dir, file));
    for (let i = 2; i + 1 < pcm.length; i += 2) {
      if (Math.abs(pcm.readInt16LE(i) - pcm.readInt16LE(i - 2)) > 4) return true;
    }
    return false;
  }).length;
}

async function checkLive(command, cwd, env) {
  // Simulate Ctrl-C inside the actual installed CLI. Windows child.kill("SIGINT") terminates
  // the process outright, so use stdin EOF to deliver the same Node event on every OS.
  const stop = join(cwd, "live-stop.cjs");
  writeFileSync(stop, `if (process.argv[2] === "live") {
  process.stdin.on("end", () => process.emit("SIGINT"));
  process.stdin.resume();
}\n`);
  const child = spawn(command, {
    // The stand-in for an audio program is used on every system; scripts/check-live.mjs covers the page.
    cwd, shell: true, env: { ...env, SIDSOURCE_PLAYER: "paplay", NODE_OPTIONS: `--require "${stop.replaceAll("\\", "/")}"` }, stdio: ["pipe", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (part) => { output += part; });
  child.stderr.setEncoding("utf8").on("data", (part) => { output += part; });
  child.stdin.on("error", () => {});
  const closed = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  const waitFor = async (ready, what) => {
    for (let i = 0; i < 300; i++) {
      noWarnings(output);
      assert.equal(child.exitCode, null, output);
      if (ready()) return;
      await delay(100);
    }
    throw new Error(`live gave no ${what}: ${output}`);
  };
  try {
    await waitFor(() => soundingFiles(env.SIDSOURCE_CAPTURE) === 1, "sound");
    const score = join(cwd, command.split(" ").at(-1));
    const text = readFileSync(score, "utf8");
    const edited = text.replace(/^title:.*$/m, 'title: "Edited first path"');
    assert.notEqual(edited, text);
    writeFileSync(score, edited);
    await waitFor(() => /updated: Edited first path, bar /.test(output), "new version");
    assert.equal(soundingFiles(env.SIDSOURCE_CAPTURE), 1, "the stream was opened again");
  } finally {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 10_000);
    try { assert.equal(await closed, 0, output); } finally { clearTimeout(timer); }
  }
  noWarnings(output);
}

try {
  const first = commands(docs[0]);
  for (const doc of docs.slice(1)) assert.deepEqual(commands(doc), first, doc);
  if (win || process.platform === "darwin") {
    const { findAudioPlayer } = await import("../sidsource/dist/play/local.js");
    const native = findAudioPlayer(undefined, { env: { PATH: "", SystemRoot: process.env.SystemRoot } });
    assert.equal(native.name, win ? "powershell" : "afplay");
  }
  makePlayer();
  const env = { ...process.env, PATH: bin + delimiter + process.env.PATH, npm_config_audit: "false", npm_config_fund: "false" };
  delete env.SIDSOURCE_PLAYER;
  const [packed] = JSON.parse(checked(spawnSync(`npm pack --json --pack-destination "${work}"`, {
    cwd: join(root, "sidsource"), shell: true, encoding: "utf8", env,
  })));
  const cwd = join(work, "project");
  mkdirSync(cwd);
  for (const [i, command] of first.entries()) {
    env.SIDSOURCE_CAPTURE = join(cwd, `audio-${i}`);
    mkdirSync(env.SIDSOURCE_CAPTURE);
    if (command.startsWith("npx sidsource live ")) {
      await checkLive(command, cwd, env);
    } else {
      const run = command === "npm install sidsource" ? `npm install "${join(work, packed.filename)}"` : command;
      checked(spawnSync(run, { cwd, shell: true, encoding: "utf8", env, timeout: 300_000 }));
      if (command.startsWith("npx sidsource play ")) assert.ok(soundingFiles(env.SIDSOURCE_CAPTURE), `Silent audio: ${command}`);
      if (command.startsWith("npx sidsource compile ")) {
        const score = command.split(" ").at(-1);
        assert.ok(readFileSync(join(cwd, score.replace(/\.yaml$/, ".prg"))).length > 2);
      }
    }
  }
  console.log(`First path passed for ${docs.join(", ")}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
