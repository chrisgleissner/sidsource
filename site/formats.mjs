// The formats section comes from the converter's own registry, so that it lists what this version reads and writes.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../sidwave/bin/sidwave.js", import.meta.url));
const html = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const MAIN = ["goattracker", "sidwizard", "cheesecutter", "sf2", "furnace", "midi", "musicxml"];

export function formats() {
  return JSON.parse(execFileSync(process.execPath, [cli, "formats", "--json"], { encoding: "utf8" }));
}

export function formatsTable() {
  const data = formats();
  const all = data.result.formats;
  const word = (value) => (value === true || value === "yes" ? "yes" : value === "approx" || value === "approximate" ? "approximately" : "no");
  const main = MAIN.map((id) => all.find((f) => f.id === id));
  if (main.some((f) => word(f.read) !== "yes" || word(f.write) !== "yes")) throw new Error("a format named as read and written is not");
  const names = (f) => f.name.replace(/ (2\.x )?(song|module|File)$/i, "").replace("Standard MIDI", "MIDI");
  return `  <p>Read and written:</p>
  <ul class="formats">${main.map((f) => `<li>${html(names(f))}</li>`).join("")}</ul>
  <details>
    <summary>Show all ${all.length} formats</summary>
    <div class="table"><table>
      <thead><tr><th scope="col">Format</th><th scope="col">Read</th><th scope="col">Write</th></tr></thead>
      <tbody>${all.map((f) => `<tr><th scope="row">${html(f.name)}</th><td>${word(f.read)}</td><td>${word(f.write)}</td></tr>`).join("")}</tbody>
    </table></div>
  </details>`;
}
