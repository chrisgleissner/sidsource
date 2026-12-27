// Added to the page before its own scripts, by measure.mjs and by the tests. It listens to what reaches the audio
// output, watches what the first view draws, and relates the two on the clock of the output device.
// `window.__latency` (seconds) makes the device report that much more output latency than it has.
(() => {
  const latency = window.__latency ?? 0;
  const contexts = window.AudioContext;
  if (!contexts) return;
  if (latency) {
    const stamp = contexts.prototype.getOutputTimestamp;
    if (stamp) {
      contexts.prototype.getOutputTimestamp = function () {
        const real = stamp.call(this);
        return { contextTime: real.contextTime && real.contextTime - latency, performanceTime: real.performanceTime };
      };
    }
    const own = Object.getOwnPropertyDescriptor(contexts.prototype, "outputLatency");
    Object.defineProperty(contexts.prototype, "outputLatency", { configurable: true, get() { return (own?.get.call(this) ?? 0) + latency; } });
  }

  // A pass-through node in front of the destination: the first sample that is not silence, and silent blocks after it.
  const code = `registerProcessor("probe-tap", class extends AudioWorkletProcessor {
    first = -1;
    process([input], [output]) {
      let at = -1;
      for (let c = 0; c < output.length; c++) {
        const samples = input[c] ?? input[0];
        if (!samples) continue;
        output[c].set(samples);
        const i = samples.findIndex((s) => s !== 0);
        if (i >= 0 && (at < 0 || i < at)) at = i;
      }
      if (this.first < 0 && at >= 0) this.port.postMessage({ first: (this.first = currentFrame + at) });
      else if (this.first >= 0 && at < 0) this.port.postMessage({ gap: currentFrame });
      return true;
    }
  });`;
  const module = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  const add = AudioWorklet.prototype.addModule;
  AudioWorklet.prototype.addModule = async function (url, options) {
    await add.call(this, module);
    return add.call(this, url, options);
  };

  const probe = { click: undefined, context: undefined, first: undefined, gaps: 0, frames: [] };
  window.__probe = probe;
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (target, ...rest) {
    if (!(this instanceof AudioWorkletNode) || target !== this.context.destination) return connect.call(this, target, ...rest);
    const tap = new AudioWorkletNode(this.context, "probe-tap", { outputChannelCount: [2] });
    probe.context = this.context;
    tap.port.onmessage = ({ data }) => {
      if (data.first !== undefined) probe.first = data.first / this.context.sampleRate;
      else probe.gaps++;
    };
    connect.call(this, tap);
    return connect.call(tap, target);
  };
  addEventListener("click", (event) => { probe.click ??= event.timeStamp; }, true);

  /** The context time that leaves the loudspeaker at `now`. */
  const heard = (now) => {
    const at = probe.context.getOutputTimestamp?.();
    if (at?.contextTime > 0 && at.performanceTime > 0) return at.contextTime + (now - at.performanceTime) / 1000;
    // A browser that does not say what is leaving the device.
    return probe.context.currentTime - (probe.context.outputLatency || probe.context.baseLatency || 0);
  };
  probe.heard = heard;

  let drawn;
  const line = CanvasRenderingContext2D.prototype.lineTo;
  CanvasRenderingContext2D.prototype.lineTo = function (x, y) {
    const voice = this.canvas.closest?.("#stage .voice");
    if (voice) {
      drawn ??= { t: performance.now(), shapes: new Map() };
      const shape = drawn.shapes.get(voice) ?? { low: y, high: y, sum: 0 };
      shape.low = Math.min(shape.low, y);
      shape.high = Math.max(shape.high, y);
      shape.sum += y * (1 + (x % 7));
      drawn.shapes.set(voice, shape);
    }
    return line.call(this, x, y);
  };
  let last = "";
  const read = () => {
    const player = window.sidwavePlayer;
    if (drawn && player && probe.context && probe.click !== undefined) {
      const shapes = [...drawn.shapes.values()];
      const picture = shapes.map((s) => Math.round(s.sum)).join();
      probe.frames.push({
        t: drawn.t,
        moving: shapes.some((s) => s.high - s.low > 6) && picture !== last,
        seconds: player.seconds,
        // How far the position the page shows is ahead of the position that is heard.
        ahead: probe.first === undefined ? undefined : player.seconds - (heard(drawn.t) - probe.first),
      });
      last = picture;
    }
    drawn = undefined;
  };
  const tick = () => { requestAnimationFrame(tick); setTimeout(read); };
  requestAnimationFrame(tick);

  probe.report = () => {
    const now = performance.now();
    const sound = probe.first === undefined ? undefined : now + (probe.first - heard(now)) * 1000;
    const moving = probe.frames.filter((f) => f.moving);
    // The sync error is judged once the sound has run for half a second.
    const errors = probe.frames.filter((f) => f.ahead !== undefined && f.t > sound + 500 && f.seconds > 0).map((f) => f.ahead * 1000).sort((a, b) => a - b);
    const q = (p) => (errors.length ? errors[Math.floor(p * (errors.length - 1))] : undefined);
    const steady = moving.filter((f) => f.t > sound + 500);
    const span = steady.length > 1 ? (steady.at(-1).t - steady[0].t) / 1000 : 0;
    return {
      sound: sound - probe.click,
      trace: moving.length ? moving[0].t - probe.click : undefined,
      ahead: q(0.5),
      aheadLow: q(0.02),
      aheadHigh: q(0.98),
      rate: span ? (steady.length - 1) / span : 0,
      gaps: probe.gaps,
      outputLatency: (probe.context.outputLatency ?? 0) * 1000,
      sampleRate: probe.context.sampleRate,
    };
  };
})();
