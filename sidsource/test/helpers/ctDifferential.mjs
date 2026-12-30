// Differential helpers for CheeseCutter: the player inside a .ct file is run as a PSID and compared with the compiled score.
import { CHEESECUTTER_FRAME_CALL, loadCheeseCutter } from "../../src/verify/native/adapters/cheesecutter.ts";
import { psidFromImage } from "./psidFromImage.mjs";

/**
 * PSID that plays one subtune (0-based) of a .ct song with the player stored in it, as the native adapter prepares it.
 * The PSID calls the player once per video frame, also for a song with a multiplier above 1.
 */
export function psidFromCt(bytes, subtune = 0) {
  const project = loadCheeseCutter(bytes);
  if (project.reason) throw new Error(`${project.reason}: ${project.message}`);
  const { image } = project.subtunes[subtune];
  // The image ends behind the chord tables, the last tables of the player (pointers 30 and 32 at $0FA0), which leaves
  // libsidplayfp room for its driver.
  const memory = image.memory[0].data, pointer = (i) => memory[0xfa0 + i * 2] | (memory[0xfa1 + i * 2] << 8);
  const end = Math.max(pointer(32) + 32, pointer(30) + 128) + 16;
  return psidFromImage("ct", { ...image, playAddress: CHEESECUTTER_FRAME_CALL }, Math.min(end, 0xd000));
}
