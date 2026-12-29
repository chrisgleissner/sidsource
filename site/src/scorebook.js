// "The score": the headline song's own score, and eight bars of it built up in five steps that take each other's place
// while they play.
import { createCode } from "./code.js";
import { compilerCall, trackOf } from "./compiler-client.js";
import { addedLines, blocks, playingLines } from "./lines.js";

const BARS = 8;
const TABLES = { "Wave table": "wavetable", "Pulse table": "pulsetable", "Filter table": "filtertable" };

export function createScorebook({ player, fail, download, fetchSong, headline }) {
  const $ = (selector) => document.querySelector(selector);
  const section = $("#the-score");
  const code = createCode($("#song-score"));
  const editor = code.textarea;
  const status = $("#score-status");
  const play = $("#score-play");
  const jumps = [...section.querySelectorAll("[data-jump]")];
  const whole = $("#score-whole");
  let views; // 0: the whole song; 1 to 5: the steps. { source, original, name, track? }
  let shown = 0;
  let found;
  let asked = 0; // the request for a step that counts
  let loading;

  const load = () => (loading ??= fetch("score.json").then((r) => r.json()).then((data) => {
    views = [{ name: data.title, source: data.source, original: data.source },
      ...data.steps.map((step) => ({ name: step.name, source: step.source, original: step.source }))];
    show(0);
    jump("instrument");
  }).catch((error) => { loading = undefined; status.textContent = "The score could not be loaded; reload the page."; throw error; }));

  /** What the player needs of view `i`; the sound of an unchanged view was made by the build. */
  async function track(i) {
    const view = views[i];
    if (view.track) return view.track;
    if (view.source !== view.original) {
      if (!(await compile(i))) throw new Error("The score has a mistake: see the message below it.");
      return view.track;
    }
    const made = i === 0 ? await fetchSong(headline, "whole") : await fetchSong(`step${i}`, "build");
    return (view.track ??= i === 0 ? made : loop(i, made));
  }
  const loop = (i, made) => ({
    ...made, key: "build", step: i, loops: true, loopSeconds: 0,
    loop: { key: `build-${i}`, seconds: made.duration, bar: made.duration / BARS },
  });

  function show(i) {
    shown = i;
    const view = views[i];
    editor.value = view.source;
    editor.scrollTop = 0;
    editor.scrollLeft = 0;
    found = blocks(view.source);
    code.mark("jump", []);
    code.mark("playing", []);
    // What this step adds to the one before it.
    code.mark("new", i > 1 ? addedLines(views[i - 1].source, view.source) : []);
    whole.setAttribute("aria-pressed", String(i === 0));
    section.querySelectorAll("[data-step]").forEach((button) => button.setAttribute("aria-pressed", String(Number(button.dataset.step) === i)));
    for (const button of jumps) button.disabled = !lineOf(button.dataset.jump, true);
    status.classList.remove("error");
    status.textContent = "";
    label();
  }

  /** The line a chip leads to, or undefined where this view has none. */
  function lineOf(what, only) {
    if (what === "order") return found.order >= 0 ? found.order : undefined;
    if (what === "pattern") return found.patterns.values().next().value?.range[0];
    // The instrument that uses all three tables, else the first that has the one asked for.
    const full = found.tables.wavetable.find(([name]) => ["pulsetable", "filtertable"].every((t) => found.tables[t].some(([n]) => n === name)))?.[0];
    if (what === "instrument") return found.instruments.get(full)?.[0] ?? (only ? undefined : 0);
    const uses = found.tables[TABLES[what] ?? what];
    return (uses?.find(([name]) => name === full) ?? uses?.[0])?.[1];
  }
  const jump = (what) => {
    const line = lineOf(what);
    if (line !== undefined) code.jump(line);
  };

  const mine = () => (shown === 0 ? player.current?.key === "whole" : player.current?.key === "build" && player.current.step === shown);
  const active = () => player.state !== "stopped" && mine();
  function label() { play.textContent = active() ? "Stop" : "Play"; }

  /** Renders the shown step and its neighbours ahead, so that the next click is heard at the next bar line. */
  async function keep(i) {
    const near = [i, i + 1, i - 1].filter((k) => k >= 1 && k <= views.length - 1);
    player.keep(await Promise.all(near.map(track)));
  }

  /** Plays view `i`; a step takes over from a step that plays. Its button says so while that takes over a second. */
  async function start(i, button) {
    const turn = ++asked;
    const slow = setTimeout(() => { button.setAttribute("aria-busy", "true"); }, 1000);
    try {
      const next = await track(i);
      if (turn !== asked) return;
      if (next.loop && player.current?.loop && player.state === "playing") await player.switch(next);
      else await player.play(next);
      if (next.loop) await keep(i);
    } finally {
      clearTimeout(slow);
      button.removeAttribute("aria-busy");
      label();
    }
  }

  async function run(action) {
    try {
      player.unlock();
      await load();
      await action();
    } catch (error) {
      fail(error.message);
    }
  }

  for (const button of section.querySelectorAll("[data-step]")) {
    button.addEventListener("click", () => run(async () => {
      const i = Number(button.dataset.step);
      show(i);
      await start(i, button);
    }));
  }
  whole.addEventListener("click", () => run(async () => {
    if (player.current?.loop && player.state !== "stopped") player.stop();
    show(0);
    jump("instrument");
  }));
  for (const button of jumps) button.addEventListener("click", () => run(async () => jump(button.dataset.jump)));
  play.addEventListener("click", () => {
    if (active()) return player.stop();
    return run(async () => {
      await start(shown, play);
    });
  });

  /** Compiles what the editor holds into the track of the shown view, or says where the mistake is. */
  async function compile(i = shown) {
    const source = views[i].source;
    try {
      const built = await compilerCall("build", { source });
      if (source !== views[i].source) return undefined;
      const made = trackOf(i === 0 ? "whole" : "build", built);
      views[i].track = i === 0 ? made : loop(i, made);
      if (i === shown) {
        status.classList.remove("error");
        status.textContent = `Compiled: ${built.prg.length.toLocaleString("en-US")} bytes of C64 program.`;
      }
      return built;
    } catch (error) {
      if (source === views[i].source && i === shown) {
        status.classList.add("error");
        const where = error.path ? ` at ${error.path.replace(/^\$\.?/, "") || "the top of the score"}` : "";
        status.textContent = `The compiler stopped${where}: ${error.message.replace(/^Invalid SIDSOURCE at [^:]*:\s*/, "")}.`;
      }
      return undefined;
    }
  }

  let typing;
  editor.addEventListener("input", () => {
    if (!views) return;
    const i = shown;
    views[i].source = editor.value;
    views[i].track = undefined;
    found = blocks(editor.value);
    code.mark("playing", []);
    code.mark("jump", []);
    code.mark("new", i > 1 ? addedLines(views[i - 1].source, editor.value) : []);
    clearTimeout(typing);
    typing = setTimeout(async () => {
      const at = player.seconds;
      if (!(await compile()) || i !== shown) return;
      const next = views[i].track;
      if (player.state !== "playing") return;
      if (i && player.current?.loop && player.current.step === i) await player.switch(next);
      else if (!i && player.current?.key === "whole") await player.play(next, { start: at % next.duration });
    }, 500);
  });

  for (const format of ["prg", "sid"]) {
    $(`#score-${format}`).addEventListener("click", () => run(async () => {
      const built = await compile();
      if (built) download(`${shown ? `${headline}-step-${shown}` : headline}.${format}`, built[format]);
    }));
  }

  // The text as it stands, also when it does not compile.
  $("#score-yaml").addEventListener("click", () => run(async () => {
    download(`${shown ? `${headline}-step-${shown}` : headline}.yaml`, views[shown].source);
  }));

  player.onChange((kind) => {
    if (!views) return;
    if (kind === "state") {
      label();
      if (!active()) code.mark("playing", []);
    } else if (kind === "frame" && mine()) code.mark("playing", playingLines(found, player.current.meta.map, player.seconds));
  });

  // The score is fetched when its editor comes into view, so that the first view stays light.
  new IntersectionObserver((entries, observer) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    observer.disconnect();
    load().catch(() => {});
  }).observe(code.textarea);
  new ResizeObserver(() => code.paint()).observe(editor);
}
