// The formats section comes from the converter's own registry, so that it lists what this version reads and writes.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../sidwave/bin/sidwave.js", import.meta.url));
const html = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const MAIN = ["goattracker", "sidwizard", "cheesecutter", "sf2", "furnace", "midi", "musicxml"];

export function formats() {
  return JSON.parse(execFileSync(process.execPath, [cli, "formats", "--json"], { encoding: "utf8" }));
}

export function formatNames() {
  const data = formats();
  const all = data.result.formats;
  const word = (value) => (value === true || value === "yes" ? "yes" : value === "approx" || value === "approximate" ? "approximately" : "no");
  const main = MAIN.map((id) => all.find((f) => f.id === id));
  if (main.some((f) => word(f.read) !== "yes" || word(f.write) !== "yes")) throw new Error("a format named as read and written is not");
  const names = (f) => f.name.replace(/ (2\.x )?(song|module|File)$/i, "").replace("Standard MIDI", "MIDI");
  return `  <ul class="formats">${main.map((f) => `<li>${html(names(f))}</li>`).join("")}</ul>`;
}
