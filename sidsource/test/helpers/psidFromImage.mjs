// Wraps the machine image of a native adapter in a PSID, so that libsidplayfp can run it.
import { writeSidFile } from "../../src/sidFile.ts";

/** Stubs at $0400 switch to RAM only and call init and play; the payload is the image from $0400 up to `end`. */
export function psidFromImage(name, image, end) {
  const memory = new Uint8Array(0x10000);
  for (const range of image.memory) memory.set(range.data, range.address);
  const { initAddress: init, playAddress: play, sidAddresses: sids } = image;
  memory.set([0xa9, image.bankRegister, 0x85, 0x01, 0xa9, image.a ?? 0, 0x4c, init & 255, init >> 8], 0x0400);
  memory.set([0xa9, image.bankRegister, 0x85, 0x01, 0x4c, play & 255, play >> 8], 0x0410);
  // A PSID names a second and a third SID.
  return Buffer.from(writeSidFile({
    magic: "PSID", version: sids.length > 2 ? 4 : sids.length > 1 ? 3 : 2, loadAddress: 0x0400, initAddress: 0x0400, playAddress: 0x0410, songs: 1, startSong: 1, speed: 0,
    name, author: "", released: "", clock: "PAL", ...(sids[1] ? { secondSidAddress: sids[1] } : {}), ...(sids[2] ? { thirdSidAddress: sids[2] } : {}), payload: memory.subarray(0x0400, end),
  }, { strict: false }));
}
