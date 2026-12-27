// The reports of the worklet, kept until their moment is heard: the last seconds of each voice by position in the tune,
// and which position was written at which context time.

const SIZE = 1 << 17; // samples, a power of two: more than any output latency and the scopes' window together
export const WINDOW = 4096; // samples of each voice that a picture gets, ending at the position that is heard

export function createHistory() {
  const rings = [0, 1, 2].map(() => new Float32Array(SIZE));
  const blocks = []; // not heard yet, oldest first
  const writes = []; // register frames not heard yet
  let latest;
  let regs = null;
  return {
    add(block) {
      block.voices.forEach((samples, v) => {
        for (let i = 0; i < block.count; i++) rings[v][(block.position + i) % SIZE] = samples[i];
      });
      blocks.push(block);
      writes.push(...block.regs);
      // A hidden page draws nothing: keep only what a picture could still need.
      while (blocks.length > 512) latest = blocks.shift();
      if (writes.length > 1024) writes.splice(0, writes.length - 1024);
    },
    /** What is heard at context time `time`, or nothing before the first sample. */
    at(time, rate) {
      let peak = 0;
      while (blocks.length && blocks[0].time <= time) {
        latest = blocks.shift();
        peak = Math.max(peak, latest.peak);
      }
      if (!latest) return undefined;
      const position = latest.position + Math.max(0, Math.min(latest.count, Math.round((time - latest.time) * rate)));
      const frames = [];
      while (writes.length && writes[0].position <= position) frames.push((regs = writes.shift().regs));
      const voices = rings.map((ring) => {
        const out = new Float32Array(WINDOW);
        for (let i = Math.max(0, WINDOW - position); i < WINDOW; i++) out[i] = ring[(position - WINDOW + i) % SIZE];
        return out;
      });
      return { position, voices, regs, frames, peak: peak || latest.peak };
    },
  };
}
