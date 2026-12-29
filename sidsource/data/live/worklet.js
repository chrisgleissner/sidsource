// Plays the samples of `sidsource live` and reports how many it has played.
const REPORT_BLOCKS = 4; // about 12 ms

class LiveOutput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.at = 0;
    this.played = 0;
    this.blocks = 0;
    this.last = 0;
    this.port.onmessage = ({ data }) => {
      this.sound = data.port;
      this.sound.onmessage = ({ data: samples }) => this.queue.push(new Int16Array(samples));
    };
  }

  process(_inputs, [output]) {
    const [left, right] = output;
    let i = 0;
    while (i < left.length && this.queue.length) {
      const part = this.queue[0];
      left[i++] = this.last = part[this.at++] / 32768;
      if (this.at === part.length) { this.queue.shift(); this.at = 0; }
    }
    this.played += i;
    const ranOut = this.sounded && i < left.length;
    this.sounded = i === left.length;
    // The level is held, so that a gap does not click twice.
    left.fill(this.last, i);
    right?.set(left);
    if (ranOut || ++this.blocks % REPORT_BLOCKS === 0) this.sound?.postMessage({ samples: this.played, underruns: ranOut ? 1 : 0 });
    return true;
  }
}
registerProcessor("sidsource-live", LiveOutput);
