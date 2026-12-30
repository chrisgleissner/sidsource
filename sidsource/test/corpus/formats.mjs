// The four formats: the encoder of the tests, the native player, the project reader and what each of them needs.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { goatTrackerAdapter } from "../../src/verify/native/adapters/goattracker.ts";
import { sidWizardAdapter } from "../../src/verify/native/adapters/sidwizard.ts";
import { loadCheeseCutter } from "../../src/verify/native/adapters/cheesecutter.ts";
import { loadSf2 } from "../../src/verify/native/adapters/sf2.ts";
import { toolPath } from "../helpers/differentialTools.mjs";
import { encodeGoatTracker } from "./encoders/gt.mjs";
import { encodeSidWizard } from "./encoders/swm.mjs";
import { ctPlayer, encodeCheeseCutter } from "./encoders/ct.mjs";
import { encodeSf2, sf2Available } from "./encoders/sf2.mjs";

const has64tass = () => { try { execFileSync("64tass", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } };

/** The environment that names the third-party tools of the native adapters. */
export const toolEnv = () => ({
  PATH: process.env.PATH,
  GT2RELOC: toolPath("GT2RELOC"),
  SIDSOURCE_SIDWIZARD_DIR: toolPath("SIDSOURCE_SIDWIZARD_DIR"),
});

export const FORMATS = {
  goattracker: {
    extension: "sng", variable: "GT2RELOC",
    encode: encodeGoatTracker,
    /** Encoding needs no tool; the native player needs gt2reloc. */
    encodes: () => true,
    plays: () => fs.existsSync(toolPath("GT2RELOC")),
    load: (bytes) => goatTrackerAdapter.load(bytes, { env: toolEnv() }),
  },
  sidwizard: {
    extension: "swm", variable: "SIDSOURCE_SIDWIZARD_DIR",
    encode: encodeSidWizard,
    encodes: () => true,
    plays: () => fs.existsSync(path.join(toolPath("SIDSOURCE_SIDWIZARD_DIR"), "native/sources/exporter.asm")) && has64tass(),
    load: (bytes) => sidWizardAdapter.load(bytes, { env: toolEnv() }),
  },
  cheesecutter: {
    extension: "ct", variable: "SIDSOURCE_CHEESECUTTER_DIR",
    encode: encodeCheeseCutter,
    encodes: () => Boolean(ctPlayer()),
    plays: () => Boolean(ctPlayer()),
    load: (bytes) => loadCheeseCutter(bytes),
  },
  sf2: {
    extension: "sf2", variable: "SIDSOURCE_SF2_DIR",
    encode: encodeSf2,
    encodes: sf2Available,
    plays: sf2Available,
    load: (bytes) => loadSf2(bytes),
  },
};
export const FORMAT_IDS = Object.keys(FORMATS);
