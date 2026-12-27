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

export function createScopes(canvases) {
  let top = 0.05; // one scale for all three, so that a quiet voice looks quiet
  function draw(voices) {
    if (voices) {
      let peak = 0;
      const means = voices.map((samples) => samples.reduce((a, b) => a + b, 0) / samples.length);
      voices.forEach((samples, v) => { for (const s of samples) peak = Math.max(peak, Math.abs(s - means[v])); });
      top = Math.max(peak, top * 0.97, 0.05);
      voices.forEach((samples, v) => trace(canvases[v], samples, means[v], VOICE_COLOURS[v]));
    } else canvases.forEach((canvas, v) => trace(canvas, undefined, 0, VOICE_COLOURS[v]));
  }
  function trace(canvas, samples, mean, colour) {
    const { g, width, height, ratio } = fit(canvas);
    const middle = height / 2;
    const span = 760; // about 16 ms
    let from = 0;
    // Start at a rising crossing, so that a steady tone stands still.
    if (samples) {
      for (let i = 1; i < samples.length - span; i++) {
        if (samples[i - 1] <= mean && samples[i] > mean) { from = i; break; }
      }
    }
    g.strokeStyle = colour;
    g.lineWidth = 1.6 * ratio;
    g.shadowColor = colour;
    g.shadowBlur = 7 * ratio;
    g.lineJoin = "round";
    g.beginPath();
    for (let x = 0; x <= width; x++) {
      const s = samples ? samples[from + Math.floor((x / width) * (span - 1))] - mean : 0;
      const y = middle - (s / top) * (middle - 4 * ratio);
      if (x) g.lineTo(x, y); else g.moveTo(x, y);
    }
    g.stroke();
  }
  return draw;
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
