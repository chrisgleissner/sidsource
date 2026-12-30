// A small picture of a tune: the loudness of each of its three voices over its whole length, from a rendering of each
// voice alone with the SID engine the page plays with.
import { SidAudioEngine } from "libsidplayfp-wasm";

const RATE = 11025;
const COLUMNS = 200;
const COLOURS = ["#ff8597", "#63e2bd", "#93b1ff"];
const LANE = 24;

async function loudness(sid, voice, seconds) {
  const engine = new SidAudioEngine({ sampleRate: RATE, stereo: false });
  await engine.loadSidBuffer(new Uint8Array(sid));
  for (let chip = 0; chip < engine.getInstalledSids(); chip++) {
    for (let v = 0; v < 3; v++) engine.mute(chip, v, chip !== 0 || v !== voice);
  }
  const pcm = await engine.renderSeconds(seconds);
  engine.dispose();
  const size = Math.floor(pcm.length / COLUMNS);
  const window = Math.round(RATE / 50);
  return Array.from({ length: COLUMNS }, (_, column) => {
    let total = 0;
    let count = 0;
    // The spread around each window's mean, so that a resting voice's offset does not count as sound.
    for (let from = column * size; from + window <= (column + 1) * size; from += window, count++) {
      let sum = 0;
      let squares = 0;
      for (let i = from; i < from + window; i++) {
        sum += pcm[i];
        squares += pcm[i] * pcm[i];
      }
      total += Math.sqrt(Math.max(0, squares / window - (sum / window) ** 2));
    }
    return count ? total / count : 0;
  });
}

export async function fingerprint(sid, seconds) {
  const voices = [];
  for (let v = 0; v < 3; v++) voices.push(await loudness(sid, v, seconds));
  const top = Math.max(1, ...voices.flat());
  const lanes = voices.map((columns, v) => {
    const middle = v * LANE + LANE / 2;
    const half = columns.map((level) => Math.max(0.5, Math.sqrt(level / top) * (LANE / 2 - 1)));
    const upper = half.map((h, x) => `${x},${(middle - h).toFixed(1)}`);
    const lower = half.map((h, x) => `${x},${(middle + h).toFixed(1)}`).reverse();
    return `<path fill="${COLOURS[v]}" d="M${upper.join("L")}L${lower.join("L")}Z"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${COLUMNS - 1} ${LANE * 3}" preserveAspectRatio="none">${lanes.join("")}</svg>\n`;
}
