// Mutation tests of the conversion verifier: one defect is put into an otherwise identical project, or into its captured
// execution, and the checks of doc/conversion-guarantees.md must report it at its place. A check that passes a defect
// does so by a rule of that document, named next to the expectation. The last test prints defect x format x check.
import assert from "node:assert/strict";
import test from "#test/runner";
import { captureExecution } from "../src/verify/native/execution.ts";
import { compareRegister } from "../src/verify/native/compareRegister.ts";
import { compareMusical } from "../src/verify/native/compareMusical.ts";
import { compareBinary, compareProject } from "../src/verify/native/project/compare.ts";
import { FORMATS, LONG_CALLS, ROW_CALLS } from "./helpers/verifyMutationSongs.mjs";
import { run } from "./helpers/verifyNativeKit.mjs";

/** Calls captured and compared: two passes of the song's loop of 17 and 16 rows together, and of the long song up to the effect. */
const SHORT = { maxCalls: 1900, limitCalls: 1800 };
const LONG = { maxCalls: LONG_CALLS + 500, limitCalls: LONG_CALLS + 400 };

/**
 * What each defect must do. `element` is the classification of the one element that `project` reports. `at` is the first
 * divergence of `musical` and of `register` at the level `call`; its call counts from the call of the first note
 * (`note`). `unseen` names the rule by which `musical` passes, and `register` too unless `at` is given.
 */
const DEFECTS = {
  gateOff: { title: "gate-off moved by one call", element: "APPROXIMATE", at: { after: 4, voice: 1, register: 4 } },
  adsr: { title: "one ADSR nibble", element: "APPROXIMATE", at: { after: 0, voice: 1, register: 6 } },
  pulseLow: { title: "lowest pulse-width bit", element: "APPROXIMATE", at: { after: 1, voice: 1, register: 2 }, unseen: "V23" },
  pulseHigh: { title: "high pulse-width bit", element: "APPROXIMATE", at: { after: 1, voice: 1, register: 2 } },
  waveStep: { title: "one wavetable step removed", element: "APPROXIMATE", at: { after: 2, voice: 1, register: 0 } },
  filterRouting: { title: "one filter-routing bit", element: "APPROXIMATE", at: { after: 1, register: 23 } },
  // The loop goes to the pattern behind the one-row pattern, so the second pass is one row early. The players prepare a
  // note up to three calls before it sounds.
  loop: { title: "loop shifted by one row", element: "APPROXIMATE", at: { after: 17 * ROW_CALLS, early: 3, voice: 1 } },
  unused: { title: "unused instrument removed", element: "UNSUPPORTED", unseen: "V15" },
  duplicate: { title: "shared pattern duplicated", element: "EXPANDED", unseen: "V10" },
  late: { title: "effect after 3 minutes", element: "APPROXIMATE", at: { after: LONG_CALLS, voice: 1, register: 6 }, long: true },
};

/** Differences of one format from the common expectation. */
const SPECIAL = {
  // CheeseCutter writes the filter program in the call of the note.
  cheesecutter: { filterRouting: { at: { after: 0, register: 23 } } },
  // In the call before its first note SID-Wizard plays bytes of the instrument header as a wave program, so the changed
  // envelope byte changes a frequency there. `musical` excuses it inside the hard restart window (V21).
  sidwizard: { adsr: { register: { after: -1, voice: 2, register: 7 } } },
};

const rows = [];
const record = (defect, format, check, result) => rows.push({ defect, format, check, result });
const cell = (result, divergence) => (divergence ? `FAIL @${divergence.call}` : result.status === "PASS" && result.level ? `PASS ${result.level}` : result.status);

const matches = (divergence, at, note, label) => {
  assert.ok(divergence, `${label}: no divergence`);
  const call = note + at.after;
  assert.ok(divergence.call >= call - (at.early ?? 0) && divergence.call <= call, `${label}: call ${divergence.call}, expected ${call}`);
  assert.equal(divergence.voice, at.voice, `${label}: voice`);
  assert.equal(divergence.sid, 1, `${label}: SID`);
  if (at.register !== undefined) assert.equal(divergence.register, at.register, `${label}: register`);
};

/** The bytes of the unchanged song and of the song with the defect. */
function files(format, defect, withPlayer) {
  const { spec, bytes, defects } = FORMATS[format];
  const original = spec(DEFECTS[defect].long);
  const changed = structuredClone(original);
  defects[defect](changed);
  return [bytes(original, withPlayer), bytes(changed, withPlayer)];
}

/** `project` and `binary` of the two files; the control compares the original with a copy of itself. */
async function checkFiles(format, defect, withPlayer) {
  const [original, changed] = files(format, defect, withPlayer);
  assert.notDeepEqual(changed, original, "the defect changes the file");
  const source = { format, bytes: original };
  for (const [other, broken] of [[files(format, defect, withPlayer)[0], false], [changed, true]]) {
    const label = `${format} ${defect}${broken ? "" : " control"}`;
    const project = compareProject(source, { format, bytes: other });
    // Converting a file of the same format back is the identity.
    const binary = await compareBinary(source, other, (output) => output);
    if (!broken) {
      assert.deepEqual([project.status, project.differenceCount, binary.status], ["PASS", 0, "PASS"], `${label}: ${project.reason}`);
      continue;
    }
    const element = FORMATS[format].elements[defect];
    assert.equal(project.status, "FAIL", label);
    assert.deepEqual(project.differences.map((d) => [d.element, d.classification]), [[element, DEFECTS[defect].element]], label);
    assert.equal(binary.status, "FAIL", label);
    if (withPlayer) continue;
    record(defect, format, "project", `FAIL ${project.differences[0].element}`);
    record(defect, format, "binary", `FAIL @byte ${binary.firstDifference.offset}`);
  }
}

const pairOf = (reference, candidate) => [{ index: 1, alignment: 0, reference, candidate }];

function compareBoth(pairs, limit, windows) {
  const options = { limitCalls: limit.limitCalls };
  return {
    musical: compareMusical(pairs, { ...options, restartWindows: windows }),
    register: compareRegister(pairs, options),
  };
}

async function load(format, bytes) {
  const project = await FORMATS[format].load(bytes);
  assert.equal(project.reason, undefined, project.message);
  return project.subtunes[0];
}

const capture = (subtune, limit) => {
  const execution = captureExecution(subtune.image, { maxCalls: limit.maxCalls });
  assert.equal(execution.failure, undefined, execution.failure?.message);
  return execution;
};

/** A copy of an execution with other writes. */
const copy = (execution) => ({ ...execution, cycle: execution.cycle.slice(), sid: execution.sid.slice(), register: execution.register.slice(), value: execution.value.slice() });

/** Exchanges the register and value of the writes of two registers in a call; the cycles stay. */
function swapWrites(execution, call, one, two) {
  const out = copy(execution);
  const find = (register) => {
    for (let i = out.first[call]; i < out.first[call + 1]; i++) if (out.sid[i] === 0 && out.register[i] === register) return i;
    assert.fail(`call ${call} does not write register ${register}`);
  };
  const i = find(one), j = find(two);
  for (const column of [out.register, out.value]) [column[i], column[j]] = [column[j], column[i]];
  return out;
}

/** Envelope writes of voice 1 in `envelope`, frequency writes in `frequency`, swapped in the captured execution. */
function checkSwaps(format, reference, envelope, frequency, windows, limit) {
  const control = compareBoth(pairOf(reference, copy(reference)), limit, windows);
  assert.deepEqual([control.musical.status, control.register.status, control.register.level], ["PASS", "PASS", "cycle"]);

  // The order of the envelope writes of a voice counts at every level of `register`; `musical` reads the state at the
  // end of the call (V22).
  const swapped = compareBoth(pairOf(reference, swapWrites(reference, envelope, 5, 6)), limit, windows);
  assert.deepEqual([swapped.musical.status, swapped.register.status, swapped.register.level], ["PASS", "FAIL", "none"]);
  for (const level of ["cycle", "call", "tolerance"]) {
    const d = swapped.register.firstDivergence[level];
    assert.deepEqual([d.call, d.voice, d.register === 5 || d.register === 6], [envelope, 1, true], level);
  }
  record("envelope writes swapped", format, "musical", "PASS (V22)");
  record("envelope writes swapped", format, "register", cell(swapped.register, swapped.register.firstDivergence.call));

  // The order of the two frequency bytes does not count at the level `tolerance` (V30).
  const bytes = compareBoth(pairOf(reference, swapWrites(reference, frequency, 0, 1)), limit, windows);
  assert.deepEqual([bytes.musical.status, bytes.register.status, bytes.register.level], ["PASS", "PASS", "tolerance"]);
  const d = bytes.register.firstDivergence.call;
  assert.deepEqual([d.call, d.voice, d.register === 0 || d.register === 1, d.kind], [frequency, 1, true, "order"]);
  record("frequency writes swapped", format, "musical", "PASS (V22)");
  record("frequency writes swapped", format, "register", `PASS tolerance (V30), call level @${d.call}`);
}

for (const [format, { skip }] of Object.entries(FORMATS)) {
  test(`${format}: project and binary report every file defect at its element, and pass the unchanged file`, async () => {
    for (const defect of Object.keys(DEFECTS)) await checkFiles(format, defect, false);
  });

  const missing = skip();
  test(`${format}: musical and register report every file defect at its place`, { skip: missing }, async () => {
    const originals = new Map();
    for (const [name, common] of Object.entries(DEFECTS)) {
      const defect = { ...common, ...SPECIAL[format]?.[name] };
      const limit = defect.long ? LONG : SHORT;
      const [original, changed] = files(format, name, true);
      // The project checks of the files that run, with the player inside where the format stores it.
      await checkFiles(format, name, true);

      const key = Boolean(defect.long);
      if (!originals.has(key)) {
        // The unchanged project against a second load passes every check.
        const [first, second] = [await load(format, original), await load(format, original.slice())];
        const reference = capture(first, limit);
        const control = compareBoth(pairOf(reference, capture(second, limit)), limit, { reference: first.restartWindow, candidate: second.restartWindow });
        assert.deepEqual([control.musical.status, control.register.status, control.register.level], ["PASS", "PASS", "cycle"]);
        const compared = control.register.subtunes[0].horizon.calls;
        assert.ok(compared >= (defect.long ? LONG_CALLS + 100 : 1000), `${compared} calls compared`);
        originals.set(key, { subtune: first, reference });
      }
      const { subtune, reference } = originals.get(key);
      const note = subtune.startupCalls + 1;
      const other = await load(format, changed);
      const { musical, register } = compareBoth(pairOf(reference, capture(other, limit)), limit, { reference: subtune.restartWindow, candidate: other.restartWindow });

      if (defect.unseen) {
        assert.equal(musical.status, "PASS", `${name}: musical passes by ${defect.unseen}`);
        record(name, format, "musical", `PASS (${defect.unseen})`);
      } else {
        assert.equal(musical.status, "FAIL", name);
        matches(musical.firstDivergence, defect.at, note, `${name} musical`);
        record(name, format, "musical", cell(musical, musical.firstDivergence));
      }
      if (defect.at) {
        assert.deepEqual([register.status, register.level], ["FAIL", "none"], name);
        matches(register.firstDivergence.call, defect.register ?? defect.at, note, `${name} register`);
        record(name, format, "register", cell(register, register.firstDivergence.call));
      } else {
        // Playback does not change. A file that became shorter may move the data of SID-Wizard across a page, which changes cycles only.
        assert.equal(register.status, "PASS", `${name}: register passes by ${defect.unseen}`);
        assert.equal(register.level, format === "sidwizard" ? "call" : "cycle", name);
        record(name, format, "register", `PASS ${register.level} (${defect.unseen})`);
      }
      if (defect.long) assert.ok(register.firstDivergence.call.call > 9000);
    }

    const { subtune, reference } = originals.get(false);
    const note = subtune.startupCalls + 1;
    checkSwaps(format, reference, note, note + 2, { reference: subtune.restartWindow, candidate: subtune.restartWindow }, SHORT);
  });
}

const STA = (value, address) => `lda #${value}\n  sta $${address.toString(16)}`;

test("swapped SID writes are reported without any third-party player", () => {
  // A counter in the envelope bytes and in the low byte of the frequency makes the calls differ, so that no write of
  // them repeats the value the register has (V30) and the state recurs after 16 calls.
  const play = [
    STA(0x41, 0xd404), "inc position", "lda position", "and #15", "sta position", "sta $d405", "sta $d406", "sta $d400", STA(0x34, 0xd401), "rts",
  ].join("\n  ");
  checkSwaps("hand-made", run("  rts", `  ${play}\nposition:\n  .byte 0`), 3, 5, undefined, SHORT);
});

test("one changed sample on the second SID is reported by musical and register", () => {
  // Four samples in each call through the volume register of the second SID, from a table of 16.
  const samples = [1, 9, 3, 12, 5, 14, 7, 2, 11, 4, 13, 6, 15, 8, 10, 1];
  const play = `
  lda #$41
  sta $d404
  ldx position
  ldy #4
next:
  lda samples,x
  sta $d438
  inx
  dey
  bne next
  txa
  and #15
  sta position
  rts
position:
  .byte 0
samples:
  .byte ${samples.join(",")}`;
  const sids = { sidAddresses: [0xd400, 0xd420] };
  const reference = run("  rts", play, sids);
  assert.ok(reference.loop);
  const control = compareBoth(pairOf(reference, run("  rts", play, sids)), SHORT);
  assert.deepEqual([control.musical.status, control.register.status, control.register.level], ["PASS", "PASS", "cycle"]);

  // The second of the four samples of call 3: the volume at the end of the call stays the same (V22).
  const candidate = copy(reference);
  const written = [];
  for (let i = candidate.first[3]; i < candidate.first[4]; i++) if (candidate.sid[i] === 1 && candidate.register[i] === 24) written.push(i);
  assert.equal(written.length, 4);
  const before = candidate.value[written[1]];
  candidate.value[written[1]] = before ^ 1;
  const { musical, register } = compareBoth(pairOf(reference, candidate), SHORT);
  assert.deepEqual([musical.status, register.status, register.level], ["FAIL", "FAIL", "none"]);
  const { call, sid, register: at } = musical.firstDivergence;
  assert.deepEqual([call, sid, at], [3, 2, 24]);
  const d = register.firstDivergence.call;
  assert.deepEqual([d.call, d.sid, d.register, d.expected, d.observed], [3, 2, 24, before, before ^ 1]);
  record("sample on the second SID", "hand-made", "musical", cell(musical, musical.firstDivergence));
  record("sample on the second SID", "hand-made", "register", cell(register, d));
});

test("table of the defects and the checks that report them", () => {
  const checks = ["project", "binary", "musical", "register"];
  const lines = new Map();
  for (const { defect, format, check, result } of rows) {
    const key = `${DEFECTS[defect]?.title ?? defect} | ${format}`;
    if (!lines.has(key)) lines.set(key, {});
    lines.get(key)[check] = result;
  }
  console.log([["defect", "format", ...checks].join(" | "), ...[...lines].map(([key, cells]) => [key, ...checks.map((c) => cells[c] ?? "-")].join(" | "))].join("\n"));
  assert.ok(lines.size > 0);
});
