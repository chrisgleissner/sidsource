// Differential helpers for SID Factory II: the driver inside an .sf2 file is run as a PSID and compared with the compiled score.
import { loadSf2 } from "../../src/verify/native/adapters/sf2.ts";
import { psidFromImage } from "./psidFromImage.mjs";

/** PSID that runs the driver stored in the file for song `song` (0-based), as the native adapter prepares it. */
export function psidFromSf2(bytes, song = 0) {
  const project = loadSf2(bytes);
  if (project.reason) throw new Error(`${project.reason}: ${project.message}`);
  // One past the last byte of the PRG in memory.
  const end = (bytes[0] | (bytes[1] << 8)) + bytes.length - 2;
  return psidFromImage("sf2", project.subtunes[song].image, Math.min(0xd000, Math.max(end, 0x1000) + 16));
}
