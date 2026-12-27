// Parses and compiles scores and reads SID files with the repository's own compiler, off the page's thread.
import { parseSidwave } from "../../sidwave/dist/sidwave.js";
import { arrangeSidwave, compileSidwaveToPrg, compileSidwaveToSid } from "../../sidwave/dist/sidwaveCompiler.js";
import { parseSidFile } from "../../sidwave/dist/sidFile.js";
import { scoreMap } from "./score-map.js";

function build(source) {
  const doc = parseSidwave(source);
  const result = compileSidwaveToPrg(doc);
  const { sid } = compileSidwaveToSid(doc, result.prg);
  let map;
  try {
    map = scoreMap(doc, arrangeSidwave(doc));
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

self.onmessage = async ({ data: { id, op, source, bytes, name, format } }) => {
  try {
    let result;
    if (op === "build") result = build(source);
    else if (op === "import") {
      const imported = await (await import("./convert.js")).importSong(bytes, name, format);
      result = { ...build(imported.source), source: imported.source, losses: imported.losses };
    } else if (op === "export") result = await (await import("./convert.js")).exportSong(source, format);
    else if (op === "header") {
      const sid = parseSidFile(bytes);
      result = {
        type: sid.magic, version: sid.version, name: sid.name, author: sid.author, released: sid.released,
        songs: sid.songs, startSong: sid.startSong, loadAddress: sid.loadAddress, initAddress: sid.initAddress,
        playAddress: sid.playAddress, clock: sid.clock, model: sid.sidModels[0],
        warnings: sid.warnings,
      };
    }
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    self.postMessage({ id, ok: false, error: { message: error.message, path: error.path } });
  }
};
