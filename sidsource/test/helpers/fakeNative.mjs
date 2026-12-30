// Native adapters that need no third-party player: each file is played by a small routine that the test chooses.
import { image } from "./verifyNativeKit.mjs";

export const INIT = "  lda #15\n  sta $d418\n  lda #$22\n  sta $d405\n  lda #0\n  sta $fb\n  sta $fc\n  rts";

/**
 * A note of four calls in every eight. `high` is the high byte of the frequency, `gate` the control value of the note (sawtooth)
 * and `before` further instructions at the start of a call.
 */
export const note = ({ high = 0x20, gate = 0x21, before = "" } = {}) => `
${before}
  inc $fb
  lda $fb
  and #7
  sta $fb
  lda #0
  sta $d400
  lda #${high}
  sta $d401
  lda $fb
  and #4
  beq off
  lda #${gate}
  sta $d404
  rts
off:
  lda #${gate & 0xfe}
  sta $d404
  rts`;

/**
 * `pick(bytes)` describes the player of a file: `play` (or `plays`, one for each subtune), `init`, and further fields of the
 * machine image and of the subtune.
 */
export function fakeAdapter(format, pick = () => ({})) {
  return {
    format,
    async load(bytes) {
      const { play = note(), subtunes = 1, plays = Array(subtunes).fill(play), init = INIT, startupCalls = 2, failure, ...extra } = pick(bytes);
      if (failure) return failure;
      const list = plays.map((text) => ({ image: image(init, text, extra), startupCalls, restartWindow: () => 0 }));
      return { player: { name: "test player", version: "1", sha256: "0".repeat(64), options: {} }, subtunes: list, assumptions: [] };
    },
  };
}
