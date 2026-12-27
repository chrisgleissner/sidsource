// Renders audio with libsidplayfp (engine/, GPL-2.0-or-later) and feeds the audio worklet directly, so the page's own
// thread has no part in playback.
//
// Each tune runs four times: once complete, and once for each voice of the first SID with every other voice muted.
// The three scopes show those solo renderings, so they are the signal of each voice as this SID engine produces it.

const FRAME_CYCLES = 19656; // one PAL video frame
const FRAMES_PER_CHUNK = 5; // about a tenth of a second
const AHEAD_SECONDS = 1.5;

let engineModule;
let port;
let job = 0;
let played = 0;
let wake;

const nextTask = () => new Promise((resolve) => setTimeout(resolve));

async function open(sid, rate, kind, solo, startSeconds) {
  engineModule ??= await import(/* @vite-ignore */ new URL("./engine/index.js", self.location.href).href);
  const engine = new engineModule.SidAudioEngine({ sampleRate: rate, stereo: true, engine: kind });
  await engine.loadSidBuffer(sid.slice());
  // Seeking reloads the tune, which unmutes every voice, so mute afterwards.
  if (startSeconds > 0) await engine.seekSeconds(startSeconds);
  if (solo !== undefined) {
    for (let chip = 0; chip < engine.getInstalledSids(); chip++) {
      for (let voice = 0; voice < 3; voice++) engine.mute(chip, voice, chip !== 0 || voice !== solo);
    }
  }
  return engine;
}

/** The mix in the chosen engine; the three voices in SIDLite, which costs a tenth of reSIDfp. */
function openAll(sid, rate, kind, start) {
  return Promise.all([undefined, 0, 1, 2].map((solo) => open(sid, rate, solo === undefined ? kind : "sidlite", solo, start)));
}

/** A queue of samples, so that the four engines, which return slightly different amounts per call, stay aligned. */
function fifo() {
  let parts = [];
  let length = 0;
  return {
    push(part) { parts.push(part); length += part.length; },
    get length() { return length; },
    take(count) {
      const out = new Int16Array(count);
      let at = 0;
      while (at < count && parts.length) {
        const n = Math.min(count - at, parts[0].length);
        out.set(parts[0].subarray(0, n), at);
        at += n;
        if (n === parts[0].length) parts.shift(); else parts[0] = parts[0].subarray(n);
      }
      length -= at;
      return out;
    },
  };
}

function step(engines, queues, regs) {
  let empty = false;
  engines.forEach((engine, i) => {
    const pcm = engine.renderCycles(FRAME_CYCLES);
    if (pcm?.length) queues[i].push(pcm.slice()); else empty = true;
    if (i === 0) regs.push(Uint8Array.from(engine.getSidStatus(0) ?? new Uint8Array(32)));
  });
  return !empty;
}

/** Interleaved stereo from `queue` as floats; `mono` keeps the left channel only. */
function floats(queue, frames, mono) {
  const pcm = queue.take(frames * 2);
  const out = new Float32Array(mono ? frames : frames * 2);
  for (let i = 0; i < out.length; i++) out[i] = pcm[mono ? i * 2 : i] / 32768;
  return out;
}

function chunk(queues, regs) {
  const frames = Math.floor(Math.min(...queues.map((q) => q.length)) / 2);
  return { type: "chunk", frames, mix: floats(queues[0], frames, false), voices: [1, 2, 3].map((i) => floats(queues[i], frames, true)), regs };
}

const buffers = (c) => [c.mix.buffer, ...c.voices.map((v) => v.buffer)];

/** Engines for a tune and what they have rendered of it so far. */
async function load({ sid, rate, engine, start }) {
  const engines = await openAll(sid, rate, engine, start);
  return { engines, queues: engines.map(fifo), rendered: [], alive: true };
}

/** Renders `frames` more video frames into one chunk. */
function advance(tune, frames) {
  const regs = [];
  for (let f = 0; f < frames && tune.alive; f++) tune.alive = step(tune.engines, tune.queues, regs);
  tune.rendered.push(chunk(tune.queues, regs));
}

const drop = (tune) => tune?.engines.forEach((e) => e.dispose());
const keyOf = ({ sid, rate, engine, start }) => [rate, engine, start, sid.length, sid.reduce((a, b) => (a * 31 + b) | 0, 0)].join();

// The tune the visitor is likely to ask for, loaded and rendered a moment ahead before the click.
let warm;

async function prepare(request) {
  const key = keyOf(request);
  if (warm?.key === key) return;
  warm?.tune.then(drop);
  const mine = { key };
  mine.tune = load(request).then(async (tune) => {
    // Gives way to a tune that is asked for meanwhile.
    for (let i = 0; i < AHEAD_SECONDS * 10 && warm === mine && tune.alive; i++) {
      advance(tune, FRAMES_PER_CHUNK);
      await nextTask();
    }
    return tune;
  });
  warm = mine;
  await mine.tune;
}

async function play(request) {
  const { id, rate, start, stopAt } = request;
  const mine = ++job;
  const ready = warm?.key === keyOf(request) ? warm.tune : undefined;
  if (ready) warm = undefined;
  const tune = await (ready ?? load(request));
  if (mine !== job) return drop(tune);
  let sent = 0;
  played = 0;
  port.postMessage({ type: "begin", id, offset: Math.round(start * rate) });
  self.postMessage({ type: "started", id });
  while (mine === job) {
    if (sent - played > rate * AHEAD_SECONDS) {
      await new Promise((resolve) => { wake = resolve; });
      continue;
    }
    // Short chunks at first, so that the sound does not wait for more of the tune than it needs.
    if (!tune.rendered.length) advance(tune, sent < rate / 10 ? 1 : FRAMES_PER_CHUNK);
    const next = tune.rendered.shift();
    sent += next.frames;
    port.postMessage({ ...next, id }, buffers(next));
    if (!tune.rendered.length && (!tune.alive || (stopAt !== undefined && start + sent / rate >= stopAt))) {
      port.postMessage({ type: "end", id });
      break;
    }
    await nextTask();
  }
  drop(tune);
}

/** A short tune rendered completely, for the single note of the page. */
async function render({ id, sid, rate, engine, seconds }) {
  const engines = await openAll(sid, rate, engine, 0);
  const queues = engines.map(fifo);
  const regs = [];
  while (queues[0].length < seconds * rate * 2 && step(engines, queues, regs));
  engines.forEach((e) => e.dispose());
  const all = chunk(queues, regs);
  self.postMessage({ type: "rendered", id, chunk: all }, buffers(all));
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "port") {
      port = data.port;
      port.onmessage = ({ data: from }) => {
        played = from.played;
        wake?.();
      };
    } else if (data.type === "play") await play(data);
    else if (data.type === "warm") await prepare(data);
    else if (data.type === "stop") { job++; wake?.(); }
    else if (data.type === "render") await render(data);
  } catch (error) {
    self.postMessage({ type: "error", id: data.id, message: String(error?.message ?? error) });
  }
};
