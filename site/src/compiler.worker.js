// Parses and compiles scores and reads SID files with the repository's own compiler, off the page's thread.
import { build } from "./build-score.js";
import { parseSidFile } from "../../sidsource/dist/sidFile.js";

self.onmessage = async ({ data: { id, op, source, bytes, name, format, plain } }) => {
  try {
    let result;
    if (op === "build") result = build(source, { plain });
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
