// Open files as editable scores and keep the original SID available for playback.
import { LABELS, OPEN } from "../offered.mjs";
import { createCode } from "./code.js";
import { compilerCall, trackOf } from "./compiler-client.js";
import { blocks, playingLines } from "./lines.js";

const SHOWN = 5;
const RECOVER_SECONDS = 10;
const RECOVER_TIMEOUT = 30_000;
const CLI = "try sidsource reconstruct --audible file.sid";
/** The largest file that the converters of the command line take. */
const MAX_BYTES = 16 * 1024 * 1024;

export function createBring({ player, fail, download }) {
  const $ = (selector) => document.querySelector(selector);
  const status = $("#bring-status");
  const code = createCode($("#brought-score"));
  const editor = code.textarea;
  const play = $("#brought-play");
  const sidPlay = $("#sid-play");
  const example = $("#example");
  const cancel = $("#recover-cancel");
  let name = "song"; // of the opened file, without its extension
  let latest; // { source, built }
  let found;
  let asked = 0;
  let ownSid;
  let recovery;
  let typing;
  let playRequest = 0;

  const say = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle("error", error);
  };

  function listLosses(losses, title, empty = "The import reports no losses.") {
    const list = $("#loss-list");
    const all = $("#loss-all");
    $("#losses").hidden = false;
    $("#losses-title").textContent = losses.length ? title : empty;
    list.replaceChildren(...losses.map(({ severity, text }, i) => {
      const item = document.createElement("li");
      const word = document.createElement("b");
      if (severity) {
        word.textContent = severity === "approx" ? "changed" : severity;
        item.append(word, " ");
      }
      item.append(text);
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
    ownSid = { key: "own", sid: bytes, songIndex: info.startSong - 1, title: info.name || file, duration: 600, loops: false, loopSeconds: 0, meta: {} };
    $("#sid-info").hidden = false;
  }

  function stopRecovery() {
    if (!recovery) return;
    recovery.worker.terminate();
    clearTimeout(recovery.timer);
    recovery = undefined;
    cancel.hidden = true;
  }

  cancel.addEventListener("click", () => {
    stopRecovery();
    say("Recovery cancelled.");
  });

  function showScore(source, built) {
    latest = { source, built };
    editor.value = source;
    // Recovery can produce thousands of lines. Use the native editor without per-frame line marks.
    found = ownSid ? undefined : blocks(source);
    $("#brought").hidden = false;
    editor.scrollTop = 0;
    editor.scrollLeft = 0;
    code.mark("playing", []);
  }

  function recover(bytes, info) {
    say(`Tracing the first ${RECOVER_SECONDS} seconds…`);
    const worker = new Worker(new URL("recover.worker.js", import.meta.url), { type: "module" });
    const ended = (message) => {
      if (recovery?.worker !== worker) return;
      stopRecovery();
      say(message, true);
    };
    const failed = () => ended(`Score recovery failed, so ${CLI} on the command line.`);
    const timer = setTimeout(() => ended(`Score recovery timed out, so ${CLI} on the command line.`), RECOVER_TIMEOUT);
    recovery = { worker, timer };
    cancel.hidden = false;
    worker.onmessage = ({ data }) => {
      if (recovery?.worker !== worker) return;
      if (data.type === "progress") return say(data.text);
      if (data.type !== "score") return failed();
      stopRecovery();
      const note = $("#recovered-note");
      note.textContent = `First ${RECOVER_SECONDS} seconds of song ${info.startSong}. This score was recovered from playback without the composer’s source and can sound different.`;
      note.hidden = false;
      showScore(data.score, data.built);
      listLosses(data.losses.map((text) => ({ text })), "Recovery limits", "The recovery report lists no losses.");
      say("Score recovered.");
    };
    worker.onerror = (event) => {
      event.preventDefault();
      failed();
    };
    worker.onmessageerror = failed;
    worker.postMessage({ bytes, seconds: RECOVER_SECONDS });
  }

  async function open(file, read, size = 0) {
    const turn = ++asked;
    playRequest++;
    stopRecovery();
    clearTimeout(typing);
    const dot = file.lastIndexOf(".");
    const extension = file.slice(dot).toLowerCase();
    const format = OPEN.find((id) => LABELS[id].extension === extension);
    if (["own", "brought"].includes(player.current?.key) && player.state !== "stopped") player.stop();
    $("#sid-info").hidden = true;
    $("#brought").hidden = true;
    $("#recovered-note").hidden = true;
    ownSid = latest = undefined;
    if (!format && extension !== ".sid") {
      return say(`Choose a ${[OPEN.map((id) => LABELS[id].extension).join(", "), ".sid"].filter(Boolean).join(" or ")} file.`, true);
    }
    const tooLarge = `${file} is larger than ${MAX_BYTES / 1024 / 1024} MiB, the most this page opens.`;
    if (size > MAX_BYTES) return say(tooLarge, true);
    say(`Reading ${file}…`);
    try {
      const bytes = new Uint8Array(await read());
      if (turn !== asked) return;
      if (bytes.length > MAX_BYTES) return say(tooLarge, true);
      name = file.slice(0, dot);
      if (!format) {
        const info = await compilerCall("header", { bytes });
        if (turn !== asked) return;
        showSid(info, bytes, file);
        recover(bytes, info);
        return;
      }
      const built = await compilerCall("import", { bytes, name: file, format });
      if (turn !== asked) return;
      showScore(built.source, built);
      listLosses(built.losses, "Changed or lost on the way in");
      say(`${file} is now a score.`);
    } catch (error) {
      if (turn !== asked) return;
      stopRecovery();
      if (error.stopped) say(error.message, true);
      else if (extension === ".sid") say(`Could not recover this SID file, so ${CLI} on the command line.`, true);
      else say(`SIDSource cannot read ${file} as a ${LABELS[format].name} file.`, true);
    }
  }

  const openFile = (file) => file && open(file.name, () => file.arrayBuffer(), file.size);
  $("#song-file").addEventListener("change", (event) => {
    openFile(event.target.files[0]);
    event.target.value = "";
  });
  const zone = $("#bring");
  zone.addEventListener("dragover", (event) => { event.preventDefault(); });
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    openFile(event.dataTransfer.files[0]);
  });
  example.hidden = !example.dataset.file;
  example.addEventListener("click", () => open(example.dataset.file.split("/").at(-1), async () => {
    const response = await fetch(example.dataset.file);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.arrayBuffer();
  }));

  /** The score as it is in the editor, compiled; undefined, and why, when it has a mistake. */
  async function compile() {
    const turn = asked;
    const source = editor.value;
    if (latest?.source === source) return latest.built;
    try {
      const built = await compilerCall("build", { source, plain: Boolean(ownSid) });
      if (turn !== asked || source !== editor.value) return undefined;
      latest = { source, built };
      say("Compiled.");
      return built;
    } catch (error) {
      if (turn === asked && source === editor.value) say(`The compiler stopped: ${error.message.replace(/^Invalid SIDSOURCE at /, "")}`, true);
      return undefined;
    }
  }

  const sounding = (key) => player.current?.key === key && player.state !== "stopped";
  async function toggle(key, track) {
    const request = ++playRequest;
    if (sounding(key)) return player.stop();
    try {
      player.unlock();
      const next = await track();
      if (!next || request !== playRequest) return;
      const comparing = ownSid && (sounding("own") || sounding("brought"));
      const horizon = key === "brought" ? next.duration : latest?.built.duration;
      const start = comparing && player.seconds < Math.min(RECOVER_SECONDS, horizon) ? player.seconds : 0;
      await player.play(next, { start });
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

  editor.addEventListener("input", () => {
    if (!ownSid) found = blocks(editor.value);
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
      // Another file may be opened while the export runs: it keeps the name and the text of the page.
      const turn = asked;
      const file = `${name}${extension}`;
      try {
        const written = await compilerCall("export", { source: editor.value, format });
        download(file, written.bytes);
        if (turn !== asked) return;
        listLosses(written.losses, `Changed or lost in the ${extension} file`);
        say(`Exported ${file}.`);
      } catch (error) {
        if (turn !== asked) return;
        say(`This score does not fit a ${label} file: ${error.message.split("\n")[0]}.`.replace("..", "."), true);
      }
    });
  }
  $("#brought-yaml").addEventListener("click", () => download(`${name}.yaml`, editor.value));
  for (const button of document.querySelectorAll("#brought [data-build]")) {
    button.addEventListener("click", async () => {
      const file = `${name}.${button.dataset.build}`;
      const built = await compile();
      if (built) download(file, built[button.dataset.build]);
    });
  }

  player.onChange((kind) => {
    if (kind === "state") {
      play.textContent = sounding("brought") ? "Stop score" : "Play score";
      sidPlay.textContent = sounding("own") ? "Stop original" : "Play it";
      if (!sounding("brought")) code.mark("playing", []);
    } else if (kind === "frame" && found && player.current?.key === "brought") {
      code.mark("playing", playingLines(found, player.current.meta.map, player.seconds));
    }
  });
  new ResizeObserver(() => code.paint()).observe(editor);
}
