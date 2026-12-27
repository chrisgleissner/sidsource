import { LESSONS } from "./lessons.js";
import { createPlayer } from "./player.js";
import { createFrameStrip, createScopes, createScore, drawWave, filterReading, fit } from "./views.js";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const still = matchMedia("(prefers-reduced-motion: reduce)");
const player = createPlayer();
// Read by the tests: they need to know that something audible left the output.
window.sidwavePlayer = player;

// ---- compiler, loaded on first use -------------------------------------------------

let compiler;
let asked = 0;
const pending = new Map();
function compilerCall(op, payload) {
  if (!compiler) {
    compiler = new Worker("compiler.worker.js", { type: "module" });
    compiler.onmessage = ({ data }) => {
      const [resolve, reject] = pending.get(data.id);
      pending.delete(data.id);
      if (data.ok) resolve(data.result); else reject(Object.assign(new Error(data.error.message), data.error));
    };
    compiler.onerror = () => {
      for (const [, reject] of pending.values()) reject(new Error("The compiler could not be loaded. Check the connection and reload the page."));
      pending.clear();
      compiler = undefined;
    };
  }
  return new Promise((resolve, reject) => {
    pending.set(++asked, [resolve, reject]);
    compiler.postMessage({ id: asked, op, ...payload });
  });
}

const trackOf = (key, built) => ({
  key, sid: built.sid, title: built.title, duration: built.duration, loops: built.loops, loopSeconds: built.loopSeconds, meta: built,
});

// ---- the stage in the first view ------------------------------------------------------

const stage = $("#stage");
const teaser = $("#teaser");
const scopes = createScopes($$("#stage canvas"));
const score = createScore($$("[data-row]"), $$("[data-where]"));
const filterText = $("#filter-text");
const cutoffBar = $("#cutoff-bar");
const narrow = matchMedia("(max-width: 559px)");

function loadTeaser() {
  const size = narrow.matches ? "narrow" : "wide";
  teaser.poster = `assets/hero-${size}.jpg`;
  if (still.matches || stage.classList.contains("on")) return;
  teaser.src = teaser.canPlayType('video/webm; codecs="vp9"') ? `assets/hero-${size}.webm` : `assets/hero-${size}.mp4`;
  teaser.play().catch(() => {}); // a browser that refuses autoplay keeps the still image
}
if (document.readyState === "complete") loadTeaser(); else addEventListener("load", loadTeaser, { once: true });
if (narrow.matches) teaser.poster = "assets/hero-narrow.jpg";

function goLive() {
  if (stage.classList.contains("on")) return;
  stage.classList.add("on");
  teaser.pause();
  teaser.removeAttribute("src");
  $("#stage-caption").textContent = "Each trace is one voice, rendered alone by the SID engine. Select a trace to hear only that voice.";
}

for (const button of $$(".scope")) button.addEventListener("click", () => player.solo(Number(button.dataset.voice)));

// ---- playing: one button per thing, the small player for all --------------------------

const toggles = new Map(); // key → { button, label }
function toggle(key, button, start) {
  toggles.set(key, { button, label: button.textContent });
  button.addEventListener("click", async () => {
    if (player.current?.key === key && player.state !== "stopped") return player.stop();
    try {
      player.unlock();
      await start();
    } catch (error) {
      fail(error.message);
    }
  });
}

function fail(message) {
  const notice = $("#hero-error");
  notice.hidden = false;
  notice.textContent = `${message} The downloads on this page still work.`;
  $("#status").textContent = message;
}

async function playSong(name, key = `song-${name}`) {
  const [meta, sid] = await Promise.all([
    fetch(`songs/${name}.json`).then((r) => r.json()),
    fetch(`songs/${name}.sid`).then((r) => r.arrayBuffer()),
  ]);
  await player.play(trackOf(key, { ...meta, sid: new Uint8Array(sid) }));
}
toggle("hero", $("#hero-play"), () => playSong("hero", "hero"));
for (const button of $$("[data-listen]")) toggle(`song-${button.dataset.listen}`, button, () => playSong(button.dataset.listen));

const mini = $("#player");
const meters = $$(".meters i");
const clockText = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

player.onChange((kind) => {
  if (kind === "error") return fail(`The sound engine stopped: ${player.error}.`);
  const active = player.state !== "stopped";
  if (kind === "state") {
    mini.hidden = !active;
    document.body.classList.toggle("with-player", active);
    for (const [key, { button, label }] of toggles) {
      const on = active && player.current?.key === key;
      button.textContent = on ? (button.dataset.stop ?? "Stop") : label;
      button.classList.toggle("playing", on);
    }
    $("#player-title").textContent = player.current?.title ?? "";
    $("#player-pause").textContent = player.state === "paused" ? "Resume" : "Pause";
    $("#player-time").textContent = player.state === "loading" ? "loading the SID engine…" : clockText(player.seconds);
    for (const button of $$(".scope")) button.setAttribute("aria-pressed", String(Number(button.dataset.voice) === player.soloVoice));
  } else {
    // Every report carries the frames since the one before, so none is lost to the drawing rate.
    if (player.current?.key === "chord") strip.add(player.frame.frames);
    schedule();
  }
});

let scheduled = false;
let lastDraw = 0;
function schedule() {
  // With reduced motion the displays change twice a second instead of following the signal.
  if (scheduled || (still.matches && performance.now() - lastDraw < 500)) return;
  scheduled = true;
  requestAnimationFrame(draw);
}

function draw() {
  scheduled = false;
  lastDraw = performance.now();
  const frame = player.frame;
  const meta = player.current?.meta;
  // The first view shows tunes only, and only once their signal arrives, so that it is never a set of flat lines:
  // before that it holds the recording, and after Stop the last picture.
  const key = player.current?.key;
  if (frame?.peak > 0.001 && (key === "hero" || key === "own" || key?.startsWith("song-"))) {
    goLive();
    scopes(frame.voices);
    score(meta?.map, player.seconds);
    const reading = filterReading(frame?.regs);
    filterText.textContent = reading.text + (meta?.sids > 1 ? ` · the traces show SID 1 of ${meta.sids}` : "");
    cutoffBar.style.width = `${reading.amount * 100}%`;
  }
  if (frame) {
    $("#player-time").textContent = clockText(player.seconds);
    frame.voices.forEach((samples, v) => {
      let low = 1;
      let high = -1;
      for (const s of samples) { low = Math.min(low, s); high = Math.max(high, s); }
      meters[v].style.height = `${Math.min(100, Math.max(0, high - low) * 220 + 4)}%`;
    });
    lightChord(frame.regs);
  } else lightChord();
}

$("#player-pause").addEventListener("click", () => (player.state === "paused" ? player.resume() : player.pause()));
$("#player-stop").addEventListener("click", () => player.stop());
$("#engine").addEventListener("change", (event) => player.setEngine(event.target.value));

// The small player is fixed to the bottom: the page keeps that much room free below its end.
new ResizeObserver(() => document.documentElement.style.setProperty("--player", `${mini.offsetHeight}px`)).observe(mini);
$("#to-trackers").addEventListener("click", () => { $("#trackers").open = true; });
if (location.hash === "#trackers") $("#trackers").open = true;

// ---- your first tune ----------------------------------------------------------------

const editor = $("#score");
const status = $("#status");
const texts = LESSONS.map((lesson) => lesson.score);
const done = new Set();
let step = 0;
let latest; // the last compile of the current step that succeeded

const ATTACK_MS = [2, 8, 16, 24, 38, 56, 68, 80, 100, 250, 500, 800, 1000, 3000, 5000, 8000];
// Attack, decay and release times of the SID's envelope generator: MOS 6581 data sheet, "envelope rates", 1 MHz clock.
const FALL_MS = ATTACK_MS.map((ms) => ms * 3);
const milliseconds = (ms) => (ms < 1000 ? `${ms} ms` : `${ms / 1000} s`);
const envelopeText = ([a, d, s, r]) =>
  `attack ${a} = ${milliseconds(ATTACK_MS[a])} · decay ${d} = ${milliseconds(FALL_MS[d])} · sustain ${s} of 15 · release ${r} = ${milliseconds(FALL_MS[r])}`;

const tabs = $("#step-tabs");
LESSONS.forEach((lesson, i) => {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = lesson.short;
  button.addEventListener("click", () => showStep(i));
  item.append(button);
  tabs.append(item);
});

function showStep(i) {
  step = i;
  latest = undefined;
  if (player.current?.key.startsWith("lesson") && player.state !== "stopped") player.stop();
  const lesson = LESSONS[i];
  $("#lesson-title").textContent = `${i + 1}. ${lesson.title}`;
  $("#lesson-what").textContent = lesson.what;
  $("#lesson-change").textContent = lesson.change;
  $("#lesson-next").hidden = i === LESSONS.length - 1;
  $("#lesson-take").hidden = i !== LESSONS.length - 1;
  $("#lesson-values").textContent = "";
  editor.value = texts[i];
  $("#lesson-undo").hidden = texts[i] === lesson.score;
  status.classList.remove("error");
  status.textContent = "The score compiles when you press Play or type.";
  grow();
  [...tabs.children].forEach((item, k) => {
    item.firstChild.setAttribute("aria-current", k === i ? "step" : "false");
    item.classList.toggle("done", done.has(k));
  });
}

/** The editor is as high as its text, so that no line of a score is hidden. */
function grow() {
  editor.style.height = "auto";
  editor.style.height = `${editor.scrollHeight + 2}px`;
}
addEventListener("resize", grow);

/** Compiles the editor. Returns undefined, and says why, when the score has a mistake. */
async function compileEditor() {
  const mine = step;
  const source = editor.value;
  try {
    const built = await compilerCall("build", { source });
    if (mine !== step || source !== editor.value) return undefined;
    latest = { source, built };
    status.classList.remove("error");
    status.textContent = `Compiled: ${built.prg.length} bytes of C64 program.${built.lint.length ? ` Lint: ${built.lint[0].message}.` : ""}`;
    const sounds = built.voices.filter((v) => v.adsr);
    $("#lesson-values").textContent = sounds.length ? `Voice 1: ${envelopeText(sounds[0].adsr)}` : "";
    $("#take-sys").textContent = `SYS ${built.entry}`;
    return built;
  } catch (error) {
    if (mine !== step || source !== editor.value) return undefined;
    status.classList.add("error");
    const where = error.path ? ` at ${error.path.replace(/^\$\.?/, "") || "the top of the score"}` : "";
    const message = error.message.replace(/^Invalid SIDWAVE at [^:]*:\s*/, "");
    status.textContent = `The compiler stopped${where}: ${message}. Correct that place, or press “Undo my changes”.`;
    return undefined;
  }
}

const playLesson = async (start = 0) => {
  const built = latest?.source === editor.value ? latest.built : await compileEditor();
  if (!built) return;
  await player.play(trackOf(`lesson-${step}`, built), { start });
  done.add(step);
  tabs.children[step].classList.add("done");
};

LESSONS.forEach((_, i) => toggles.set(`lesson-${i}`, { button: $("#lesson-play"), label: "Play" }));
$("#lesson-play").addEventListener("click", async () => {
  if (player.current?.key === `lesson-${step}` && player.state !== "stopped") return player.stop();
  try {
    player.unlock();
    await playLesson();
  } catch (error) {
    fail(error.message);
  }
});

let typing;
editor.addEventListener("input", () => {
  grow();
  texts[step] = editor.value;
  $("#lesson-undo").hidden = editor.value === LESSONS[step].score;
  clearTimeout(typing);
  typing = setTimeout(async () => {
    const at = player.seconds;
    const built = await compileEditor();
    const sounding = player.current?.key === `lesson-${step}` && player.state === "playing";
    if (built && sounding) await player.play(trackOf(`lesson-${step}`, built), { start: at % built.duration });
  }, 500);
});
$("#lesson-undo").addEventListener("click", () => {
  editor.value = LESSONS[step].score;
  editor.dispatchEvent(new Event("input"));
});
$("#lesson-next").addEventListener("click", () => showStep(step + 1));

function download(name, bytes) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
for (const format of ["prg", "sid"]) {
  $(`#take-${format}`).addEventListener("click", async () => {
    const built = latest?.source === editor.value ? latest.built : await compileEditor();
    if (built) download(`tune.${format}`, built[format]);
  });
}
showStep(0);

// ---- one note -----------------------------------------------------------------------

const slider = (id) => Number($(`#${id}`).value);
const noteAdsr = () => [slider("attack"), slider("decay"), slider("sustain"), slider("release")];

function noteValues() {
  const [a, d, s, r] = noteAdsr();
  $("#o-attack").textContent = `${a} = ${milliseconds(ATTACK_MS[a])}`;
  $("#o-decay").textContent = `${d} = ${milliseconds(FALL_MS[d])}`;
  $("#o-sustain").textContent = `${s} of 15`;
  $("#o-release").textContent = `${r} = ${milliseconds(FALL_MS[r])}`;
  $("#o-width").textContent = `${slider("width")} %`;
  $("#o-cutoff").textContent = `${slider("cutoff")} Hz`;
  $("#width").disabled = $("[name=wave]:checked").value !== "pulse";
}

const noteScore = () => `sidwave: 1.7
title: One bass note
tempo: 60
sids:
  - { id: sid1, address: "$D400", model: "8580", filter: { owner: v1, route: [1] } }
instruments:
  bass:
    waveform: ${$("[name=wave]:checked").value}
    ${$("[name=wave]:checked").value === "pulse" ? `pulse_width: ${slider("width") / 100}` : ""}
    adsr: [${noteAdsr().join(", ")}]
    filtertable: [{ cutoff: ${slider("cutoff")}Hz, resonance: 8, type: lowpass }]
voices:
  - { id: 1, instrument: bass, patterns: { one: { length: 1, bars: 1, groove: "C2 - - -" } } }
timeline:
  - { section: Note, bars: 1, layers: { v1: one } }
end: { hold_beats: 0, release: true }
`;

let noteTurn = 0;
let drawnNote;
async function playNote() {
  const turn = ++noteTurn;
  const built = await compilerCall("build", { source: noteScore() });
  if (turn !== noteTurn) return;
  await player.play(trackOf("note", built));
  const rendered = await player.render(built.sid, 4);
  if (turn !== noteTurn) return;
  drawnNote = { samples: rendered.voices[0], adsr: noteAdsr(), rate: player.sampleRate() };
  drawNote();
}

function drawNote() {
  if (!drawnNote) {
    for (const id of ["#note-whole", "#note-zoom"]) {
      const { g, width, height, ratio } = fit($(id));
      g.font = `${13 * ratio}px "IBM Plex Mono", monospace`;
      g.textAlign = "center";
      g.fillStyle = "#8f8da3";
      g.fillText("Press “Play the note” to draw it.", width / 2, height / 2 - 10 * ratio);
    }
    return;
  }
  const { samples, adsr: [a, d, , r], rate } = drawnNote;
  const total = samples.length / rate;
  const gate = 1; // one beat at tempo 60
  const attackEnd = ATTACK_MS[a] / 1000 / total;
  const marks = attackEnd < 0.04 ? [{ at: 0, text: "" }, { at: attackEnd, text: "A D" }] : [{ at: 0, text: "A" }, { at: attackEnd, text: "D" }];
  const sustainAt = (ATTACK_MS[a] + FALL_MS[d]) / 1000;
  if (sustainAt < gate) marks.push({ at: sustainAt / total, text: "S" });
  marks.push({ at: gate / total, text: `R ${milliseconds(FALL_MS[r])}` });
  drawWave($("#note-whole"), samples, { marks });
  drawWave($("#note-zoom"), samples, { from: Math.round(rate * 0.3), count: Math.round((rate * 4) / 65.41) });
}

toggle("note", $("#note-play"), playNote);
for (const input of $$("#one-note input")) {
  input.addEventListener("input", noteValues);
  input.addEventListener("change", async () => {
    try {
      player.unlock();
      await playNote();
    } catch (error) {
      fail(error.message);
    }
  });
}
noteValues();
addEventListener("resize", drawNote);
drawNote();

// ---- one voice, a chord --------------------------------------------------------------

const FRAMES = [25, 12, 6, 3, 2, 1];
const chordLine = () => `chord: { type: arpeggio, notes: [C4, E4, G4], frame_rate: ${FRAMES[slider("speed")]} }`;
const chordScore = () => `sidwave: 1.7
title: One voice, a chord
tempo: 60
voices:
  - id: 1
    waveform: pulse
    pulse_width: 0.3
    adsr: [0, 0, 12, 6]
    patterns:
      ${chordLine().replace(" }", ", length: 4, bars: 1 }")}
timeline:
  - { section: Chord, bars: 2, layers: { v1: chord } }
`;

function chordValues() {
  const frames = FRAMES[slider("speed")];
  const perSecond = 50.12 / frames; // video frames of a PAL C64 per second
  $("#o-speed").textContent = `${frames} frame${frames === 1 ? "" : "s"} a note = ${perSecond.toFixed(perSecond < 10 ? 1 : 0)} notes a second`;
  $("#chord-code").textContent = chordLine();
}

function lightChord(regs) {
  const playing = regs && player.current?.key === "chord";
  const value = playing ? regs[0] | (regs[1] << 8) : 0;
  for (const note of $$(".notes span")) note.classList.toggle("lit", Math.abs(value - Number(note.dataset.note)) < 100);
}

const strip = createFrameStrip($("#frames"), [{ name: "C", value: 4455 }, { name: "E", value: 5613 }, { name: "G", value: 6675 }]);
strip.paint();
addEventListener("resize", () => strip.paint());

async function playChord() {
  strip.clear();
  await player.play(trackOf("chord", await compilerCall("build", { source: chordScore() })));
}
toggle("chord", $("#chord-play"), playChord);
$("#speed").addEventListener("input", chordValues);
$("#speed").addEventListener("change", () => {
  if (player.current?.key === "chord" && player.state === "playing") playChord().catch((error) => fail(error.message));
});
chordValues();

// ---- raster time ----------------------------------------------------------------------

const costs = JSON.parse($("#raster-data").textContent);
const pick = $("#raster-song");
// The part of a PAL frame an emulator shows: raster lines 16 to 287, 384 pixels wide; the screen window is 320 x 200
// pixels from line 51. Colours: VIC-II blue, light blue and yellow.
const VIC = { blue: "#2e2c9b", lightBlue: "#706deb", yellow: "#edf171" };
function drawRaster() {
  const song = costs[pick.selectedIndex];
  const perFrame = song.cycles * song.calls;
  const lines = perFrame / 63;
  const share = Math.round((perFrame / 19656) * 100);
  const count = Math.ceil(lines);
  $("#raster-text").textContent = lines > 312
    ? `${song.title} needs up to ${perFrame.toLocaleString("en-US")} cycles a frame, more than the 19,656 a PAL frame has. It needs a faster machine, such as an Ultimate 64 or a C64 Ultimate.`
    : `${song.title}: at most ${perFrame.toLocaleString("en-US")} of 19,656 cycles, ${count} of 312 raster lines, ${share} % of the frame.`;
  const canvas = $("#frame");
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  const line = height / 272;
  g.fillStyle = VIC.lightBlue;
  g.fillRect(0, 0, width, height);
  g.fillStyle = VIC.yellow;
  const whole = Math.min(272, Math.floor(lines));
  g.fillRect(0, 0, width, whole * line);
  // The call returns in the middle of a raster line.
  if (whole < 272) g.fillRect(0, whole * line, width * (lines - Math.floor(lines)), line);
  g.fillStyle = VIC.blue;
  g.fillRect(width / 12, 35 * line, (width * 5) / 6, 200 * line);
  g.fillStyle = "#ffffff";
  g.textAlign = "center";
  g.font = '64px "IBM Plex Mono", monospace';
  g.fillText(`${share} %`, width / 2, height / 2 - 8);
  g.font = '36px "IBM Plex Mono", monospace';
  g.fillText(`${count} of 312 raster lines`, width / 2, height / 2 + 52);
  g.fillText(`music: ${song.title}`, width / 2, height / 2 + 102, (width * 5) / 6 - 24);
}
pick.addEventListener("change", drawRaster);
drawRaster();
document.fonts.load('36px "IBM Plex Mono"').then(drawRaster, () => {});

// ---- your own SID file ------------------------------------------------------------------

let ownSid;
toggles.set("own", { button: $("#sid-play"), label: "Play it" });
$("#sid-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  const list = $("#sid-fields");
  $("#sid-info").hidden = false;
  list.replaceChildren();
  const row = (name, value) => {
    const term = document.createElement("dt");
    const data = document.createElement("dd");
    term.textContent = name;
    data.textContent = value;
    list.append(term, data);
  };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const info = await compilerCall("header", { bytes });
    const hex = (n) => `$${n.toString(16).toUpperCase().padStart(4, "0")}`;
    row("Format", `${info.type} version ${info.version}`);
    row("Name", info.name || "(empty)");
    row("Author", info.author || "(empty)");
    row("Released", info.released || "(empty)");
    row("Songs", `${info.songs}, starting with ${info.startSong}`);
    row("Clock and SID", `${info.clock}, ${info.model}`);
    row("Load, init, play", `${hex(info.loadAddress)}, ${hex(info.initAddress)}, ${hex(info.playAddress)}`);
    if (info.warnings.length) row("Warnings", info.warnings.join("; "));
    ownSid = { key: "own", sid: bytes, title: info.name || file.name, duration: 600, loops: false, loopSeconds: 0, meta: {} };
    $("#sid-play").hidden = false;
  } catch (error) {
    ownSid = undefined;
    $("#sid-play").hidden = true;
    row("Not a SID file", error.message);
  }
});
$("#sid-play").addEventListener("click", async () => {
  if (player.current?.key === "own" && player.state !== "stopped") return player.stop();
  try {
    player.unlock();
    await player.play(ownSid);
  } catch (error) {
    fail(error.message);
  }
});

$("#copy").addEventListener("click", async (event) => {
  try {
    await navigator.clipboard.writeText($("#cmd").textContent);
    event.target.textContent = "Copied";
  } catch {
    getSelection().selectAllChildren($("#cmd"));
  }
});
