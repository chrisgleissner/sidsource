// Plays the chunks of the render worker and reports to the page what is leaving the speakers: the last 1024 samples of
// each voice, the SID registers of that moment, the position and the peak of the output.
const WINDOW = 1024;
const REPORT_EVERY = 1024;

class SidPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunks = [];
    this.solo = -1;
    this.id = 0;
    this.history = [0, 1, 2].map(() => new Float32Array(WINDOW));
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
    this.sinceReport = 0;
    this.peak = 0;
    this.ending = false;
    this.regs = null;
    this.frames = []; // the registers of every video frame played since the last report
    this.lastRegs = null;
    for (const h of this.history) h.fill(0);
  }

  receive(data) {
    if (data.id !== this.id) return;
    if (data.type === "begin") this.reset(data.offset);
    else if (data.type === "chunk") this.chunks.push(data);
    else if (data.type === "end") this.ending = true;
  }

  report() {
    this.port.postMessage({ type: "state", id: this.id, position: this.offset + this.played, voices: this.history, regs: this.regs, frames: this.frames, peak: this.peak });
    this.frames = [];
    this.source?.postMessage({ played: this.played });
    this.sinceReport = 0;
    this.peak = 0;
  }

  process(_inputs, outputs) {
    const [left, right = left] = outputs[0];
    const n = left.length;
    for (const h of this.history) h.copyWithin(0, n);
    let i = 0;
    while (i < n && this.chunks.length) {
      const chunk = this.chunks[0];
      const count = Math.min(n - i, chunk.frames - this.at);
      for (let k = 0; k < count; k++, i++) {
        const s = this.at + k;
        const solo = this.solo >= 0 ? chunk.voices[this.solo][s] : undefined;
        left[i] = solo ?? chunk.mix[s * 2];
        right[i] = solo ?? chunk.mix[s * 2 + 1];
        this.peak = Math.max(this.peak, Math.abs(left[i]));
        for (let v = 0; v < 3; v++) this.history[v][WINDOW - n + i] = chunk.voices[v][s];
      }
      if (chunk.regs.length) {
        const index = Math.floor((this.at / chunk.frames) * chunk.regs.length);
        this.regs = chunk.regs[index];
        if (this.regs !== this.lastRegs) this.frames.push((this.lastRegs = this.regs));
      }
      this.at += count;
      this.played += count;
      if (this.at >= chunk.frames) {
        this.chunks.shift();
        this.at = 0;
      }
    }
    for (const h of this.history) h.fill(0, WINDOW - n + i);
    this.sinceReport += n;
    if (this.sinceReport >= REPORT_EVERY) this.report();
    if (this.ending && !this.chunks.length) {
      this.ending = false;
      this.report();
      this.port.postMessage({ type: "ended", id: this.id });
    }
    return true;
  }
}

registerProcessor("sid-player", SidPlayer);
