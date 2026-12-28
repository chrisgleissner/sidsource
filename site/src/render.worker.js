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

async function open(sid, rate, kind, solo, startSeconds, songIndex) {
  engineModule ??= await import(/* @vite-ignore */ new URL("./engine/index.js", self.location.href).href);
  const engine = new engineModule.SidAudioEngine({ sampleRate: rate, stereo: true, engine: kind });
  await engine.loadSidBuffer(sid.slice(), songIndex);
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
function openAll(sid, rate, kind, start, songIndex) {
  return Promise.all([undefined, 0, 1, 2].map((solo) => open(sid, rate, solo === undefined ? kind : "sidlite", solo, start, songIndex)));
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
async function load({ sid, rate, engine, start, songIndex }) {
  const engines = await openAll(sid, rate, engine, start, songIndex);
  return { engines, queues: engines.map(fifo), rendered: [], alive: true };
}

/** Renders `frames` more video frames into one chunk. */
function advance(tune, frames) {
  const regs = [];
  for (let f = 0; f < frames && tune.alive; f++) tune.alive = step(tune.engines, tune.queues, regs);
  tune.rendered.push(chunk(tune.queues, regs));
}

const drop = (tune) => tune?.engines.forEach((e) => e.dispose());
const keyOf = ({ sid, rate, engine, start, songIndex = 0 }) => [rate, engine, start, songIndex, sid.length, sid.reduce((a, b) => (a * 31 + b) | 0, 0)].join();

// The tune the visitor is likely to ask for, loaded and rendered a moment ahead before the click.
let warm;

async function prepare(request) {
  const key = keyOf(request);
  if (warm?.key === key) return;
  warm?.tune.then(drop);
  // play() takes the engines as soon as they are loaded, whatever has been rendered ahead by then.
  const mine = { key, tune: load(request) };
  warm = mine;
  const tune = await mine.tune;
  // Gives way to a tune that is asked for meanwhile.
  for (let i = 0; i < AHEAD_SECONDS * 10 && warm === mine && tune.alive; i++) {
    advance(tune, FRAMES_PER_CHUNK);
    await nextTask();
  }
  if (warm === mine) self.postMessage({ type: "warmed" });
}

// ---- loops that can take each other's place ---------------------------------------------
//
// A loop is a tune that repeats after `seconds`. One pass of it is rendered once and kept, with a moment of the second
// pass for the join, so that another loop can take over at any position without rendering up to there.

const loops = new Map(); // key → cache
const TAIL_SECONDS = 0.6;
let wanted = []; // keys to render in the background, the most urgent first
let filling = false;
let next; // { id, key }: the loop that takes over at the next bar line
let sounding; // the loop that is being sent

function loopOf({ key, sid, rate, engine, seconds, bar }) {
  const tag = keyOf({ sid, rate, engine, start: 0 });
  const found = loops.get(key);
  if (found?.tag === tag) return found;
  // One that is being sent is rendered on until another has taken over.
  if (found && found !== sounding) found.free();
  const length = Math.round(seconds * rate);
  const size = length + Math.round(TAIL_SECONDS * rate);
  const cache = {
    tag, rate, length, tail: size - length, size, bar: Math.round(bar * rate), filled: 0,
    mix: new Float32Array(size * 2), voices: [0, 1, 2].map(() => new Float32Array(size)), regs: [],
    free() { this.freed = true; this.opened?.then(drop); },
  };
  cache.open = () => (cache.opened ??= load({ sid, rate, engine, start: 0 }));
  loops.set(key, cache);
  return cache;
}

/** Renders one more video frame of a loop. */
async function fill(cache) {
  const tune = await cache.open();
  // Another caller may have finished it meanwhile.
  if (cache.freed || cache.filled >= cache.size) return;
  const ok = step(tune.engines, tune.queues, cache.regs);
  const count = Math.min(Math.floor(Math.min(...tune.queues.map((q) => q.length)) / 2), cache.size - cache.filled);
  cache.mix.set(floats(tune.queues[0], count, false), cache.filled * 2);
  cache.voices.forEach((samples, v) => samples.set(floats(tune.queues[v + 1], count, true), cache.filled));
  cache.filled = ok ? cache.filled + count : cache.size;
  if (cache.filled >= cache.size) drop(tune);
}

async function fillAll() {
  if (filling) return;
  filling = true;
  for (;;) {
    const cache = wanted.map((key) => loops.get(key)).find((c) => c && c.filled < c.size);
    if (!cache) break;
    await fill(cache);
    await nextTask();
  }
  filling = false;
}

/** Where the sample of a position of the endless loop is kept. */
function indexOf({ length, tail }, position) {
  if (position < length) return position;
  const at = position % length;
  return at < tail ? length + at : at;
}

/** Up to `count` samples from `position`, as far as they are kept in one piece. */
function slice(cache, position, count) {
  const from = indexOf(cache, position);
  const at = position % cache.length;
  const end = position < cache.length ? cache.length : at < cache.tail ? cache.length + cache.tail : cache.length;
  const frames = Math.min(count, end - from);
  const perFrame = (cache.rate * FRAME_CYCLES) / 985248;
  const first = Math.floor(from / perFrame);
  return {
    type: "chunk", frames, mix: cache.mix.slice(from * 2, (from + frames) * 2),
    voices: cache.voices.map((v) => v.slice(from, from + frames)),
    regs: cache.regs.slice(first, Math.max(first + 1, Math.round((from + frames) / perFrame))),
  };
}

const ready = (cache, position, count) => cache.filled >= Math.min(cache.size, indexOf(cache, position) + count);

async function playLoop(request, mine) {
  const { id, rate, start } = request;
  let cache = loopOf({ ...request.loop, sid: request.sid, rate, engine: request.engine });
  let position = Math.round(start * rate);
  const offset = position;
  const count = Math.round(rate / 10);
  next = undefined;
  sounding = cache;
  played = 0;
  port.postMessage({ type: "begin", id, offset });
  self.postMessage({ type: "started", id });
  while (mine === job) {
    if (next) {
      const other = loops.get(next.key);
      // The first bar line that has not been heard yet, with a moment to spare for the message to arrive.
      const heard = offset + played + Math.round(rate * 0.15);
      const at = Math.ceil(heard / other.bar) * other.bar;
      if (ready(other, at, count * 3)) {
        if (at < position) {
          port.postMessage({ type: "cut", id, at });
          position = at;
        }
        if (at === position) {
          if (cache !== loops.get(next.key) && ![...loops.values()].includes(cache)) cache.free();
          cache = sounding = other;
          self.postMessage({ type: "switched", id, key: next.key, at: at / rate });
          next = undefined;
        }
      } else await fill(other);
    }
    if (position - offset - played > rate * AHEAD_SECONDS) {
      if (next) await nextTask();
      else await new Promise((resolve) => { wake = resolve; });
      continue;
    }
    // Stop at the bar line where another loop is due, so that it starts exactly there.
    let want = position - offset < rate / 10 ? Math.round(rate / 50) : count;
    if (next) want = Math.min(want, (Math.floor(position / cache.bar) + 1) * cache.bar - position);
    while (mine === job && !ready(cache, position, want)) await fill(cache);
    if (mine !== job) break;
    const chunk = slice(cache, position, want);
    position += chunk.frames;
    port.postMessage({ ...chunk, id }, buffers(chunk));
    await nextTask();
  }
}

async function play(request) {
  const { id, rate, start, stopAt } = request;
  const mine = ++job;
  wake?.();
  if (request.loop) return playLoop(request, mine);
  const kept = warm?.key === keyOf(request) ? warm.tune : undefined;
  if (kept) warm = undefined;
  const tune = await (kept ?? load(request));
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
    else if (data.type === "loops") {
      for (const loop of data.loops) loopOf(loop);
      wanted = data.loops.map((loop) => loop.key);
      await fillAll();
    } else if (data.type === "switch") {
      loopOf(data.loop);
      next = { id: data.id, key: data.loop.key };
      wake?.();
    }
    else if (data.type === "stop") { job++; wake?.(); }
    else if (data.type === "render") await render(data);
  } catch (error) {
    self.postMessage({ type: "error", id: data.id, message: String(error?.message ?? error) });
  }
};
