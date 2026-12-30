// Opens tracker files and MIDI and writes them again, with the converters of the package. Loaded by the compiler
// worker at the first file.
import { convert } from "../../sidsource/dist/interchange/convert.js";
import { lossLines } from "../../sidsource/dist/interchange/lossLines.js";

/** The lines of the converter without their column of labels: what was lost comes first, then what is approximate. */
const plain = (losses) => lossLines(losses).map((line) => {
  const [, severity, text] = /^\s*(\S+)\s+(.*)$/.exec(line);
  return { severity, text };
});

export async function importSong(bytes, name, from) {
  const result = await convert(bytes, { from, to: "sidsource", inputName: name });
  return { source: result.score, losses: plain(result.losses) };
}

export async function exportSong(source, to) {
  const result = await convert(new TextEncoder().encode(source), { from: "sidsource", to });
  return { bytes: Uint8Array.from(result.output), losses: plain(result.losses) };
}
