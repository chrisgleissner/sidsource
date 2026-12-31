// Converts a corpus project with SIDWave and verifies the result with the native players. Only here do the converter and
// its exporters take part; the source bytes always come from the encoders of the tests.
import fs from "node:fs";
import path from "node:path";
import { convert } from "../../src/interchange/convert.ts";
import { classifyError } from "../../src/cliCore.ts";
import { verifyConversion } from "../../src/verify/native/verifyConversion.ts";
import { callWrites, captureExecution } from "../../src/verify/native/execution.ts";
import { toolPath } from "../helpers/differentialTools.mjs";
import { FORMATS, toolEnv } from "./formats.mjs";
import { ctPlayer } from "./encoders/ct.mjs";

/** The player that a CheeseCutter or SID Factory II output embeds. */
function driver(target, sids) {
  if (target === "cheesecutter") return ctPlayer();
  if (target !== "sf2") return undefined;
  const name = sids > 1 ? "sf2driver11_05_2sid.prg" : "sf2driver11_05.prg";
  return fs.readFileSync(path.join(toolPath("SIDSOURCE_SF2_DIR"), "SIDFactoryII/drivers", name));
}

/** `{ output, losses }`, or `{ error }` with the category of the error; `internal` is a defect of SIDWave. */
export async function convertProject(bytes, source, target, sids = 1) {
  try {
    // A conversion to the same format keeps the player of the source; another player would be a changed project.
    const bytesOfDriver = source === target ? undefined : driver(target, sids);
    const result = await convert(bytes, { from: source, to: target, inputName: `song.${FORMATS[source].extension}`, ...(bytesOfDriver ? { driver: bytesOfDriver } : {}) });
    return { output: Buffer.from(result.output), losses: result.losses, chain: result.chain, notices: result.notices };
  } catch (error) {
    const { category, message } = classifyError(error);
    return { error: { category, message: message.replace(/\/[^\s'"]*\//g, "").slice(0, 200) } };
  }
}

export function verifyProject(bytes, source, converted, target, options = {}) {
  return verifyConversion(
    { bytes, format: source, name: `song.${FORMATS[source].extension}` },
    { bytes: converted.output, format: target, name: `output.${FORMATS[target].extension}` },
    { env: toolEnv(), losses: converted.losses, limitCalls: 20_000, timeLimitMs: 120_000, ...options },
  );
}

const registerClass = (register, expected, observed) => {
  if (register >= 21) return ["cutoff", "cutoff", "resonance/route", "mode/volume"][register - 21];
  const at = register % 7;
  if (at === 4) return ((expected ?? 0) ^ (observed ?? 0)) & 1 || expected === undefined ? "gate" : "waveform";
  return ["frequency", "frequency", "pulse", "pulse", "", "attack/decay", "sustain/release"][at];
};

/** The value of a SID register at the end of every call up to `calls`; a wider register includes its high byte. */
function history(run, sid, register, calls) {
  const voiceRegister = register < 21 ? register % 7 : -1;
  const state = new Uint8Array(25);
  const values = [];
  for (let call = 0; call <= calls; call++) {
    const { from, to } = callWrites(run, call);
    for (let i = from; i < to; i++) if (run.sid[i] === sid) state[run.register[i]] = run.value[i];
    if (voiceRegister === 0 || voiceRegister === 2) values.push(state[register] | (state[register + 1] << 8));
    else if (register === 22) values.push((state[21] & 7) | (state[22] << 3));
    else values.push(state[register]);
  }
  return values;
}

/**
 * Whether a value divergence is the same change at another call: the number of calls the output is late (negative:
 * early), or nothing when the other side does not make that change within 32 calls.
 */
async function callShift(bytes, source, converted, target, at, alignment) {
  const sides = [];
  for (const [format, data] of [[source, bytes], [target, converted.output]]) {
    const loaded = await FORMATS[format].load(data);
    const subtune = loaded.subtunes?.[at.subtune - 1];
    if (!subtune) return undefined;
    const run = subtune.image ? captureExecution(subtune.image, { maxCalls: at.call + Math.abs(alignment) + 40 }) : subtune.execution;
    sides.push(history(run, (at.sid ?? 1) - 1, at.register, at.call + alignment * sides.length + 32));
  }
  const [a, b] = sides;
  const mask = at.register < 21 && at.register % 7 === 4 ? (((at.expected ^ at.observed) & 1) ? 1 : 0xfe) : 0xffff;
  const changes = (values, call) => call > 0 && call < values.length && (values[call] & mask) !== (values[call - 1] & mask);
  const find = (from, call, to, other) => {
    if (!changes(from, call)) return undefined;
    for (let d = 1; d <= 32; d++) for (const s of [d, -d]) if (changes(to, other + s) && (to[other + s] & mask) === (from[call] & mask)) return s;
    return undefined;
  };
  const late = find(a, at.call, b, at.call + alignment);
  if (late !== undefined) return late;
  const early = find(b, at.call + alignment, a, at.call);
  return early === undefined ? undefined : -early;
}

const elementKind = (id) => id.replace(/\$?\b[0-9A-F]*\d[0-9A-F]*\b/g, "#").replace(/#(\.#)+/g, "#");

/** Source elements that are not kept, by kind: how many of each classification, and reachable additions. */
function failingElements(report) {
  const kinds = {};
  const count = (element, classification) => {
    const key = `${elementKind(element)}: ${classification}`;
    kinds[key] = (kinds[key] ?? 0) + 1;
  };
  for (const e of report.explain?.features ?? []) {
    if (["EXPANDED", "APPROXIMATE", "UNSUPPORTED"].includes(e.classification)) count(e.element, e.classification);
  }
  for (const d of report.guarantees.project.differences ?? []) if (d.classification === "added" && d.reachable) count(d.element, "added");
  return kinds;
}

/**
 * One measurement of the baseline: the statuses of `project`, `musical` and `register` for one conversion, the first
 * divergence of `musical` and the elements that fail `project`.
 */
export async function measure(bytes, source, target, sids) {
  const converted = await convertProject(bytes, source, target, sids);
  if (converted.error) return { refused: converted.error };
  try {
    const report = await verifyProject(bytes, source, converted, target, { explain: true });
    const { project, musical, register } = report.guarantees;
    let divergence;
    const first = musical.firstDivergence;
    if (first) {
      const alignment = report.subtunes[first.subtune - 1]?.alignment ?? 0;
      const { subtune, call, sid, voice, expected, observed, kind } = first;
      divergence = { subtune, call, alignment, sid, voice, register: first.register, kind, expected, observed };
      if (first.register !== undefined) divergence.class = registerClass(first.register, expected, observed);
      if (kind === "value") divergence.shift = await callShift(bytes, source, converted, target, first, alignment);
    }
    return {
      project: project.status, musical: musical.status, register: register.status, level: register.level,
      reasons: Object.fromEntries(["project", "musical", "register"].filter((n) => report.guarantees[n].reason).map((n) => [n, report.guarantees[n].reason])),
      ...(divergence ? { divergence } : {}), elements: failingElements(report),
    };
  } catch (error) {
    return { crash: String(error?.stack ?? error).slice(0, 600) };
  }
}
