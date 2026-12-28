// The one audio output of the page. Whatever plays (a song, a lesson, a single note) goes through here, so only one
// thing sounds at a time and every display reads the same report.
//
// The worklet reports what it has written; the displays get what is heard at the moment they draw.
import { createHistory } from "./history.js";

export function createPlayer() {
  let context;
  let node;
  let worker;
  let ready;
  let id = 0;
  let renders = 0;
  let history = createHistory();
  let drawing;
  let pending; // the loop that waits for its bar line
  const waiting = new Map();
  const listeners = new Set();
  const player = {
    current: null, // { key, title, duration, loops, loopSeconds, sid, meta }
    state: "stopped", // stopped | loading | playing | paused
    seconds: 0,
    frame: null, // what is heard now: { position, voices, regs, frames, peak }
    engine: "sidlite",
    soloVoice: -1,
    loudest: 0, // highest output peak since the page was loaded
    warmed: false, // whether the start of the prepared tune is rendered
    onChange(listener) { listeners.add(listener); },
  };
  const emit = (kind) => listeners.forEach((listener) => listener(kind, player));
  const setState = (state) => { player.state = state; emit("state"); };

  function create() {
    if (context) return;
    if (!window.AudioContext || !window.WebAssembly || !window.Worker) throw new Error("This browser cannot run the SID engine.");
    // Without this an iPhone with the silent switch on plays nothing.
    if (navigator.audioSession) navigator.audioSession.type = "playback";
    context = new AudioContext();
    ready = start();
  }

  /** Must be called directly from a click, before anything is awaited: browsers start sound only then. */
  function unlock() {
    create();
    if (context.state !== "running" && player.state !== "paused") context.resume();
  }

  /** The context time that is leaving the loudspeaker about when the next picture appears. */
  function heard() {
    const stamp = context.getOutputTimestamp?.();
    // Some WebKit builds give a performanceTime on another clock: only a stamp of the last moment is used.
    const age = performance.now() - stamp?.performanceTime;
    const at = stamp?.contextTime > 0 && age > -100 && age < 200
      ? stamp.contextTime + age / 1000
      : context.currentTime - (context.outputLatency || context.baseLatency || 0);
    return Math.min(at + 0.008, context.currentTime);
  }

  function follow() {
    drawing = requestAnimationFrame(follow);
    if (player.state !== "playing" && player.state !== "loading") return;
    const now = history.at(heard(), context.sampleRate);
    if (!now) return;
    player.frame = now;
    player.loudest = Math.max(player.loudest, now.peak);
    let seconds = now.position / context.sampleRate;
    const { duration, loops, loopSeconds } = player.current;
    if (loops && duration > loopSeconds && seconds >= duration) seconds = loopSeconds + ((seconds - loopSeconds) % (duration - loopSeconds));
    player.seconds = seconds;
    emit("frame");
  }

  async function start() {
    await context.audioWorklet.addModule(new URL("worklet.js", import.meta.url));
    node = new AudioWorkletNode(context, "sid-player", { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(context.destination);
    worker = new Worker(new URL("render.worker.js", import.meta.url), { type: "module" });
    const channel = new MessageChannel();
    node.port.postMessage({ type: "port", port: channel.port1 }, [channel.port1]);
    worker.postMessage({ type: "port", port: channel.port2 }, [channel.port2]);
    node.port.onmessage = ({ data }) => {
      if (data.id !== id || player.state === "stopped") return;
      // The end is written before it is heard.
      if (data.type === "ended") setTimeout((mine) => mine === id && player.stop(), Math.max(0, context.currentTime - heard()) * 1000, id);
      else history.add(data);
    };
    worker.onmessage = ({ data }) => {
      if (data.type === "rendered") {
        waiting.get(data.id)?.(data.chunk);
        waiting.delete(data.id);
      } else if (data.type === "warmed") player.warmed = true;
      else if (data.type === "started" && data.id === id && player.state === "loading") setState("playing");
      else if (data.type === "switched" && data.id === id && pending?.track.loop.key === data.key) {
        player.current = pending.track;
        const { resolve } = pending;
        pending = undefined;
        resolve(data.at);
        emit("state");
      }
      else if (data.type === "error") {
        player.stop();
        player.error = data.message;
        emit("error");
      }
    };
  }

  const request = (track, from) => ({
    loop: track.loop, sid: track.sid, songIndex: track.songIndex, rate: context.sampleRate, engine: player.engine, start: from,
    stopAt: track.loops ? undefined : track.duration + 1.5,
  });

  /**
   * Loads the engine and renders the start of `track`, so that a later play() of it sounds at once. A browser may
   * create the output before a click; it stays silent until unlock().
   */
  player.prepare = async (track) => {
    create();
    await ready;
    if (player.state === "stopped") worker.postMessage({ type: "warm", ...request(track, 0) });
  };

  /** `track` is { key, sid, title, duration, loops, loopSeconds, meta }; `start` in seconds. */
  player.play = async (track, { start: from = 0 } = {}) => {
    unlock();
    const mine = ++id;
    pending?.resolve();
    pending = undefined;
    player.current = track;
    player.seconds = from;
    player.error = undefined;
    player.soloVoice = -1;
    if (context.state !== "running") context.resume();
    setState("loading");
    await ready;
    if (mine !== id) return;
    node.port.postMessage({ type: "solo", voice: -1 });
    node.port.postMessage({ type: "clear", id: mine });
    history = createHistory();
    worker.postMessage({ type: "play", id: mine, ...request(track, from) });
    cancelAnimationFrame(drawing);
    follow();
  };

  const loopRequest = (track) => ({ ...track.loop, sid: track.sid, rate: context.sampleRate, engine: player.engine });

  /** Renders loops ahead, the first one first, so that switch() of one of them is heard at the next bar line. */
  player.keep = async (tracks) => {
    create();
    await ready;
    worker.postMessage({ type: "loops", loops: tracks.map(loopRequest) });
  };

  /**
   * Lets the loop of `track` take over from the loop that plays, at the next bar line and the same position. Resolves
   * with that position in seconds, or undefined when another request came first.
   */
  player.switch = (track) => new Promise((resolve) => {
    pending?.resolve();
    pending = { track, resolve };
    worker.postMessage({ type: "switch", id, loop: loopRequest(track) });
  });

  player.pause = () => {
    if (player.state !== "playing") return;
    setState("paused");
    context.suspend();
  };

  player.resume = () => {
    if (player.state !== "paused") return;
    context.resume();
    setState("playing");
  };

  player.stop = () => {
    pending?.resolve();
    pending = undefined;
    id++;
    cancelAnimationFrame(drawing);
    worker?.postMessage({ type: "stop" });
    node?.port.postMessage({ type: "clear", id });
    player.frame = null;
    player.seconds = 0;
    player.soloVoice = -1;
    if (context?.state === "suspended") context.resume();
    setState("stopped");
  };

  player.solo = (voice) => {
    player.soloVoice = player.soloVoice === voice ? -1 : voice;
    node?.port.postMessage({ type: "solo", voice: player.soloVoice });
    emit("state");
  };

  player.setEngine = (engine) => {
    player.engine = engine;
    if (player.state === "playing" || player.state === "loading") player.play(player.current, { start: player.seconds });
  };

  /** Renders `seconds` of a SID completely: { frames, mix, voices, regs }. */
  player.render = async (sid, seconds) => {
    unlock();
    await ready;
    const mine = `render-${++renders}`;
    return new Promise((resolve) => {
      waiting.set(mine, resolve);
      worker.postMessage({ type: "render", id: mine, sid, rate: context.sampleRate, engine: player.engine, seconds });
    });
  };
  player.unlock = unlock;
  player.sampleRate = () => context?.sampleRate ?? 48000;

  // After a phone was locked the context stays interrupted until it is resumed.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && player.state === "playing" && context?.state !== "running") context.resume();
  });
  return player;
}
