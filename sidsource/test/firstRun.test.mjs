import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HELP, runCli } from "../src/cli.ts";
import { plainMessage } from "../src/cliAuthoring.ts";
import { lossLines } from "../src/interchange/lossLines.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

async function run(args, cwd = ".") {
  const out = [], err = [];
  const code = await runCli(args, { cwd, out: (t) => out.push(t), err: (t) => err.push(t), outBytes: () => {} });
  return { code, out: out.join(""), err: err.join("") };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sidsource-first-run-"));
const lines = (text) => text.replace(/\n$/, "").split("\n");

const COMMANDS = ["validate", "compile", "lint", "lock", "bundle", "examples", "retarget", "complete", "sid", "songlengths", "stil",
  "transform", "format", "diff", "merge", "generate", "import", "export", "convert", "formats", "info", "render", "trace", "verify",
  "play", "watch", "live", "reconstruct", "analyze", "compare", "replica", "isolate", "preserve", "extract-instruments"];

/** The options that the top help documented before it was split into one help per command. */
const OPTIONS = ("a1-rules abx align-calls allow-changes allow-dir asm audible author bend budget-bytes budget-cycles channels check clock compile "
  + "composer corpus data-origin driver dry-run emulation engine force format from grid hard-restart-adsr help host include-original "
  + "instrument jobs json keep-score ledger level licence list loop loop-section max-bytes max-cycles max-records max-seconds mode model "
  + "mute name no-bend no-drums no-ladder no-loop no-measure no-play no-sampler no-validate op origin pattern-rows ppq prg profile progress "
  + "quality quantise rate reconstruct registers-only reloc report rights-permitted roms rows-per-beat sample-rate sampler-gain "
  + "sampler-pan sampler-volume seconds seed sid sid-layout sid-model sid-pan sids sid-version song songlengths speed stems stil "
  + "stil-path strict style subtune swap-instrument symbols symbols-all target tempo title to tolerance-cycles transpose verify version "
  + "voice voices write zp").split(" ");

test("the top help is short and names every command", () => {
  assert.ok(lines(HELP).length <= 35, `${lines(HELP).length} lines`);
  for (const line of lines(HELP)) assert.ok(line.length <= 90, line);
  for (const command of COMMANDS) assert.match(HELP, new RegExp(`\\b${command}\\b`));
});

test("every command answers --help with its usage and an example, and no documented option is lost", async () => {
  let all = HELP;
  for (const command of COMMANDS) {
    const help = await run([command, "--help"]);
    assert.equal(help.code, 0, `${command}: ${help.err}`);
    assert.match(help.out, new RegExp(`sidsource ${command}\\b`), command);
    assert.match(help.out, /Examples?:/, command);
    assert.equal((await run(["help", command])).out, help.out, command);
    all += help.out;
  }
  for (const nested of ["info", "edit", "player"]) all += (await run(["sid", nested, "--help"])).out;
  for (const option of OPTIONS) assert.ok(all.includes(`--${option}`), `--${option} is documented nowhere`);
  assert.match((await run(["lint", "--bogus"])).err, /Run "sidsource lint --help"/);
});

test("the list of examples ends with a command that writes and plays one", async () => {
  const last = lines((await run(["examples"])).out).at(-1);
  const name = /sidsource examples (\S+) -o \. && sidsource play \1\.yaml$/.exec(last)?.[1];
  assert.ok(name, last);
  const dir = tmp();
  assert.equal((await run(["examples", name, "-o", "."], dir)).code, 0);
  assert.ok(fs.existsSync(path.join(dir, `${name}.yaml`)));
});

const lossesOf = (text) => text.split("\n").filter((line) => /^ {2}(lost|approx|info) /.test(line));

test("export prints the loss lines of convert, and says how to play a file of two calls per frame", async () => {
  const dir = tmp();
  fs.copyFileSync(path.join(here, "fixtures/goattracker/bridge-tune.yaml"), path.join(dir, "v.yaml"));
  for (const [format, extension] of [["goattracker", "sng"], ["midi", "mid"], ["musicxml", "musicxml"], ["furnace", "fur"]]) {
    const exported = await run(["export", "v.yaml", "-o", `e.${extension}`], dir);
    const converted = await run(["convert", "v.yaml", `c.${extension}`], dir);
    assert.equal(exported.code, 0, exported.err);
    assert.equal(exported.err, "", format);
    const found = lossesOf(exported.out);
    assert.deepEqual(found, lossesOf(converted.out), format);
    for (const line of found) assert.ok(line.length <= 100, line);
    const ranks = found.map((line) => ["lost", "approx", "info"].indexOf(line.trim().split(" ")[0]));
    assert.deepEqual(ranks, [...ranks].sort(), format);
    if (format === "goattracker") {
      assert.match(exported.out, /info +play with goattrk2 -S2 \(or gt2reloc -S2\); import with --speed 2\n/);
      assert.match(exported.out, /info +play with goattrk2 -A0000/);
    }
  }
  const json = await run(["export", "v.yaml", "-o", "j.sng", "--json"], dir);
  assert.equal(JSON.parse(json.out).result.multiplier, 2);
});

test("import prints at most 8 lines; --report and --json carry the whole report", async () => {
  const dir = tmp();
  fs.copyFileSync(path.join(here, "fixtures/goattracker/bridge-tune.yaml"), path.join(dir, "v.yaml"));
  await run(["export", "v.yaml", "-o", "v.sng"], dir);
  await run(["export", "v.yaml", "-o", "v.mid"], dir);
  for (const file of ["v.sng", "v.mid"]) {
    const result = await run(["import", file, "-o", `${file}.yaml`, "--report", `${file}.json`], dir);
    assert.equal(result.code, 0, result.err);
    assert.ok(lines(result.out).length <= 8, result.out);
    assert.match(lines(result.out)[1], /^1 song, \d+\.\d s, \d voices?/);
    assert.ok(Array.isArray(JSON.parse(fs.readFileSync(path.join(dir, `${file}.json`), "utf8")).losses));
  }
  const piped = await run(["import", "v.sng", "-o", "-"], dir);
  assert.match(piped.out, /^sidsource: /m);
  assert.ok(lines(piped.err).length <= 8, piped.err);
  const report = await run(["import", "v.sng", "-o", "r.yaml", "--report", "-"], dir);
  assert.ok(Array.isArray(JSON.parse(report.out).losses));
  assert.equal((await run(["import", "v.sng", "-o", "-", "--report", "-"], dir)).code, 2);
  assert.equal((await run(["import", "v.sng", "-o", "s.yaml", "--report", "v.sng.json"], dir)).code, 2);
});

test("loss lines are one per code, short, and keep information only when the user must act", () => {
  const loss = (severity, code, message) => ({ stage: "write", severity, code, count: 1, message });
  const found = lossLines([
    loss("info", "note", "Nothing to do."),
    loss("approx", "a", `${"word ".repeat(40)}end.`),
    loss("approx", "a", "the same code again"),
    loss("approx", "b", `The first sentence fits. ${"word ".repeat(40)}`),
    loss("lost", "c", "Gone."),
  ]);
  assert.equal(found.length, 3);
  assert.equal(found[0], "  lost   Gone.");
  assert.ok(found[1].length <= 100 && found[1].endsWith("word..."), found[1]);
  assert.equal(found[2], "  approx The first sentence fits.");
});

test("error texts have no error class, no system code and no list of all fields", async () => {
  assert.equal(plainMessage("Invalid SIDSOURCE at $.instrumnts: unknown field; expected one of tempo, instruments"), "instrumnts: unknown field; did you mean instruments?");
  assert.equal(plainMessage("Invalid SIDSOURCE at $: expected a mapping"), "expected a mapping");
  const missing = await run(["validate", "nothing.yaml"], tmp());
  assert.equal(missing.err, "sidsource: cannot read nothing.yaml: the file does not exist\n");
});

test("the sound engine is a dependency of the package", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(here, "../package.json"), "utf8"));
  assert.equal(manifest.dependencies["libsidplayfp-wasm"], "^1.3.0");
  assert.equal(manifest.peerDependencies, undefined);
});

const tune = (tempo, groove) => `sidsource: 1.7
title: First
tempo: ${tempo}
instruments: { a: { waveform: pulse, pulse_width: 0.5, adsr: [0, 4, 8, 3] } }
voices: [{ id: 1, instrument: a, patterns: { p: { length: 1, bars: 1, groove: ${groove} } } }]
timeline: [{ section: one, bars: 2, layers: { v1: p } }]
`;
const write = (dir, text, name = "t.yaml") => { fs.writeFileSync(path.join(dir, name), text); return name; };

test("compile and watch leave timing precision to lint", async () => {
  const dir = tmp();
  write(dir, tune(120, "[C4, E4, G4, C5]"));
  const compiled = await run(["compile", "t.yaml"], dir);
  assert.equal(compiled.code, 0);
  assert.doesNotMatch(compiled.err, /calls/);
  const json = await run(["compile", "t.yaml", "--json"], dir);
  assert.ok(JSON.parse(json.out).result.warnings.some((warning) => warning.startsWith("TEMPO-GRID")));
  assert.match((await run(["lint", "t.yaml"], dir)).out, /TEMPO-GRID/);
  const controller = new AbortController();
  const out = [];
  await runCli(["watch", "t.yaml", "--no-play"], { cwd: dir, signal: controller.signal, out: (text) => { out.push(text); controller.abort(); }, err: () => {}, outBytes: () => {} });
  assert.match(out.join(""), / ok: First, .*, no warnings /);
  assert.doesNotMatch(out.join(""), /TEMPO-GRID/);
});

async function syntaxError(groove, replace) {
  const dir = tmp();
  const text = tune(125, groove);
  write(dir, replace ? replace(text) : text);
  const result = await run(["validate", "t.yaml"], dir);
  assert.equal(result.code, 3);
  assert.doesNotMatch(result.err, /YAML|Invalid SIDSOURCE|\$/);
  return result.err;
}

test("a bare dash in a list says how to write a rest", async () => {
  assert.equal(await syntaxError("[C4, -, G4]"), 't.yaml:5:84: a rest inside [ ] or { } is written "-" with its quotes, or as . without.\n');
  const dir = tmp();
  for (const rest of ['"-"', "."]) assert.equal((await run(["validate", write(dir, tune(125, `[C4, ${rest}, G4, C5]`))], dir)).code, 0, rest);
});

test("a space before a sharp says that # starts a comment", async () => {
  assert.match(await syntaxError("[C #4, E4]"), /^t\.yaml:5:\d+: a space before # starts a comment; write C#4\.\n$/);
});

test("a tab as indentation names the line", async () => {
  const error = await syntaxError("[C4]", (text) => text.replace("timeline:", "extra:\n\ta: 1\ntimeline:"));
  assert.equal(error, "t.yaml:7:1: indent with spaces, not with a tab.\n");
});

test("another syntax error is one line with file, line and column, also in watch", async () => {
  assert.match(await syntaxError("[C4", (text) => text.replace(/ \} \} \}\]\n/, "\n")), /^t\.yaml:\d+:\d+: [^\n]+\n$/);
  const dir = tmp();
  write(dir, tune(125, "[C4, -, G4]"));
  const controller = new AbortController();
  const out = [];
  await runCli(["watch", "t.yaml", "--no-play"], { cwd: dir, signal: controller.signal, out: (text) => { out.push(text); controller.abort(); }, err: () => {}, outBytes: () => {} });
  assert.match(out.join(""), /\] error t\.yaml:5:84: a rest inside/);
});

test("text output names files relative to the current folder; --json keeps the absolute path", async () => {
  const dir = tmp();
  write(dir, tune(125, "[C4, E4, G4, C5]"));
  assert.match((await run(["compile", "t.yaml"], dir)).out, /^t\.prg: PRG /);
  assert.match((await run(["export", "t.yaml", "-o", "t.mid"], dir)).out, /^t\.mid: MIDI/);
  assert.equal((await run(["examples", "arp_ballad", "-o", "sub"], dir)).out, `wrote ${path.join("sub", "arp_ballad.yaml")}\n`);
  const json = await run(["compile", "t.yaml", "--json"], dir);
  assert.equal(JSON.parse(json.out).result.output, path.join(dir, "t.prg"));
});

test("an existing output is one line that names --force", async () => {
  const dir = tmp();
  write(dir, tune(125, "[C4, E4, G4, C5]"));
  for (const args of [["examples", "arp_ballad", "-o", "."], ["convert", "t.yaml", "c.mid"]]) {
    await run(args, dir);
    const again = await run(args, dir);
    assert.equal(again.code, 2, args[0]);
    assert.match(again.err, /^sidsource: \S+ exists; use --force to overwrite it\n$/);
  }
});
