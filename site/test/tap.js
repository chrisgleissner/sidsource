// The audio worklet of probe.js: a pass-through node in front of the destination that reports the first sample that is
// not silence, and every silent block after it. A file of its own, because WebKit loads no worklet from a blob.
registerProcessor("probe-tap", class extends AudioWorkletProcessor {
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
});
