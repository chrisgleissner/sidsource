// Plays the chunks of the render worker and reports to the page what it has written into the output, stamped with the
// context time of its first sample: the samples of each voice, the SID registers and the peak. The page holds these
// reports until the moment they are heard, which the output device's latency puts later than they are written.
const REPORT_EVERY = 512;

class SidPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunks = [];
    this.solo = -1;
    this.id = 0;
    this.reset(0);
    this.port.onmessage = ({ data }) => {
      if (data.type === "port") {
        this.source = data.port;
        this.source.onmessage = (event) => this.receive(event.data);
      } else if (data.type === "solo") this.solo = data.voice;
      else if (data.type === "clear") {
        this.id = data.id;
        this.chunks = [];
        this.reset(0);
      }
    };
  }

  reset(offset) {
    this.offset = offset;
    this.played = 0;
    this.at = 0;
    this.ending = false;
    this.lastRegs = null;
    this.block = null;
  }

  receive(data) {
    if (data.id !== this.id) return;
    if (data.type === "begin") this.reset(data.offset);
    else if (data.type === "chunk") this.chunks.push(data);
    else if (data.type === "cut") this.cut(data.at);
    else if (data.type === "end") this.ending = true;
  }

  /** Drops what waits from position `at` on: something else is heard from there. */
  cut(at) {
    let start = this.offset + this.played - this.at;
    this.chunks = this.chunks.filter((chunk) => {
      const keep = start < at;
      start += chunk.frames;
      if (keep && start > at) chunk.frames -= start - at;
      return keep;
    });
  }

  report() {
    const block = this.block;
    if (!block) return;
    this.block = null;
    this.port.postMessage({ type: "state", id: this.id, ...block }, block.voices.map((v) => v.buffer));
    this.source?.postMessage({ played: this.played });
  }

  /** A report covers samples without a gap, so that its time and position stay true for every one of them. */
  open(time) {
    return (this.block ??= {
      time, position: this.offset + this.played, count: 0, peak: 0, regs: [],
      voices: [0, 1, 2].map(() => new Float32Array(REPORT_EVERY)),
    });
  }

  process(_inputs, outputs) {
    const [left, right = left] = outputs[0];
    const n = left.length;
    let i = 0;
    while (i < n && this.chunks.length) {
      const chunk = this.chunks[0];
      const block = this.open(currentTime + i / sampleRate);
      const count = Math.min(n - i, chunk.frames - this.at, REPORT_EVERY - block.count);
      if (chunk.regs.length) {
        const regs = chunk.regs[Math.floor((this.at / chunk.frames) * chunk.regs.length)];
        if (regs !== this.lastRegs) block.regs.push({ position: this.offset + this.played, regs: (this.lastRegs = regs) });
      }
      for (let k = 0; k < count; k++, i++) {
        const s = this.at + k;
        const solo = this.solo >= 0 ? chunk.voices[this.solo][s] : undefined;
        left[i] = solo ?? chunk.mix[s * 2];
        right[i] = solo ?? chunk.mix[s * 2 + 1];
        block.peak = Math.max(block.peak, Math.abs(left[i]));
        for (let v = 0; v < 3; v++) block.voices[v][block.count + k] = chunk.voices[v][s];
      }
      block.count += count;
      this.at += count;
      this.played += count;
      if (this.at >= chunk.frames) {
        this.chunks.shift();
        this.at = 0;
      }
      if (block.count === REPORT_EVERY) this.report();
    }
    if (i < n) this.report();
    if (this.ending && !this.chunks.length) {
      this.ending = false;
      this.report();
      this.port.postMessage({ type: "ended", id: this.id });
    }
    return true;
  }
}

registerProcessor("sid-player", SidPlayer);
