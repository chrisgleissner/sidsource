import { parseSidwave } from "../../sidwave/dist/sidwave.js";
import { arrangeSidwave, compileSidwaveToPrg, compileSidwaveToSid, planSidwaveSidExport } from "../../sidwave/dist/sidwaveCompiler.js";
import { scoreMap } from "./score-map.js";

export function build(source, { plain = false } = {}) {
  const doc = parseSidwave(source);
  const result = compileSidwaveToPrg(doc);
  let sid;
  if (plain) {
    const plan = planSidwaveSidExport(doc);
    const prg = plan.doc === doc ? result.prg : compileSidwaveToPrg(plan.doc).prg;
    ({ sid } = compileSidwaveToSid(plan.doc, prg, { plan }));
  } else {
    ({ sid } = compileSidwaveToSid(doc, result.prg));
  }
  let map;
  try {
    if (!plain) map = scoreMap(doc, arrangeSidwave(doc));
  } catch {
    map = undefined; // the lit score is a view; the tune plays without it
  }
  const instrument = doc.voices.map((voice) => {
    const first = doc.instruments?.[voice.instrument] ?? voice;
    return { name: voice.name, adsr: first.adsr, waveform: first.waveform };
  });
  return {
    title: doc.song.title,
    prg: Uint8Array.from(result.prg),
    sid: Uint8Array.from(sid),
    duration: result.durationSeconds,
    loops: !doc.end,
    loopSeconds: result.loopTo === undefined ? 0 : result.loopTo / result.framesPerSecond,
    cycles: result.worstCaseCyclesPerCall,
    entry: result.entryAddress,
    sids: doc.sids.length,
    voices: instrument,
    lint: (result.lint ?? []).map((f) => ({ code: f.code, message: f.message })),
    map,
  };
}
