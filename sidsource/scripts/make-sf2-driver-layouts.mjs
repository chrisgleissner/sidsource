// Writes data/sidfactory2-drivers.json: the layout of every driver build in a SID Factory II checkout, which the decoder
// of packed tunes needs. The file holds addresses, sizes and a hash of each driver, and no code.
//
//   npm run build && node scripts/make-sf2-driver-layouts.mjs <checkout> [<folder of older drivers and songs>...]
//
// The older builds are the .prg and .sf2 blobs of the history of github.com/Chordian/sidfactory2.
import fs from "node:fs";
import path from "node:path";
import { driverLayout } from "../dist/interchange/packed/sidFactoryLayout.js";

const root = path.join(process.argv[2] ?? process.env.SIDSOURCE_SF2_DIR ?? "", "SIDFactoryII");
const list = (folder, extension) => fs.readdirSync(path.join(root, folder), { recursive: true }).filter((f) => f.endsWith(extension)).sort().map((f) => path.join(root, folder, f));
const layouts = new Map();
// The drivers of the editor first, then the older builds that the example songs carry. NP20 is not one of drivers 11 to 16.
const older = process.argv.slice(3).flatMap((folder) => fs.readdirSync(folder).sort().map((f) => path.join(folder, f)));
for (const file of [...list("drivers", ".prg"), ...list("music", ".sf2"), ...older]) {
  let layout;
  try { layout = driverLayout(fs.readFileSync(file)); } catch (error) {
    // The history also holds programs that are not drivers.
    if (older.includes(file)) continue;
    throw error;
  }
  if (layout.version[0] >= 11 && layout.version[0] <= 16 && !layouts.has(layout.sha256)) layouts.set(layout.sha256, layout);
}
fs.writeFileSync(new URL("../data/sidfactory2-drivers.json", import.meta.url), `[\n${[...layouts.values()].map((l) => JSON.stringify(l)).join(",\n")}\n]\n`);
console.log(`${layouts.size} driver builds`);
