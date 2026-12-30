// Drawing from real data only: the traces and the lit notes follow what the worklet says it is playing.

const VOICE_COLOURS = ["#ff8597", "#63e2bd", "#93b1ff"];

export function fit(canvas) {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const g = canvas.getContext("2d");
  g.clearRect(0, 0, width, height);
  return { g, width, height, ratio };
}

const PHI2 = 985248; // PAL C64 cycles per second
const SHAPE = 96; // points by which two windows are compared

/** The window to draw: a few periods of the voice's pitch, so that the shape of the wave shows at every note. */
function windowFor(regs, voice, rate) {
  const at = voice * 7;
  const control = regs?.[at + 4] ?? 0;
  const hz = regs ? ((regs[at] | (regs[at + 1] << 8)) * PHI2) / 16777216 : 0;
  // Noise has no period: a short stretch, different in every picture.
  if (control & 0x80 || hz < 20) return { period: 0, length: Math.round(rate * 0.007) };
  const period = rate / hz;
  const periods = Math.max(2, Math.min(6, Math.round(hz * 0.02)));
  return { period, length: Math.round(Math.min(period * periods, rate * 0.055)) };
}

const at = (samples, i) => {
  const low = Math.floor(i);
  return samples[low] + (samples[Math.min(low + 1, samples.length - 1)] - samples[low]) * (i - low);
};

/** Where the window ends: at most one period back, where it looks most like the picture before, so a tone stands. */
function align(samples, { period, length }, before) {
  const newest = samples.length - 1;
  if (!period) return { end: newest };
  const reach = Math.min(Math.ceil(period), newest - length);
  let best = { end: newest, score: -Infinity };
  for (let back = 0; back < reach; back += Math.max(1, period / 90)) {
    const from = newest - back - length;
    const shape = new Float32Array(SHAPE);
    let mean = 0;
    for (let i = 0; i < SHAPE; i++) mean += shape[i] = at(samples, from + (i / SHAPE) * length);
    mean /= SHAPE;
    let product = 0;
    let energy = 1e-9;
    for (let i = 0; i < SHAPE; i++) {
      shape[i] -= mean;
      energy += shape[i] * shape[i];
      // Without an earlier picture: start on a rising edge.
      product += shape[i] * (before ? before[i] : i < SHAPE / (length / period) / 2 ? 1 : -1);
    }
    const score = product / Math.sqrt(energy);
    if (score > best.score) best = { end: newest - back, score, shape: shape.map((s) => s / Math.sqrt(energy)) };
  }
  return best;
}

function waveName(regs, voice) {
  if (!regs) return "";
  const control = regs[voice * 7 + 4];
  const width = Math.round(((regs[voice * 7 + 2] | ((regs[voice * 7 + 3] & 15) << 8)) / 4095) * 100);
  const names = [[16, "triangle"], [32, "saw"], [64, `pulse ${width} %`], [128, "noise"]].filter(([bit]) => control & bit).map(([, name]) => name);
  if (control & 4) names.push("ring");
  if (control & 2) names.push("sync");
  if (regs[23] & (1 << voice) && regs[24] & 0x70) names.push("filtered");
  return names.join(" · ");
}

/**
 * One trace a voice. Each fills its lane whatever its loudness; the bar at the left edge and the brightness of the
 * trace show how loud the voice is.
 */
export function createScopes(canvases) {
  const voices = canvases.map(() => ({ top: 0, shape: undefined, level: 0 }));
  let loud = 0.1; // the loudest any voice has been
  return (signals, regs, rate) => {
    signals.forEach((samples, v) => {
      const state = voices[v];
      const view = windowFor(regs, v, rate);
      const { end, shape } = align(samples, view, state.shape);
      state.shape = shape;
      const from = end - view.length;
      let low = Infinity;
      let high = -Infinity;
      for (let i = Math.floor(from); i <= end; i++) {
        low = Math.min(low, samples[i]);
        high = Math.max(high, samples[i]);
      }
      const amplitude = (high - low) / 2;
      // Up at once and down slowly, so that an attack fills the lane in its first picture.
      state.top = Math.max(amplitude, state.top * 0.93);
      loud = Math.max(loud, amplitude);
      state.level = Math.max(Math.sqrt(amplitude / loud), state.level * 0.85);
      paint(canvases[v], samples, { from, length: view.length, middle: (high + low) / 2, top: state.top, level: state.level }, VOICE_COLOURS[v], waveName(regs, v));
    });
  };
}

const SILENT = 0.008;

function paint(canvas, samples, { from, length, middle, top, level }, colour, name) {
  const { g, width, height, ratio } = fit(canvas);
  const half = height / 2;
  const left = 9 * ratio;
  const reach = half - 6 * ratio;
  const sounding = top > SILENT;
  g.fillStyle = colour;
  g.globalAlpha = 0.14;
  g.fillRect(0, 0, 4 * ratio, height);
  g.globalAlpha = 1;
  if (sounding) g.fillRect(0, height * (1 - level), 4 * ratio, height * level);
  g.strokeStyle = colour;
  g.lineJoin = "bevel";
  g.beginPath();
  const step = 2 * ratio;
  for (let x = left; x <= width; x += step) {
    const s = sounding ? (at(samples, from + ((x - left) / (width - left)) * length) - middle) / top : 0;
    const y = half - Math.max(-1, Math.min(1, s)) * reach;
    if (x === left) g.moveTo(x, y); else g.lineTo(x, y);
  }
  const bright = sounding ? 0.45 + 0.55 * level : 0.3;
  // A wide faint stroke under a thin one makes the glow; a canvas shadow would cost pictures.
  for (const [thickness, alpha] of [[6, 0.2], [2.4, 1]]) {
    g.lineWidth = thickness * ratio;
    g.globalAlpha = alpha * bright;
    g.stroke();
  }
  g.lineTo(width, half);
  g.lineTo(left, half);
  g.globalAlpha = 0.16 * bright;
  g.fill();
  if (name && sounding) {
    g.font = `${11 * ratio}px "IBM Plex Mono", monospace`;
    g.textAlign = "right";
    const space = g.measureText(name).width;
    g.globalAlpha = 0.8;
    g.fillStyle = "#070a17";
    g.fillRect(width - space - 8 * ratio, 0, space + 8 * ratio, 15 * ratio);
    g.globalAlpha = 1;
    g.fillStyle = "#ede7da";
    g.fillText(name, width - 4 * ratio, 11 * ratio);
    g.textAlign = "left";
  }
  g.globalAlpha = 1;
}

/** Lights the entry of the current bar in each voice's row. */
export function createScore(rows, labels) {
  let shown = [];
  return (map, seconds) => {
    rows.forEach((row, v) => {
      const bars = map?.[v];
      const bar = bars?.findLast((b) => b.start <= seconds + 0.001) ?? bars?.[0];
      if (shown[v] !== bar) {
        shown[v] = bar;
        row.replaceChildren(...(bar?.entries ?? []).map((entry) => {
          const item = document.createElement("li");
          item.textContent = entry.text;
          if (entry.text === "~" || entry.text === "-") item.className = "hold";
          return item;
        }));
        row.style.setProperty("--n", bar?.entries?.length || 1);
        row.classList.toggle("dense", (bar?.entries?.length ?? 0) > 12);
        labels[v].textContent = !bar ? "waiting" : bar.pattern ? `pattern ${bar.pattern} · bar ${bar.bar}` : `resting · bar ${bar.bar}`;
      }
      let lit = -1;
      bar?.entries?.forEach((entry, i) => { if (entry.start <= seconds + 0.001) lit = i; });
      [...row.children].forEach((item, i) => item.classList.toggle("lit", i === lit));
    });
  };
}

export function filterReading(regs) {
  if (!regs) return { text: "idle", amount: 0 };
  const cutoff = (regs[21] & 7) | (regs[22] << 3);
  const routed = [0, 1, 2].filter((v) => regs[23] & (1 << v)).map((v) => v + 1);
  const mode = ["low-pass", "band-pass", "high-pass"].filter((_, i) => regs[24] & (16 << i));
  if (!routed.length || !mode.length) return { text: "not in use", amount: 0 };
  return {
    text: `${mode.join(" + ")} · cutoff ${cutoff} of 2047 · resonance ${regs[23] >> 4} · voice ${routed.join(", ")}`,
    amount: cutoff / 2047,
  };
}

/** Peaks per column of a whole rendering. */
export function drawWave(canvas, samples, { from = 0, count = samples.length, colour = VOICE_COLOURS[0], marks = [] } = {}) {
  const { g, width, height, ratio } = fit(canvas);
  let top = 0.001;
  let mean = 0;
  for (let i = from; i < from + count; i++) mean += samples[i];
  mean /= count;
  for (let i = from; i < from + count; i++) top = Math.max(top, Math.abs(samples[i] - mean));
  const y = (s) => height / 2 - ((s - mean) / top) * (height / 2 - 14 * ratio);
  g.strokeStyle = colour;
  g.lineWidth = ratio;
  g.beginPath();
  if (count > width * 6) {
    for (let x = 0; x < width; x++) {
      let low = Infinity;
      let high = -Infinity;
      for (let i = from + Math.floor((x * count) / width); i < from + Math.floor(((x + 1) * count) / width); i++) {
        low = Math.min(low, samples[i]);
        high = Math.max(high, samples[i]);
      }
      g.moveTo(x, y(high));
      g.lineTo(x, y(low) + 1);
    }
  } else {
    g.lineWidth = 1.6 * ratio;
    for (let x = 0; x <= width; x++) {
      const s = samples[from + Math.min(count - 1, Math.floor((x / width) * count))];
      if (x) g.lineTo(x, y(s)); else g.moveTo(x, y(s));
    }
  }
  g.stroke();
  g.font = `${15 * ratio}px "IBM Plex Mono", monospace`;
  g.fillStyle = "#c9c6d6";
  for (const { at, text } of marks) {
    const x = Math.min(at, 0.98) * width;
    g.fillRect(x, 0, ratio, height);
    g.fillText(text, x + 4 * ratio, 15 * ratio);
  }
}

/** Which of the chord's notes the voice held in each of the last `length` video frames: one row a note. */
export function createFrameStrip(canvas, pitches, length = 100) {
  let history = [];
  const paint = () => {
    const { g, width, height, ratio } = fit(canvas);
    const row = height / pitches.length;
    g.font = `${15 * ratio}px "IBM Plex Mono", monospace`;
    pitches.forEach(({ name }, i) => {
      g.fillStyle = "#c9c6d6";
      g.fillText(name, 8 * ratio, height - i * row - row / 2 + 4 * ratio);
    });
    const left = 32 * ratio;
    const column = (width - left) / length;
    g.fillStyle = VOICE_COLOURS[0];
    history.forEach((i, x) => {
      if (i >= 0) g.fillRect(left + x * column, height - (i + 1) * row + 6 * ratio, Math.ceil(column), row - 12 * ratio);
    });
  };
  return {
    paint,
    clear() { history = []; paint(); },
    add(frames) {
      for (const regs of frames) {
        const value = regs[0] | (regs[1] << 8);
        history.push(pitches.findIndex((p) => Math.abs(value - p.value) < 100));
      }
      history = history.slice(-length);
      paint();
    },
  };
}
