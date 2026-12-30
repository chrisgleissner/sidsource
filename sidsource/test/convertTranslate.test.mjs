// GoatTracker and SID-Wizard to each other through the translated tracker project (doc/design/tracker-project.md): each
// step of the translation, the two writers, and with the players of both editors the playback of the converted songs.
import test from "#test/runner";
import assert from "node:assert/strict";
import { convert } from "../src/interchange/convert.ts";
import { TARGET_CAPABILITIES as CAPS } from "../src/interchange/project/capabilities.ts";
import { projectProblems } from "../src/interchange/project/model.ts";
import { readGoatTrackerProject, writeGoatTrackerProject } from "../src/interchange/project/goattracker.ts";
import { readSidWizardProject, writeSidWizardProject } from "../src/interchange/project/sidwizard.ts";
import { translateProject } from "../src/interchange/project/translate/index.ts";
import { TranslationLog } from "../src/interchange/project/translate/log.ts";
import { translateClocks, translateRestart } from "../src/interchange/project/translate/clocks.ts";
import { readProgram, translateSweep, translateWave } from "../src/interchange/project/translate/tables.ts";
import { translateTexts } from "../src/interchange/project/translate/texts.ts";
import { corpus } from "./corpus/build.mjs";
import { FORMATS } from "./corpus/formats.mjs";
import { verifyProject } from "./corpus/convert.mjs";
import { play } from "./corpus/check.mjs";
import { skipUnless } from "./helpers/differentialTools.mjs";

const GT = CAPS.goattracker, SW = CAPS.sidwizard;
const SIDES = {
  goattracker: { read: readGoatTrackerProject, write: writeGoatTrackerProject, other: "sidwizard" },
  sidwizard: { read: readSidWizardProject, write: writeSidWizardProject, other: "goattracker" },
};
const song = (format, id) => corpus([format]).find((c) => c.id === id);
const converted = async (format, id) => {
  const source = song(format, id), to = SIDES[format].other;
  const result = await convert(source.bytes, { from: format, to, inputName: `in.${FORMATS[format].extension}` });
  return { source, to, result, output: Buffer.from(result.output) };
};
const classOf = (classified, element) => classified.find((c) => c.element === element)?.classification;

test("clocks: a row that does not divide into the frames of the target is approximated, and said", () => {
  const source = readGoatTrackerProject(song("goattracker", "notes/short").bytes, { callsPerFrame: 4 });
  const log = new TranslationLog();
  const clocks = translateClocks(source, SW, log);
  assert.equal(clocks.callsPerFrame, 4);
  assert.deepEqual([clocks.scale.row, clocks.scale.wave, clocks.scale.pulse], [4, 1, 4]);
  assert.deepEqual(log.classified(), []);
  const restart = translateRestart({ ...source.instruments[0], gateLead: 6 }, clocks, SW, log, GT.restart.playerEnvelope);
  assert.equal(restart.gateLead, 2);
  assert.deepEqual(restart.restart.envelope, [0, 15, 0, 0]);
  assert.equal(log.classified()[0].classification, "APPROXIMATE");
});

test("tables: a wait becomes a hold before the step, and a sweep keeps its value at the end", () => {
  const log = new TranslationLog();
  const wave = translateWave({ steps: [{ kind: "wave", wait: 0, control: 0x81, pitch: { rel: 0 } }, { kind: "wave", wait: 3, control: null, pitch: { rel: 7 } }] }, SW, { element: "i", speed: 1, transpose: 0, control: 9, log });
  assert.deepEqual(wave.steps.map((s) => [s.control, s.pitch, s.hold]), [[0x81, { rel: 0 }, undefined], [null, "hold", 2], [null, { rel: 7 }, 0]]);
  const back = translateWave({ steps: [{ kind: "wave", wait: 0, control: null, pitch: { rel: 7 }, hold: 3 }] }, GT, { element: "i", speed: 1, transpose: 0, control: 9, log });
  assert.deepEqual(back.steps.map((s) => [s.wait, s.pitch]), [[0, { rel: 7 }], [2, "hold"]]);
  assert.deepEqual(log.classified(), []);
  // Sixteen additions of $20 from $400: fifteen calls of the sweep and its idle call, then the end value as a set step.
  const pulse = translateSweep({ steps: [{ kind: "pulse", set: 0x400, calls: 1 }, { kind: "pulse", add: 0x20, calls: 16 }] }, GT, SW, { element: "i", kind: "pulse", route: 1, log });
  assert.deepEqual(pulse.steps.map((s) => [s.set, s.add, s.calls]), [[0x404, undefined, 1], [undefined, 0x20, 14], [0x606, undefined, 1]]);
  // The calls that the source skips: the sweep stops for one call of each row.
  const paused = translateSweep({ steps: [{ kind: "pulse", set: 0x400, calls: 1 }, { kind: "pulse", add: 1, calls: 10 }] }, GT, SW, { element: "i", kind: "pulse", route: 1, pause: { every: 6, at: 4 }, log });
  assert.deepEqual(paused.steps.slice(1, 3).map((s) => [s.add, s.calls]), [[1, 2], [1, 5]]);
  assert.deepEqual(readProgram(undefined, 0), { steps: [] });
});

test("commands: what the target has no command for is left out and reported, and the rest of the song stays", async () => {
  const { source } = await converted("sidwizard", "pitch/vibrato-command");
  const project = readSidWizardProject(source.bytes);
  const pattern = project.patterns[0];
  pattern.rows[2].commands = [{ kind: "detune", value: 5 }];
  delete pattern.rows[2].columns;
  const { project: translated, classifications } = translateProject(project, GT);
  assert.equal(classOf(classifications, `pattern ${pattern.id}`), "UNSUPPORTED");
  assert.match(classifications.find((c) => c.element === `pattern ${pattern.id}`).effect, /detune/);
  assert.deepEqual(projectProblems(translated), []);
  assert.ok(translated.patterns.every((p) => p.rows.every((r) => r.commands.length <= 1 && !r.commands.some((c) => c.kind === "detune"))));
});

test("order lists: repeats are written out, and a voice that stops loops over a silent pattern", () => {
  const source = readGoatTrackerProject(song("goattracker", "structure/repeats").bytes);
  source.subtunes[0].channels[0].order = [{ pattern: 0, repeat: 3 }, { pattern: 1, repeat: 1 }];
  source.subtunes[0].channels[0].loop = { entry: 1, from: "entry" };
  const { project, classifications } = translateProject(source, SW);
  const [channel] = project.subtunes[0].channels;
  assert.deepEqual(channel.order.map((e) => [e.pattern, e.repeat]), [[1, 1], [1, 1], [1, 1], [2, 1]]);
  assert.equal(channel.loop.entry, 3);
  assert.equal(classOf(classifications, "order list 1.1"), "EXPANDED");

  const stopping = readSidWizardProject(song("sidwizard", "structure/repeats").bytes);
  Object.assign(stopping.subtunes[0].channels[1], { loop: null, end: "voice" });
  const back = translateProject(stopping, GT).project;
  const voice = back.subtunes[0].channels[1];
  assert.equal(voice.loop.entry, voice.order.length - 1);
  assert.ok(back.patterns.find((p) => p.id === voice.order.at(-1).pattern).rows.every((r) => r.note.kind === "rest"));
});

test("texts: one field holds author and title, and a text without a field is reported", () => {
  const log = new TranslationLog();
  const texts = translateTexts({ title: { text: "A title of thirty-one characters" }, author: { text: "Somebody Else" }, copyright: { text: "2026" } }, SW, log);
  assert.ok(`${texts.author.text}:${texts.title.text}`.length <= 40);
  assert.equal(texts.copyright.text, "");
  assert.equal(classOf(log.classified(), "copyright"), "UNSUPPORTED");
  assert.equal(classOf(log.classified(), "title"), "APPROXIMATE");
});

test("the writers take a translated project and read no bytes of the source format", () => {
  for (const format of ["goattracker", "sidwizard"]) {
    const { read, other } = SIDES[format];
    const project = read(song(format, "boundaries/instruments-16").bytes);
    const { project: translated } = translateProject(project, CAPS[other]);
    assert.equal(translated.source.translatedFrom, format);
    assert.ok(translated.patterns.every((p) => !p.origin));
    const expected = SIDES[other].write(translated).bytes;
    // Bytes of another format beside the elements must not reach the file.
    const junk = { id: "junk", bytes: Uint8Array.of(1, 2, 3, 4) };
    const marked = { ...translated, patterns: translated.patterns.map((p) => ({ ...p, origin: junk })), instruments: translated.instruments.map((i) => ({ ...i, origin: junk })) };
    assert.deepEqual(Buffer.from(SIDES[other].write(marked).bytes), Buffer.from(expected), format);
  }
});

test("a conversion keeps names and all subtunes, and reports what a target lacks as lost", async () => {
  for (const format of ["goattracker", "sidwizard"]) {
    const { source, to, result, output } = await converted(format, "structure/subtunes-4");
    assert.ok(result.chain.includes("project"), format);
    const back = SIDES[to].read(output);
    assert.equal(back.subtunes.length, SIDES[format].read(source.bytes).subtunes.length);
    assert.equal(back.texts.title.text, "Corpus");
  }
  const { result } = await converted("goattracker", "metadata/copyright");
  assert.ok(result.losses.some((l) => l.severity === "lost" && /copyright/.test(l.message)));
});

// What the players of both editors play. The songs are those of the corpus that the conversion keeps in every call.
const SAMPLE = {
  goattracker: ["notes/repeated", "pitch/arpeggio-up", "waveforms/pulse", "wavetables/jump-into-middle", "envelopes/hard-restart", "structure/transpose-mixed", "timing/funk-8-4", "boundaries/wave-program-60", "boundaries/instruments-62"],
  sidwizard: ["notes/repeated", "notes/low", "pitch/arpeggio-up", "pulse/set-narrow", "wavetables/long-program", "envelopes/hard-restart", "structure/transpose-mixed", "timing/funk-8-4", "boundaries/pattern-rows-128"],
};
const noPlayers = skipUnless(["GT2RELOC", "SIDSOURCE_SIDWIZARD_DIR"], FORMATS.goattracker.plays() && FORMATS.sidwizard.plays(), "gt2reloc, the SID-Wizard sources or 64tass not found");
for (const [format, ids] of Object.entries(SAMPLE)) {
  test(`${format} to ${SIDES[format].other}: the editors' players play the same`, { skip: noPlayers, timeout: 600_000 }, async () => {
    for (const id of ids) {
      const { source, to, result, output } = await converted(format, id);
      const report = await verifyProject(source.bytes, format, { output, losses: result.losses }, to);
      assert.equal(report.guarantees.musical.status, "PASS", `${id}: ${JSON.stringify(report.guarantees.musical.firstDivergence)}`);
    }
  });
}

/** For each register of the first SID, the first and the last call in which two runs differ. */
function differences(a, b) {
  const out = new Map();
  a.forEach((state, call) => {
    for (let register = 0; register < 25; register++) {
      if (state[register] === b[call][register]) continue;
      out.set(register, [out.get(register)?.[0] ?? call, call]);
    }
  });
  return out;
}

// Three patterns of 16 rows of 6 calls on the first voice; the last call of the first pass is 287. A row of GoatTracker's
// player is heard some calls after its number times six.
for (const format of ["goattracker", "sidwizard"]) {
  const to = SIDES[format].other;
  test(`${format} to ${to}: an edit of the converted project changes only its place in the playback`, { skip: noPlayers, timeout: 600_000 }, async () => {
    const { output } = await converted(format, "structure/three-patterns");
    const run = async (bytes) => (await play(to, bytes, 280)).states;
    const edited = async (change) => {
      const project = SIDES[to].read(output);
      change(project, project.subtunes[0].channels[0].order);
      return differences(await run(output), await run(Buffer.from(SIDES[to].write(project).bytes)));
    };
    const within = (changes, registers, from, until, what) => {
      assert.ok(changes.size > 0, `${what} changes nothing`);
      for (const [register, [first, last]] of changes) {
        assert.ok(registers.includes(register), `${what} changes register ${register}`);
        assert.ok(first >= from && last < until, `${what} changes calls ${first} to ${last}`);
      }
    };
    assert.equal((await edited(() => {})).size, 0, "writing the unchanged project changes the playback");
    // The second note of the first pattern, on row 4, sounds until row 8.
    within(await edited((p, order) => { p.patterns.find((x) => x.id === order[0].pattern).rows[4].note.pitch += 2; }), [0, 1], 24, 48 + 12, "a note");
    const envelope = await edited((p) => { p.instruments[0].envelope = [1, 2, 3, 4]; });
    // In the calls that start the first note of the song, SID-Wizard's player derives other registers from these bytes too.
    for (const [register, [, last]] of envelope) if (register !== 5 && register !== 6 && last < 4) envelope.delete(register);
    within(envelope, [5, 6], 0, 281, "an envelope");
    // The second entry plays the calls 96 to 191.
    within(await edited((_p, order) => { order[1].transpose = 3; order[2].transpose = 0; }), [0, 1], 96, 192 + 12, "a transposition");
  });
}
