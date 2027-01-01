// Every command that takes a score also takes a file that the format registry imports (interchange/scoreInput.ts).
// The formats come from the registry, and their fixtures from the conversion matrix, which has its own.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "#test/runner";
import { EXIT_INPUT, EXIT_OK, runCli } from "../src/cli.ts";
import { loadScore, songAfterImport } from "../src/interchange/scoreInput.ts";
import { formatDefinitions } from "../src/interchange/registry.ts";
import { playLive } from "../src/play/live/live.ts";
import { watchScore } from "../src/play/watch.ts";
import { inputs } from "./helpers/convertMatrix.mjs";
import { gts } from "./helpers/gtFixtures.mjs";
import { handBuilt } from "./helpers/jchKit.mjs";
import { writeSidFile } from "../src/sidFile.ts";
import { eventQueue, sandbox, within } from "./helpers/playKit.mjs";

const FIXTURES = inputs();
const fixture = (id) => {
  const found = FIXTURES.find((input) => input.format === id);
  assert.ok(found, `no fixture for the format "${id}": add one to test/helpers/convertMatrix.mjs`);
  return found;
};
/** Every format whose importer gives a score; a format that is added to the registry is here by itself. */
const IMPORTED = formatDefinitions().filter((f) => f.read && !f.readIsApproximate && f.id !== "sidsource");

async function run(box, ...args) {
  const out = [], err = [], stop = new AbortController();
  const io = { cwd: box.dir, out: (t) => out.push(t), err: (t) => err.push(t), outBytes: () => {}, signal: stop.signal };
  const code = await runCli(args, io);
  return { code, out: out.join(""), err: err.join("") };
}

async function within_box(body) {
  const box = sandbox("sidsource-tracker-input-");
  try { await body(box); } finally { box.done(); }
}

const importLines = (err, file) => err.split("\n").filter((line) => line.startsWith(`note: ${file}: imported from `));

for (const format of IMPORTED) {
  test(`${format.id}: the score commands take the file and say that it was imported`, async () => {
    await within_box(async (box) => {
      const { name, bytes } = fixture(format.id);
      box.write(name, bytes);
      const commands = [
        ["validate", name], ["compile", name, "-o", "out.prg"], ["lint", name], ["export", name, "--format", "events", "-o", "events.json"],
        ["transform", name, "--transpose", "1", "-o", "up.yaml"], ["extract-instruments", name, "-o", "lib.yaml"],
        ["render", name, "--seconds", "1", "-o", "out.wav"], ["trace", name, "--seconds", "1", "-o", "out.csv"], ["analyze", name],
        ["compare", name, name, "--seconds", "1", "--no-ladder"],
        ["watch", name, "--no-play"],
      ];
      for (const args of commands) {
        const watching = args[0] === "watch";
        const result = watching ? await watchOnce(box, name, format.id) : await run(box, ...args);
        assert.equal(result.code, EXIT_OK, `${args.join(" ")}: ${result.err}${result.out.slice(0, 400)}`);
        const lines = importLines(result.err, name);
        assert.equal(lines.length, 1, `${args[0]} says once that it imported the file: ${result.err}`);
        assert.ok(lines[0].includes(format.name), lines[0]);
      }
      assert.deepEqual(fs.readFileSync(`${box.dir}/${name}`), Buffer.from(bytes), "the input is not changed");
    });
  });

  test(`${format.id}: --json lists every loss the importer reports, and the line counts them`, async () => {
    await within_box(async (box) => {
      const { name, bytes } = fixture(format.id);
      box.write(name, bytes);
      const { record } = await loadScore(Buffer.from(bytes), name);
      const result = await run(box, "validate", name, "--json");
      assert.equal(result.code, EXIT_OK, result.err);
      const report = JSON.parse(result.out);
      assert.deepEqual(report.imports, [JSON.parse(JSON.stringify(record))]);
      const counted = record.losses.filter((loss) => loss.severity !== "info").length;
      assert.match(importLines(result.err, name)[0], counted === 0 ? /the importer reports no losses$/ : new RegExp(`; ${counted} loss(es)?: `));
    });
  });
}

/** `watch --no-play` until its first report, then Ctrl-C. */
async function watchOnce(box, name) {
  const out = [], err = [], stop = new AbortController();
  const io = {
    cwd: box.dir, signal: stop.signal, outBytes: () => {}, err: (t) => err.push(t),
    out: (t) => { out.push(t); if (/\] (ok|error)\b/.test(t)) stop.abort(); },
  };
  const code = await within(runCli(["watch", name, "--no-play"], io), "the first report of watch");
  return { code, out: out.join(""), err: err.join("") };
}

const psid = async () => Buffer.from(await sidOfExample());
async function sidOfExample() {
  const { compileSidSourceBytes, readExampleScore } = await import("../src/sidSourceOps.ts");
  const { parseSidSource } = await import("../src/sidsource.ts");
  return compileSidSourceBytes(parseSidSource(readExampleScore("arp_ballad")), { format: "sid" }).bytes;
}

test("a SID file is refused by the commands that need a score, and they name the command that takes it", async () => {
  await within_box(async (box) => {
    box.write("tune.sid", await psid());
    const cases = [
      [["validate", "tune.sid"], /sidsource reconstruct/], [["compile", "tune.sid"], /sidsource reconstruct/], [["lint", "tune.sid"], /sidsource reconstruct/],
      [["transform", "tune.sid", "--tempo-factor", "1"], /sidsource reconstruct/], [["export", "tune.sid", "--format", "midi"], /sidsource convert/],
      [["import", "tune.sid"], /sidsource reconstruct/], [["check", "tune.sid"], /sidsource analyze/], [["diff", "tune.sid", "tune.sid"], /sidsource compare/],
      [["watch", "tune.sid"], /sidsource play/], [["live", "tune.sid"], /sidsource play/], [["render", "tune.sid", "--stems"], /sidsource isolate/],
      [["format", "tune.sid"], /sidsource convert .* score\.yaml/],
    ];
    for (const [args, names] of cases) {
      const result = await run(box, ...args);
      assert.equal(result.code, EXIT_INPUT, `${args.join(" ")}: ${result.code} ${result.err}`);
      assert.match(result.err, names, args.join(" "));
    }
    assert.equal((await run(box, "analyze", "tune.sid", "--seconds", "1")).code, EXIT_OK);
  });
});

test("a register trace is refused like a SID file", async () => {
  await within_box(async (box) => {
    const { name, bytes } = fixture("vice-dump");
    box.write(name, bytes);
    const result = await run(box, "validate", name);
    assert.equal(result.code, EXIT_INPUT, result.err);
    assert.match(result.err, /VICE register dump, not a score; .*sidsource reconstruct/);
  });
});

test("verify refuses a tracker file and names the command that checks a conversion", async () => {
  await within_box(async (box) => {
    box.write("song.sng", Buffer.from(gts()));
    const refused = await run(box, "verify", "song.sng", "song.sng", "--seconds", "1");
    assert.equal(refused.code, EXIT_INPUT, refused.err);
    assert.match(refused.err, /convert song\.sng <output> --verify-native/);
    assert.doesNotMatch(refused.out, /PASS/);
  });
});

test("files that cannot be read and unreadable bytes end with the input code and a message", async () => {
  await within_box(async (box) => {
    box.write("sound.wav", Buffer.from("RIFF\x24\0\0\0WAVEfmt \x10\0\0\0", "latin1"));
    box.write("noise.sng", Buffer.from([0, 1, 2, 3, 250, 0, 9]));
    box.write("broken.sng", Buffer.concat([Buffer.from("GTS5"), Buffer.alloc(10)]));
    box.write("unknown.dat", Buffer.from([0, 200, 0, 1]));
    for (const [file, names] of [["sound.wav", /cannot (be )?read/], ["noise.sng", /noise\.sng/], ["broken.sng", /cannot import broken\.sng as GoatTracker song/], ["unknown.dat", /sidsource formats/]]) {
      for (const args of [["validate", file], ["watch", file, "--no-play"], ["live", file], ["play", file]]) {
        const result = await within(run(box, ...args), `${args.join(" ")} to end`);
        assert.equal(result.code, EXIT_INPUT, `${args.join(" ")}: ${result.code} ${result.err}`);
        assert.match(result.err, names, args.join(" "));
      }
    }
  });
});

test("play and watch name a wrong file also on a machine without an audio program", async () => {
  await within_box(async (box) => {
    box.write("sound.wav", Buffer.from("RIFF\x24\0\0\0WAVEfmt \x10\0\0\0", "latin1"));
    box.write("tune.sid", await psid());
    const { PATH, SIDSOURCE_PLAYER, SIDWAVE_PLAYER } = process.env;
    try {
      process.env.PATH = "";
      delete process.env.SIDSOURCE_PLAYER;
      delete process.env.SIDWAVE_PLAYER;
      for (const [args, names] of [[["play", "sound.wav"], /cannot (be )?read/], [["watch", "sound.wav"], /cannot (be )?read/], [["watch", "tune.sid"], /sidsource play/]]) {
        const result = await run(box, ...args);
        assert.equal(result.code, EXIT_INPUT, `${args.join(" ")}: ${result.code} ${result.err}`);
        assert.match(result.err, names, args.join(" "));
      }
      assert.match((await run(box, "play", "tune.sid")).err, /no audio program found/);
    } finally {
      for (const [name, value] of Object.entries({ PATH, SIDSOURCE_PLAYER, SIDWAVE_PLAYER })) if (value !== undefined) process.env[name] = value;
    }
  });
});

test("a command that rewrites or packs a score file leaves a tracker file alone", async () => {
  await within_box(async (box) => {
    const song = Buffer.from(gts());
    box.write("song.sng", song);
    box.write("score.yaml", "sidsource: 1.7\n");
    const cases = [
      [["format", "song.sng", "--write"], /sidsource convert .* score\.yaml/], [["lock", "song.sng"], /sidsource convert .* score\.yaml/], [["bundle", "song.sng", "-o", "dir"], /sidsource convert .* score\.yaml/],
      [["merge", "score.yaml", "song.sng", "score.yaml", "-o", "merged.yaml"], /sidsource convert .* score\.yaml/], [["isolate", "song.sng", "--voice", "1"], /render --stems/],
      [["preserve", "song.sng"], /sidsource convert/], [["reconstruct", "song.sng"], /sidsource convert .* score\.yaml/],
    ];
    for (const [args, names] of cases) {
      const result = await run(box, ...args);
      assert.equal(result.code, EXIT_INPUT, `${args.join(" ")}: ${result.code} ${result.err}`);
      assert.match(result.err, names, args.join(" "));
    }
    const replaced = await run(box, "transform", "song.sng", "--tempo-factor", "1", "-o", "song.sng", "--force");
    assert.notEqual(replaced.code, EXIT_OK, replaced.err);
    assert.deepEqual(fs.readFileSync(`${box.dir}/song.sng`), song);
  });
});

test("complete, retarget, diff, check, export and render --stems take a tracker file", async () => {
  await within_box(async (box) => {
    box.write("song.sng", Buffer.from(gts()));
    const imported = await run(box, "import", "song.sng", "-o", "song.yaml");
    assert.equal(imported.code, EXIT_OK, imported.err);
    const commands = [
      ["retarget", "song.sng", "--clock", "ntsc", "-o", "ntsc.yaml"], ["export", "song.sng", "--format", "midi", "-o", "song.mid"],
      ["export", "song.sng", "--format", "swm", "-o", "song.swm"], ["export", "song.sng", "--format", "vice-dump", "--seconds", "1", "-o", "song.dump"],
      ["render", "song.sng", "--stems", "--seconds", "1"], ["diff", "song.yaml", "song.sng"],
    ];
    for (const args of commands) {
      const result = await run(box, ...args);
      assert.equal(result.code, EXIT_OK, `${args.join(" ")}: ${result.err}`);
      assert.equal(importLines(result.err, "song.sng").length, 1, `${args.join(" ")}: ${result.err}`);
    }
    const completed = await run(box, "complete", "song.sng", "--op", "continue", "--bars", "1", "--no-verify", "-o", "more.yaml");
    assert.equal(importLines(completed.err, "song.sng").length, 1, completed.err);
    // A format without a native player is measured as the game build of its score.
    box.write("four.mod", fixture("mod").bytes);
    const checked = await run(box, "check", "four.mod", "--json");
    assert.equal(checked.code, EXIT_OK, checked.err + checked.out);
    assert.equal(JSON.parse(checked.out).imports[0].format, "mod");
  });
});

test("--song chooses the imported song once", async () => {
  await within_box(async (box) => {
    box.write("two.sng", Buffer.from(gts("GTS5", { songs: [[0, 1, 2], [0, 1, 2]] })));
    for (const args of [["render", "two.sng", "--song", "2", "--seconds", "1", "-o", "out.wav"], ["compile", "two.sng", "--song", "1", "-o", "out.prg"], ["export", "two.sng", "--song", "2", "--format", "midi", "-o", "out.mid"]]) {
      const result = await run(box, ...args);
      assert.equal(result.code, EXIT_OK, `${args.join(" ")}: ${result.err}`);
      assert.match(result.err, /\(song 2 of 2\)/, args.join(" "));
    }
  });
  assert.equal(songAfterImport([true, true], 2), undefined);
  assert.equal(songAfterImport([false], 2), 2);
  assert.throws(() => songAfterImport([true, false], 2), /sidsource convert <file> score\.yaml --song 2/);
});

test("info names the player of a SID file as far as it is recognised", async () => {
  await within_box(async (box) => {
    const prg = handBuilt();
    const load = prg[0] + 256 * prg[1];
    box.write("editor.sid", Buffer.from(writeSidFile({ magic: "PSID", version: 2, loadAddress: load, initAddress: load, playAddress: load + 3, songs: 1, startSong: 1, speed: 0, name: "image", author: "", released: "", clock: "PAL", payload: prg.subarray(2) }, { strict: false })));
    const plain = await psid();
    box.write("tune.sid", plain);
    const player = async (...args) => JSON.parse((await run(box, "info", ...args, "--json")).out).result.details.player;
    assert.equal(await player("editor.sid"), "JCH NewPlayer 20.G editor image");
    const before = process.env.SIDID_CFG;
    delete process.env.SIDID_CFG;
    try {
      assert.match(await player("tune.sid"), /^not recognised; .*--sidid/);
      // Sixteen bytes of this tune's own data: a signature made for the test.
      const signature = [...plain.subarray(0x80, 0x90)].map((b) => b.toString(16).padStart(2, "0").toUpperCase()).join(" ");
      box.write("sidid.cfg", `Made/Up_Player\n${signature} END\n`);
      assert.equal(await player("tune.sid", "--sidid", "sidid.cfg"), "Made/Up_Player (SIDId signature, high confidence)");
    } finally {
      if (before !== undefined) process.env.SIDID_CFG = before;
    }
  });
});

/** The same song with another title: a save that changes the file. */
const renamed = () => { const song = Buffer.from(gts()); song.write("Renamed", 4, "latin1"); return song; };

test("watch imports a tracker file again at every save", async () => {
  await within_box(async (box) => {
    const file = box.write("song.sng", Buffer.from(gts()));
    const events = eventQueue(), stop = new AbortController();
    const done = watchScore({ file, cwd: box.dir, from: "goattracker", target: "local", signal: stop.signal, debounceMs: 10, onEvent: (event) => events.push(event) });
    const next = (type) => events.next((event) => event.type === type, `a ${type} event`);
    try {
      await next("imported");
      await next("ok");
      fs.writeFileSync(file, renamed());
      const again = await next("imported");
      assert.equal(again.record.format, "goattracker");
      await next("ok");
      fs.writeFileSync(file, Buffer.from("GTS5 cut off"));
      const failed = await next("error");
      assert.match(failed.message, /cannot import .*song\.sng as GoatTracker song/);
    } finally {
      stop.abort();
      await within(done, "the end of watch");
    }
  });
});

test("live imports a tracker file again at every save", async () => {
  await within_box(async (box) => {
    const file = box.write("song.sng", Buffer.from(gts()));
    const events = eventQueue(), stop = new AbortController();
    let begun = 0;
    const output = { detail: "a test output", sampleRate: 44_100, deviceDelay: 0, underruns: 0, failed: new Promise(() => {}), written: 0, pending: () => (begun ? Math.max(0, output.written - (performance.now() - begun) / 1000 * 44_100) : 0), write: (s) => { begun ||= performance.now(); output.written += s.length; }, close: async () => {} };
    const done = playLive({ file, cwd: box.dir, from: "goattracker", output, signal: stop.signal, onEvent: (event) => events.push(event) });
    done.catch(() => {});
    const next = (type) => events.next((event) => event.type === type, `a ${type} event`);
    try {
      await next("imported");
      await next("playing");
      fs.writeFileSync(file, renamed());
      await next("imported");
    } finally {
      stop.abort();
      await within(done.catch(() => {}), "the end of live");
    }
  });
});

test("an asynchronous importer is awaited", async () => {
  const { name, bytes } = fixture("vice-dump");
  const pending = loadScore(Buffer.from(bytes), name, { approximate: true });
  assert.ok(pending instanceof Promise);
  assert.equal((await pending).record.format, "vice-dump");
});
