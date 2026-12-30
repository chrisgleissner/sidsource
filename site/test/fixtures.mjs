// One original song in each format the page opens: the headline song written by the package's own exporters, and the
// hand-built CheeseCutter and SID Factory II songs of the package's tests.
import { readFileSync } from "node:fs";
import { ctFile, smallSong } from "../../sidsource/test/helpers/ctFixtures.mjs";
import { smallSf2 } from "../../sidsource/test/helpers/sf2Fixtures.mjs";
import { convert } from "../../sidsource/dist/interchange/convert.js";
import { LABELS } from "../offered.mjs";
import { HEADLINE } from "../songs.mjs";

export const score = () => readFileSync(new URL(`../../sidsource/data/sound/examples/${HEADLINE.name}.yaml`, import.meta.url));
const exported = async (to) => Buffer.from((await convert(score(), { from: "sidsource", to })).output);
const MAKE = {
  goattracker: () => exported("goattracker"),
  // The headline song has more instruments than SID-Wizard holds: the hand-built module of the package's tests.
  sidwizard: async () => readFileSync(new URL("../../sidsource/test/fixtures/sidwizard/hand-built.swm", import.meta.url)),
  midi: () => exported("midi"),
  cheesecutter: async () => ctFile(smallSong()),
  sf2: async () => Buffer.from(smallSf2()),
};

/** The file of a format and the score the converter makes of it in Node.js. */
export async function fixture(format) {
  const name = `song${LABELS[format].extension}`;
  const bytes = await MAKE[format]();
  const result = await convert(Uint8Array.from(bytes), { from: format, to: "sidsource", inputName: name });
  return { name, bytes, score: result.score };
}
