// The one audio output of the page. Whatever plays (a song, a lesson, a single note) goes through here, so only one
// thing sounds at a time and every display reads the same report.

export function createPlayer() {
  let context;
  let node;
  let worker;
  let ready;
  let id = 0;
  let renders = 0;
  const waiting = new Map();
  const listeners = new Set();
  const player = {
    current: null, // { key, title, duration, loops, loopSeconds, sid, meta }
    state: "stopped", // stopped | loading | playing | paused
    seconds: 0,
    frame: null, // the latest report of the worklet
    engine: "sidlite",
    soloVoice: -1,
    loudest: 0, // highest output peak since the page was loaded
    onChange(listener) { listeners.add(listener); },
  };
  const emit = (kind) => listeners.forEach((listener) => listener(kind, player));
  const setState = (state) => { player.state = state; emit("state"); };

  /** Must be called directly from a click, before anything is awaited: browsers start sound only then. */
  function unlock() {
    if (!context) {
      if (!window.AudioContext || !window.WebAssembly || !window.Worker) throw new Error("This browser cannot run the SID engine.");
      // Without this an iPhone with the silent switch on plays nothing.
      if (navigator.audioSession) navigator.audioSession.type = "playback";
      context = new AudioContext();
      ready = start();
    }
    if (context.state !== "running" && player.state !== "paused") context.resume();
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
      // While nothing plays, the worklet reports silence; the page keeps its last picture instead.
      if (data.id !== id || player.state === "stopped") return;
      if (data.type === "ended") return player.stop();
      player.frame = data;
      player.loudest = Math.max(player.loudest, data.peak);
      let seconds = data.position / context.sampleRate;
      const { duration, loops, loopSeconds } = player.current;
      if (loops && duration > loopSeconds && seconds >= duration) seconds = loopSeconds + ((seconds - loopSeconds) % (duration - loopSeconds));
      player.seconds = seconds;
      emit("frame");
    };
    worker.onmessage = ({ data }) => {
      if (data.type === "rendered") {
        waiting.get(data.id)?.(data.chunk);
        waiting.delete(data.id);
      } else if (data.type === "started" && data.id === id && player.state === "loading") setState("playing");
      else if (data.type === "error") {
        player.stop();
        player.error = data.message;
        emit("error");
      }
    };
  }

  /** `track` is { key, sid, title, duration, loops, loopSeconds, meta }; `start` in seconds. */
  player.play = async (track, { start: from = 0 } = {}) => {
    unlock();
    const mine = ++id;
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
    worker.postMessage({
      type: "play", id: mine, sid: track.sid, rate: context.sampleRate, engine: player.engine, start: from,
      stopAt: track.loops ? undefined : track.duration + 1.5,
    });
  };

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
    id++;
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
