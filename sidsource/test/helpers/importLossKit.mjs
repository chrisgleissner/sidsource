// The guard against silent import losses: a project with one feature changed, played by its editor's player and imported.
// When the player plays the change differently, the imported score has to differ too, or a loss has to name it.
import assert from "node:assert/strict";
import { captureExecution } from "../../src/verify/native/execution.ts";
import { goatTrackerAdapter } from "../../src/verify/native/adapters/goattracker.ts";
import { sidWizardAdapter } from "../../src/verify/native/adapters/sidwizard.ts";
import { loadCheeseCutter } from "../../src/verify/native/adapters/cheesecutter.ts";
import { loadSf2 } from "../../src/verify/native/adapters/sf2.ts";
import { importGoatTracker } from "../../src/interchange/goattrackerImport.ts";
import { importSwm } from "../../src/interchange/swmImport.ts";
import { importCheeseCutter } from "../../src/interchange/cheesecutterImport.ts";
import { importSf2 } from "../../src/interchange/sf2Import.ts";
import { toolPath } from "./differentialTools.mjs";
import { compileScoreToSid, irOf } from "./trackerDifferential.mjs";

const env = () => ({ PATH: process.env.PATH, GT2RELOC: toolPath("GT2RELOC"), GTULTRA_RELOC: toolPath("GTULTRA_RELOC"), SIDSOURCE_SIDWIZARD_DIR: toolPath("SIDSOURCE_SIDWIZARD_DIR") });

export const PLAYERS = {
  goattracker: { load: (bytes) => goatTrackerAdapter.load(bytes, { env: env() }), import: importGoatTracker },
  sidwizard: { load: (bytes) => sidWizardAdapter.load(bytes, { env: env() }), import: importSwm },
  cheesecutter: { load: (bytes) => loadCheeseCutter(bytes), import: importCheeseCutter },
  sf2: { load: (bytes) => loadSf2(bytes), import: importSf2 },
};

/** The 25 registers after each call of the first subtune, and how the machine runs it. */
export async function played(format, bytes, calls) {
  const project = await PLAYERS[format].load(bytes);
  assert.equal(project.reason, undefined, project.message);
  const { image } = project.subtunes[0];
  const run = captureExecution(image, { maxCalls: calls });
  const state = new Uint8Array(128), states = [];
  for (let call = 0; call <= calls; call++) {
    const at = call <= run.calls ? call : run.loop ? run.loop.start + ((call - run.loop.start) % run.loop.period) : -1;
    if (at < 0) break;
    for (let i = run.first[at]; i < run.first[at + 1]; i++) state[run.sid[i] * 32 + run.register[i]] = run.value[i];
    states.push(Array.from(state.subarray(0, 25)));
  }
  return { states, machine: `${image.cyclesPerCall} ${image.sidModels?.join()}` };
}

export function imported(format, bytes) {
  const result = PLAYERS[format].import(bytes);
  return { yaml: result.yaml, score: result.yaml.replace(/^#.*\n/gm, ""), losses: result.report.losses.map((l) => (typeof l === "string" ? l : `${l.code} ${l.message}`)) };
}

/** Fails when the player plays `variant` unlike `base` and the import of `variant` neither differs nor names a new loss. */
export async function assertNotSilent(format, base, variant, calls = 200) {
  const [a, b] = [await played(format, base, calls), await played(format, variant, calls)];
  assert.ok(a.machine !== b.machine || JSON.stringify(a.states) !== JSON.stringify(b.states), "the player plays the change no differently");
  const [x, y] = [imported(format, base), imported(format, variant)];
  assert.ok(x.score !== y.score || y.losses.some((l) => !x.losses.includes(l)), "the import is the same and names no loss");
}

/**
 * Fails when the compiled import does not write what the player writes. `registers` are offsets 0..24; `from` and `to`
 * are calls of the player. The score may start some calls earlier or later than the player.
 */
export async function assertPlaysAlike(format, bytes, { registers, from = 8, to = 120, mask = {}, shift = 16 }) {
  const { states } = await played(format, bytes, to + shift);
  const ir = await irOf(compileScoreToSid(imported(format, bytes).yaml), Math.ceil((to + shift) / 50) + 1);
  const score = ir.calls.map((c) => c.sids[0].regs);
  let best;
  for (let s = -shift; s <= shift; s++) {
    const wrong = [];
    for (let call = from; call < to; call++) for (const r of registers) {
      const want = states[call][r] & (mask[r] ?? 0xff), got = (score[call + s]?.[r] ?? -1) & (mask[r] ?? 0xff);
      if (want !== got) wrong.push(`call ${call} register ${r}: player ${want}, score ${got}`);
    }
    if (!best || wrong.length < best.length) best = wrong;
  }
  assert.deepEqual(best.slice(0, 6), [], `${best.length} values differ`);
}
