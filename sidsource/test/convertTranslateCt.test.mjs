// CheeseCutter and the translated tracker project (doc/design/tracker-project.md): what the translation does for the
// player of CheeseCutter (src/c64/player_v4.acme) and for a song that comes from it. The expected values follow that
// player: it names a pitch in every wave step, reads the delay of a step from the step after it, does not add in the first
// call of a filter sweep, ends an effect with command 8 and takes one attack and decay for every hard restart from row 0
// of the command table.
import test from "#test/runner";
import assert from "node:assert/strict";
import { TARGET_CAPABILITIES as CAPS } from "../src/interchange/project/capabilities.ts";
import { projectProblems } from "../src/interchange/project/model.ts";
import { readCheeseCutterProject, writeCheeseCutterProject } from "../src/interchange/project/cheesecutter.ts";
import { readGoatTrackerProject } from "../src/interchange/project/goattracker.ts";
import { translateProject } from "../src/interchange/project/translate/index.ts";
import { TranslationLog } from "../src/interchange/project/translate/log.ts";
import { readProgram, translateSweep, translateWave } from "../src/interchange/project/translate/tables.ts";
import { corpus } from "./corpus/build.mjs";
import { FORMATS } from "./corpus/formats.mjs";
import { convertProject, verifyProject } from "./corpus/convert.mjs";
import { play } from "./corpus/check.mjs";
import { ctFile, rowsToSequence, ctInflated, orderList, structureSong } from "./helpers/ctFixtures.mjs";
import { onCtPlayer } from "./helpers/playerNotes.mjs";
import { ctPlayer } from "./corpus/encoders/ct.mjs";
import { skipUnless } from "./helpers/differentialTools.mjs";

const CT = CAPS.cheesecutter, GT = CAPS.goattracker;
const song = (format, id) => corpus([format]).find((c) => c.id === id);
const hasCt = FORMATS.cheesecutter.plays();
const noCt = skipUnless(["SIDSOURCE_CHEESECUTTER_DIR"], hasCt, "the CheeseCutter sources or 64tass not found");

test("wave steps for CheeseCutter: one row for each call with its pitch, nothing below the note", () => {
  const log = new TranslationLog();
  // Three calls of the note, then one of an octave below it.
  const out = translateWave({ steps: [{ kind: "wave", wait: 0, control: 0x81, pitch: { rel: 0 }, hold: 2 }, { kind: "wave", wait: 0, control: 0x41, pitch: { rel: -12 } }] },
    CT, { element: "i", speed: 1, transpose: 0, control: 9, log });
  assert.equal(out.shift, 12);
  assert.deepEqual(out.steps, [
    { kind: "wave", wait: 0, control: 0x81, pitch: { rel: 12 } },
    { kind: "wave", wait: 0, control: null, pitch: { rel: 12 } },
    { kind: "wave", wait: 0, control: null, pitch: { rel: 12 } },
    { kind: "wave", wait: 0, control: 0x41, pitch: { rel: 0 } },
  ]);
  // A wait without a change repeats the pitch before it: it cannot keep "the pitch there is".
  const waits = translateWave({ steps: [{ kind: "wave", wait: 0, control: 0x41, pitch: { abs: 60 } }, { kind: "wave", wait: 1, control: null, pitch: "hold" }] },
    CT, { element: "i", speed: 1, transpose: 0, control: 9, log });
  assert.ok(waits.steps.every((s) => typeof s.pitch === "object" && s.pitch.abs === 60), JSON.stringify(waits.steps));
});

// GoatTracker reads a cutoff step that follows a parameter step in the same call, and one step of CheeseCutter holds both.
test("a filter sweep for CheeseCutter writes the value of the first addition, because that call does not add", () => {
  const log = new TranslationLog();
  // Cutoff $40, then ten times one step of $D416 upwards: 16 in the unit of the model.
  const out = translateSweep({ steps: [{ kind: "filter", mode: 0x10, resonance: 8, route: 1, calls: 1 }, { kind: "filter", set: 0x400, calls: 1 }, { kind: "filter", add: 16, calls: 10 }] },
    GT, CT, { element: "i", kind: "filter", route: 1, log });
  assert.deepEqual(out.steps.map((s) => [s.set, s.add, s.calls, s.delay, s.mode]), [
    [0x400, 0, 1, 1, 0x10],
    [0x410, 16, 10, 1, undefined],
  ]);
  assert.deepEqual(log.classified(), []);
});

test("GoatTracker to CheeseCutter: command 8 ends a slide, and one attack and decay serve every hard restart", () => {
  const source = readGoatTrackerProject(song("goattracker", "envelopes/hard-restart").bytes);
  const pattern = source.patterns[0];
  pattern.rows[0].commands = [{ kind: "slide", direction: "up", rate: { unit: "register", value: 64 }, lasts: "row" }];
  const { project } = translateProject(source, CT);
  assert.deepEqual(projectProblems(project), []);
  const rows = project.patterns.find((p) => p.id === 0).rows;
  assert.equal(rows[0].commands[0].kind, "slide");
  assert.deepEqual(rows[1].commands, [{ kind: "stop" }]);
  assert.deepEqual(rows[2].commands, []);
  // GoatTracker restarts with AD $0F and SR $00.
  const [first] = project.tables.find((t) => t.kind === "command").entries;
  assert.equal(first.command.rate.value, 0x0f00);
});

test("the CheeseCutter reader and writer keep command 8", { skip: noCt }, () => {
  const source = readGoatTrackerProject(song("goattracker", "envelopes/hard-restart").bytes);
  source.patterns[0].rows[0].commands = [{ kind: "slide", direction: "up", rate: { unit: "register", value: 64 }, lasts: "row" }];
  const { project } = translateProject(source, CT);
  const { bytes } = writeCheeseCutterProject(project, { driver: ctPlayer() });
  const rows = readCheeseCutterProject(bytes).patterns.find((p) => p.id === 0).rows;
  assert.deepEqual(rows[1].commands.map((c) => c.kind), ["stop"]);
});

// A jump to itself is how a table stops and holds: there is no step to loop to.
test("a table that jumps to itself ends instead of looping past its last step", () => {
  const table = { id: 0, kind: "pulse", entries: [{ kind: "pulse", set: 0x800, calls: 1 }, { kind: "jump", jump: 1 }] };
  const program = readProgram(table, 0);
  assert.deepEqual(program, { steps: [table.entries[0]] });
  assert.doesNotThrow(() => translateSweep(program, GT, CT, { element: "i", kind: "pulse", route: 1, log: new TranslationLog() }));
});

// Chord 1 begins at row 4 by the end marks, and the index table of this file holds 0 for it. The native player plays the
// chord at row 0, C-2 E-2 G-2; the chord at row 4 would hold the octave above.
test("the CheeseCutter player and the reader take the start of a chord from the index table", { skip: noCt }, async () => {
  const file = ctInflated({
    sequences: { 1: rowsToSequence([{ note: 36, inst: 0, cmd: 0x81 }, { note: 0 }, { note: 0 }, { note: 0 }]) },
    orders: [orderList([[0, 1]], 0), orderList([[0, 1]], 0), orderList([[0, 1]], 0)],
    instruments: { 0: [0x08, 0xa5, 0x80, 0x41, 0, 0, 0, 0] }, wave: [[0x00, 0x41], [0x7e, 0x00]],
    chord: [0, 4, 7, 0x80, 12, 0x80], chordIndex: [0, 0], speed: 5,
  });
  const source = readCheeseCutterProject(Buffer.from(ctFile(file)));
  const [command] = source.patterns.flatMap((p) => p.rows.flatMap((r) => r.commands));
  assert.equal(command.ref.position, 0);
  const states = await onCtPlayer(source, 30);
  const sounding = states.map((s) => s[0] | (s[1] << 8)).slice(8, 26);
  assert.equal(new Set(sounding).size, 3, sounding.join(" "));
  assert.ok(Math.max(...sounding) < 2 * Math.min(...sounding), sounding.join(" "));
});

// The fixture plays rows of speed 5, which is 6 calls, until a command $F3 sets 4. Its bass holds C-2 for 6 rows before
// the first other note: 36 calls.
test("CheeseCutter to GoatTracker keeps the row length before a speed change", { skip: skipUnless(["GT2RELOC"], FORMATS.goattracker.plays(), "the GoatTracker player is needed") }, async () => {
  const result = await convertProject(Buffer.from(ctFile(structureSong())), "cheesecutter", "goattracker", 1);
  const { states } = await play("goattracker", result.output, 80);
  const bass = states.map((s) => s[7] | (s[8] << 8));
  const runs = [];
  for (const value of bass) {
    if (runs.length && runs.at(-1)[0] === value) runs.at(-1)[1]++;
    else runs.push([value, 1]);
  }
  assert.equal(runs.find(([value]) => value)[1], 36);
});

// What the players of both editors play: songs of the corpus that the conversion keeps in every call.
const SAMPLE = {
  // A speed command that changes nothing, the start of a filter program, a pulse width between two steps of 16, and the
  // swing of a vibrato whose player skips the call that reads a row.
  "goattracker>cheesecutter": ["notes/tie", "notes/repeated", "pitch/arpeggio-up", "boundaries/pattern-rows-1", "filters/route-voice-1", "pulse/set-wide", "pitch/vibrato-command"],
  "sidwizard>cheesecutter": ["notes/tie"],
  // An envelope command of CheeseCutter sets both registers: the row holds the one that changes.
  "cheesecutter>goattracker": ["notes/tie", "notes/legato", "envelopes/sustain-release-command", "envelopes/attack-decay-command"],
  "cheesecutter>sidwizard": ["notes/tie", "envelopes/sustain-release-command"],
};
const needs = { goattracker: "GT2RELOC", sidwizard: "SIDSOURCE_SIDWIZARD_DIR", cheesecutter: "SIDSOURCE_CHEESECUTTER_DIR" };
for (const [pair, ids] of Object.entries(SAMPLE)) {
  const [from, to] = pair.split(">");
  const skip = skipUnless([needs[from], needs[to]], FORMATS[from].plays() && FORMATS[to].plays(), "the players of both editors are needed");
  test(`${from} to ${to}: converted through the project, and the editors' players play the same`, { skip, timeout: 600_000 }, async () => {
    for (const id of ids) {
      const source = song(from, id);
      const result = await convertProject(source.bytes, from, to, 1);
      assert.ok(result.chain.includes("project"), `${id}: ${result.notices}`);
      const report = await verifyProject(source.bytes, from, result, to);
      assert.equal(report.guarantees.musical.status, "PASS", `${id}: ${JSON.stringify(report.guarantees.musical.firstDivergence)}`);
    }
  });
}
