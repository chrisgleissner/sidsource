// Runs a project on its editor's own player and compares what it plays with the expectations of a definition, and
// reads it with the project reader of the verifier.
import { captureExecution } from "../../src/verify/native/execution.ts";
import { PROJECT_READERS } from "../../src/verify/native/project/compare.ts";
import { FORMATS } from "./formats.mjs";

const OFFSET = { ctrl: 4, ad: 5, sr: 6 };

/** The value of one quantity of a voice (or of its SID, for filter and volume) from the 25 registers of each chip. */
function value(state, voice, reg) {
  const chip = Math.floor(voice / 3) * 32;
  const at = chip + (voice % 3) * 7;
  switch (reg) {
    case "freq": return state[at] | (state[at + 1] << 8);
    case "pulse": return state[at + 2] | ((state[at + 3] & 15) << 8);
    case "cutoff": return state[chip + 22];
    case "res": return state[chip + 23] >> 4;
    case "route": return state[chip + 23] & 7;
    case "mode": return (state[chip + 24] >> 4) & 7;
    case "volume": return state[chip + 24] & 15;
    default: return state[at + OFFSET[reg]];
  }
}

/** The register state after each call of the first subtune named. */
export async function play(format, bytes, calls, subtune = 0) {
  const project = await FORMATS[format].load(bytes);
  if (project.reason) throw new Error(`${project.reason}: ${project.message}`);
  const image = project.subtunes[subtune]?.image;
  if (!image) throw new Error(`the native player has no subtune ${subtune + 1}`);
  const run = captureExecution(image, { maxCalls: calls });
  if (run.failure && run.failure.reason !== "horizon-limited") throw new Error(`${run.failure.reason}: ${run.failure.message}`);
  const state = new Uint8Array(32 * 4), states = [];
  for (let call = 0; call <= calls; call++) {
    // A recurrent execution ends early; its loop repeats.
    const at = call <= run.calls ? call : run.loop ? run.loop.start + ((call - run.loop.start) % run.loop.period) : -1;
    if (at < 0) break;
    for (let i = run.first[at]; i < run.first[at + 1]; i++) state[run.sid[i] * 32 + run.register[i]] = run.value[i];
    states.push(state.slice());
  }
  return { states, project };
}

export const gateOns = (states, voice) => states.flatMap((s, call) => (call && value(s, voice, "ctrl") & 1 && !(value(states[call - 1], voice, "ctrl") & 1) ? [call] : []));

/** Semitones above C-0 of a frequency register on a PAL machine. */
const semitone = (register) => Math.round(12 * Math.log2((register * 985248) / 16777216 / 440) + 69) - 12;

/** The pitches that a voice of a definition starts, in playing order, over one pass of its order list. */
export function pitches(spec, voice) {
  return spec.voices[voice].flatMap(({ p, t = 0 }) => spec.patterns[p].filter((r) => typeof r.n === "number" && !r.tie).map((r) => r.n + t));
}

/** Failures of the expectations, as texts; empty when the player does what the definition says. */
export function judge(spec, expect, states) {
  const failures = [];
  const lag = 2 * spec.multiplier;
  if (expect.notes !== false) {
    for (let voice = 0; voice < spec.voices.length; voice++) {
      const wanted = pitches(spec, voice);
      if (!wanted.length) continue;
      const ons = gateOns(states, voice).filter((call) => call + lag < states.length);
      const got = ons.slice(0, wanted.length).map((call) => semitone(value(states[call + lag], voice, "freq")));
      const count = Math.min(wanted.length, expect.atLeast ?? 4);
      if (got.length < count || got.some((n, i) => n !== wanted[i])) failures.push(`voice ${voice + 1} plays ${got.slice(0, 12).join(",") || "nothing"}, not ${wanted.slice(0, 12).join(",")}`);
    }
  }
  const changes = (voice, reg) => states.map((s) => value(s, voice, reg)).filter((v, i, all) => i === 0 || v !== all[i - 1]);
  for (const c of expect.has ?? []) {
    const { voice = 0, reg, value: wanted, mask = 0xffff } = c;
    if (!states.some((s) => (value(s, voice, reg) & mask) === wanted)) failures.push(`voice ${voice + 1} never has ${reg} & ${mask} = ${wanted}`);
  }
  for (const { voice = 0, reg, values, mask = 0xffff } of expect.sequence ?? []) {
    let next = 0;
    for (const v of changes(voice, reg)) if ((v & mask) === values[next]) next++;
    if (next < values.length) failures.push(`voice ${voice + 1}: ${reg} does not pass through ${values.join(",")} (stops before ${values[next]})`);
  }
  for (const { voice = 0, reg, up = 0, down = 0 } of expect.moves ?? []) {
    const list = changes(voice, reg);
    const rises = list.filter((v, i) => i && v > list[i - 1]).length, falls = list.filter((v, i) => i && v < list[i - 1]).length;
    if (rises < up || falls < down) failures.push(`voice ${voice + 1}: ${reg} rises ${rises} and falls ${falls} times, expected ${up} and ${down}`);
  }
  for (const { voice = 0, calls } of expect.gaps ?? []) {
    const ons = gateOns(states, voice);
    const got = calls.map((_, i) => ons[i + 1] - ons[i]);
    if (got.some((v, i) => v !== calls[i])) failures.push(`voice ${voice + 1}: notes are ${got.join(",")} calls apart, not ${calls.join(",")}`);
  }
  for (const { voice = 0, count } of expect.gateOns ?? []) {
    const got = gateOns(states, voice).length;
    if (got !== count) failures.push(`voice ${voice + 1} has ${got} note starts, not ${count}`);
  }
  return failures;
}

/** The project reader must explain every byte and report the counts and texts of the definition. */
export function readProject(format, spec, bytes) {
  const project = PROJECT_READERS[format](bytes);
  const failures = [];
  if (project.unexplained.length) failures.push(`unexplained bytes ${JSON.stringify(project.unexplained.slice(0, 3))}`);
  const { subtunes, sids, title, author, instruments } = project.neutral;
  const wanted = (spec.subtunes?.length ?? 0) + 1;
  if (subtunes !== wanted) failures.push(`the reader finds ${subtunes} subtunes, not ${wanted}`);
  if (sids !== spec.sids) failures.push(`the reader finds ${sids} SIDs, not ${spec.sids}`);
  if (title !== undefined && title !== spec.title) failures.push(`the reader reads the title ${JSON.stringify(title)}`);
  if (author !== undefined && author !== spec.author) failures.push(`the reader reads the author ${JSON.stringify(author)}`);
  // SID Factory II names live in auxiliary data that the tests do not write.
  if (format !== "sf2" && !instruments.some((i) => i.name?.toLowerCase() === spec.instruments[0].name.toLowerCase())) failures.push("the reader does not find the name of the first instrument");
  return failures;
}

/** Calls that cover the start of a definition: two patterns at the start tempo. */
export const horizonOf = (spec, expect) => expect.calls ?? 220 * spec.multiplier;
