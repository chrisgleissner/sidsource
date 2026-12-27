// "Bring a song you know": a tracker or MIDI file becomes a score in the browser, plays, and is written again. A SID
// file shows its header and plays.
import { EXPORT, LABELS, OPEN } from "../offered.mjs";
import { createCode } from "./code.js";
import { compilerCall, trackOf } from "./compiler-client.js";
import { blocks, playingLines } from "./lines.js";

const SHOWN = 5;

export function createBring({ player, fail, download }) {
  const $ = (selector) => document.querySelector(selector);
  const status = $("#bring-status");
  const code = createCode($("#brought-score"));
  const editor = code.textarea;
  const play = $("#brought-play");
  const sidPlay = $("#sid-play");
  const example = $("#example");
  let name = "song"; // of the opened file, without its extension
  let latest; // { source, built }
  let found;
  let asked = 0;
  let ownSid;

  const say = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle("error", error);
  };

  function listLosses(losses, title) {
    const list = $("#loss-list");
    const all = $("#loss-all");
    $("#losses").hidden = false;
    $("#losses-title").textContent = losses.length ? title : "The import reports no losses.";
    list.replaceChildren(...losses.map(({ severity, text }, i) => {
      const item = document.createElement("li");
      const word = document.createElement("b");
      word.textContent = severity === "approx" ? "changed" : severity;
      item.append(word, ` ${text}`);
      item.hidden = i >= SHOWN;
      return item;
    }));
    all.hidden = losses.length <= SHOWN;
    all.textContent = `Show all ${losses.length}`;
  }
  $("#loss-all").addEventListener("click", (event) => {
    for (const item of $("#loss-list").children) item.hidden = false;
    event.target.hidden = true;
  });

  function showSid(info, bytes, file) {
    const list = $("#sid-fields");
    list.replaceChildren();
    const row = (term, value) => {
      list.append(Object.assign(document.createElement("dt"), { textContent: term }), Object.assign(document.createElement("dd"), { textContent: value }));
    };
    const hex = (n) => `$${n.toString(16).toUpperCase().padStart(4, "0")}`;
    row("Format", `${info.type} version ${info.version}`);
    row("Name", info.name || "(empty)");
    row("Author", info.author || "(empty)");
    row("Released", info.released || "(empty)");
    row("Songs", `${info.songs}, starting with ${info.startSong}`);
    row("Clock and SID", `${info.clock}, ${info.model}`);
    row("Load, init, play", `${hex(info.loadAddress)}, ${hex(info.initAddress)}, ${hex(info.playAddress)}`);
    if (info.warnings.length) row("Warnings", info.warnings.join("; "));
    ownSid = { key: "own", sid: bytes, title: info.name || file, duration: 600, loops: false, loopSeconds: 0, meta: {} };
    $("#sid-info").hidden = false;
  }

  async function open(bytes, file) {
    const turn = ++asked;
    const dot = file.lastIndexOf(".");
    const extension = file.slice(dot).toLowerCase();
    const format = OPEN.find((id) => LABELS[id].extension === extension);
    if (["own", "brought"].includes(player.current?.key) && player.state !== "stopped") player.stop();
    $("#sid-info").hidden = true;
    $("#brought").hidden = true;
    ownSid = latest = undefined;
    if (!format && extension !== ".sid") {
      return say(`Choose a ${[OPEN.map((id) => LABELS[id].extension).join(", "), ".sid"].filter(Boolean).join(" or ")} file.`, true);
    }
    say(`Reading ${file}…`);
    try {
      if (!format) {
        const info = await compilerCall("header", { bytes });
        if (turn !== asked) return;
        showSid(info, bytes, file);
        return say(`${file}: a SID file is a player with its data, so there is no score to show.`);
      }
      const built = await compilerCall("import", { bytes, name: file, format });
      if (turn !== asked) return;
      name = file.slice(0, dot);
      latest = { source: built.source, built };
      editor.value = built.source;
      found = blocks(built.source);
      $("#brought").hidden = false;
      editor.scrollTop = 0;
      code.mark("playing", []);
      listLosses(built.losses, "Changed or lost on the way in");
      say(`${file} is now a score.`);
    } catch {
      if (turn === asked) say(`SIDWave cannot read ${file} as a ${format ? LABELS[format].name : "SID"} file.`, true);
    }
  }

  const openFile = async (file) => file && open(new Uint8Array(await file.arrayBuffer()), file.name);
  $("#song-file").addEventListener("change", (event) => openFile(event.target.files[0]));
  const zone = $("#bring");
  zone.addEventListener("dragover", (event) => { event.preventDefault(); });
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    openFile(event.dataTransfer.files[0]);
  });
  example.hidden = !example.dataset.file;
  example.addEventListener("click", async () => {
    try {
      const response = await fetch(example.dataset.file);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await open(new Uint8Array(await response.arrayBuffer()), example.dataset.file.split("/").at(-1));
    } catch {
      say("The example could not be loaded; check the connection.", true);
    }
  });

  /** The score as it is in the editor, compiled; undefined, and why, when it has a mistake. */
  async function compile() {
    const source = editor.value;
    if (latest?.source === source) return latest.built;
    try {
      const built = await compilerCall("build", { source });
      if (source !== editor.value) return undefined;
      latest = { source, built };
      say("Compiled.");
      return built;
    } catch (error) {
      if (source === editor.value) say(`The compiler stopped: ${error.message.replace(/^Invalid SIDWAVE at /, "")}`, true);
      return undefined;
    }
  }

  const sounding = (key) => player.current?.key === key && player.state !== "stopped";
  async function toggle(key, track) {
    if (sounding(key)) return player.stop();
    try {
      player.unlock();
      const next = await track();
      if (next) await player.play(next);
    } catch (error) {
      fail(error.message);
    }
  }
  const brought = async () => {
    const built = await compile();
    return built && trackOf("brought", built);
  };
  play.addEventListener("click", () => toggle("brought", brought));
  sidPlay.addEventListener("click", () => toggle("own", async () => ownSid));

  let typing;
  editor.addEventListener("input", () => {
    found = blocks(editor.value);
    code.mark("playing", []);
    clearTimeout(typing);
    typing = setTimeout(async () => {
      const at = player.seconds;
      const built = await compile();
      if (built && sounding("brought") && player.state === "playing") await player.play(trackOf("brought", built), { start: at % built.duration });
    }, 500);
  });

  for (const button of document.querySelectorAll("#brought [data-export]")) {
    button.addEventListener("click", async () => {
      const format = button.dataset.export;
      const { name: label, extension } = LABELS[format];
      try {
        const written = await compilerCall("export", { source: editor.value, format });
        download(`${name}${extension}`, written.bytes);
        listLosses(written.losses, `Changed or lost in the ${extension} file`);
        say(`Exported ${name}${extension}.`);
      } catch (error) {
        say(`This score does not fit a ${label} file: ${error.message.split("\n")[0]}.`.replace("..", "."), true);
      }
    });
  }
  for (const button of document.querySelectorAll("#brought [data-build]")) {
    button.addEventListener("click", async () => {
      const built = await compile();
      if (built) download(`${name}.${button.dataset.build}`, built[button.dataset.build]);
    });
  }

  player.onChange((kind) => {
    if (kind === "state") {
      play.textContent = sounding("brought") ? "Stop" : "Play";
      sidPlay.textContent = sounding("own") ? "Stop" : "Play it";
      if (!sounding("brought")) code.mark("playing", []);
    } else if (kind === "frame" && player.current?.key === "brought") {
      code.mark("playing", playingLines(found, player.current.meta.map, player.seconds));
    }
  });
  new ResizeObserver(() => code.paint()).observe(editor);
}
