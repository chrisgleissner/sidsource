// What a player itself plays, as notes: for a source whose imported score does not hold its times, so that it cannot be
// the reference of a note comparison. A note starts where the gate opens or, with the gate open, the nearest semitone
// changes; it ends where the gate closes or the next note starts. Both sides are PAL at one call per frame.
import { compareHits, onsetTolerance } from "../../src/interchange/convertMetrics.ts";
import { readCheeseCutterProject, writeCheeseCutterProject } from "../../src/interchange/project/cheesecutter.ts";
import { play } from "../corpus/check.mjs";
import { FORMATS } from "../corpus/formats.mjs";
import { ctPlayer } from "../corpus/encoders/ct.mjs";

const SECONDS_PER_CALL = 1 / 50.125;
const CALLS = 1500;

export const playersFor = (target) => FORMATS.cheesecutter.plays() && FORMATS[target].plays();

/** The register states of a CheeseCutter project on the pinned player: its data is written into that player. */
export async function onCtPlayer(project, calls) {
  const without = { ...project, extras: project.extras.filter((e) => e.kind !== "player") };
  return (await play("cheesecutter", writeCheeseCutterProject(without, { driver: ctPlayer() }).bytes, calls)).states;
}

function notes(states) {
  const hits = [];
  for (let voice = 0; voice < 3; voice++) {
    let open;
    const close = (call) => { if (open) hits.push({ ...open, end: call * SECONDS_PER_CALL }); open = undefined; };
    states.forEach((s, call) => {
      const frequency = s[voice * 7] | (s[voice * 7 + 1] << 8), gated = s[voice * 7 + 4] & 1 && !(s[voice * 7 + 4] & 8) && frequency;
      const pitch = gated ? Math.round(12 * Math.log2(frequency)) : undefined;
      if (open && open.pitch !== pitch) close(call);
      if (!open && pitch !== undefined) open = { time: call * SECONDS_PER_CALL, pitch, voice };
    });
    close(states.length);
  }
  // Players start their first note after a different number of calls.
  const start = Math.min(...hits.map((h) => h.time));
  return hits.map((h) => ({ ...h, time: h.time - start, end: h.end - start })).sort((a, b) => a.time - b.time);
}

export async function nativeAgreement(sourceBytes, outputBytes, target) {
  const reference = notes(await onCtPlayer(readCheeseCutterProject(sourceBytes), CALLS));
  const output = notes((await play(target, outputBytes, CALLS)).states);
  return { available: true, ...compareHits(reference, output, onsetTolerance(reference, 4 * SECONDS_PER_CALL)) };
}
