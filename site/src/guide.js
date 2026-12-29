// The build marks listings backed by playable scores with their button label.
// The compiler and the SID engine are loaded by the first click.
import { compilerCall, trackOf } from "./compiler-client.js";
import { createPlayer } from "./player.js";

const player = createPlayer();
// Read by the tests: they need to know that something audible left the output.
window.sidSourcePlayer = player;

const entries = new Map(); // listing id → { button, status, label, name, score }
let wanted; // the listing clicked last; an earlier one that is still compiling is dropped

const element = (tag, attributes = {}, text = "") => {
  const node = Object.assign(document.createElement(tag), attributes);
  node.textContent = text;
  return node;
};

// A stop that stays in view when the listing has scrolled away.
const bar = element("aside", { className: "now", hidden: true });
bar.setAttribute("aria-label", "Player");
const nowText = element("a");
const nowStop = element("button", { type: "button" }, "Stop");
bar.append(nowText, nowStop);
document.body.append(bar);
nowStop.addEventListener("click", () => {
  const was = wanted;
  stop();
  // The bar goes away: the focus returns to the listing's button.
  entries.get(was)?.button.focus({ preventScroll: true });
});

function stop() {
  wanted = undefined;
  player.stop();
  render();
}

function say(entry, text, error = false) {
  entry.status.textContent = text;
  entry.status.classList.toggle("error", error);
  // The status stays in the accessibility tree; only an empty one takes no room.
  entry.status.classList.toggle("empty", !text);
}

function render() {
  for (const [id, entry] of entries) {
    const on = id === wanted;
    const label = on ? "Stop" : entry.label;
    entry.button.textContent = label;
    entry.button.setAttribute("aria-label", `${label} ${entry.name}`);
    entry.button.classList.toggle("playing", on);
    if (!on && !entry.status.classList.contains("error")) say(entry, "");
  }
  bar.hidden = !wanted;
  document.body.classList.toggle("with-now", Boolean(wanted));
  if (!wanted) return;
  const entry = entries.get(wanted);
  const ready = player.state === "playing" && player.current?.key === wanted;
  nowText.href = `#${wanted}`;
  nowText.textContent = `${ready ? "Playing" : "Loading"} ${entry.name}`;
  say(entry, ready ? "Playing." : "Loading the compiler and the SID engine…");
}

function fail(id, message) {
  stop();
  say(entries.get(id), message, true);
}

player.onChange((kind) => {
  if (kind === "error") {
    if (wanted) fail(wanted, `The sound engine stopped: ${player.error}.`);
  } else if (kind === "state") {
    // The end of a tune that does not repeat.
    if (player.state === "stopped" && player.current?.key === wanted) wanted = undefined;
    render();
  }
});

async function play(id) {
  if (wanted === id) return stop();
  const entry = entries.get(id);
  entry.status.classList.remove("error");
  stop();
  try {
    player.unlock(); // before anything is awaited: browsers start sound only inside the click
    wanted = id;
    render();
    const response = await fetch(entry.score);
    if (!response.ok) throw new Error(`${entry.name} could not be loaded (${response.status}).`);
    const built = await compilerCall("build", { source: await response.text() });
    if (wanted !== id) return;
    await player.play(trackOf(id, built));
  } catch (error) {
    if (wanted === id) fail(id, error.message);
  }
}

for (const figure of document.querySelectorAll("figure.listing[data-play]")) {
  const name = figure.dataset.score.split("/").pop();
  const label = figure.dataset.play;
  const button = element("button", { type: "button", className: "play" }, label);
  button.setAttribute("aria-label", `${label} ${name}`);
  const status = element("p", { className: "play-status empty" });
  status.setAttribute("role", "status");
  figure.querySelector("figcaption").append(button);
  figure.append(status);
  entries.set(figure.id, { button, status, label, name, score: figure.dataset.score });
  button.addEventListener("click", () => play(figure.id));
}
