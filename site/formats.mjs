// What the page says about formats follows the list in offered.mjs, checked against the converter's own registry.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { EXPORT, LABELS, OPEN } from "./offered.mjs";

const cli = fileURLToPath(new URL("../sidsource/bin/sidsource.js", import.meta.url));
const html = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function formats() {
  return JSON.parse(execFileSync(process.execPath, [cli, "formats", "--json"], { encoding: "utf8" }));
}

/** The trackers named in one sentence: "GoatTracker, SID-Wizard or SID Factory II". */
const either = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0]);

export function beside() {
  const trackers = OPEN.filter((id) => id !== "midi").map((id) => LABELS[id].name);
  if (!trackers.length) return "Write a tune as text. Hear it here, then take it to your C64.";
  return `Works beside your tracker: open a ${either(trackers)} song, hear it, change it as text.`;
}

export const accept = () => [...OPEN.map((id) => LABELS[id].extension), ".sid"].join(",");

export const exportButtons = () => EXPORT
  .map((id) => `      <button type="button" data-export="${id}">Export ${LABELS[id].extension}</button>`).join("\n");

/** What goes in, the score, and what comes out. Throws where the converter cannot go the way the picture shows. */
export function flow() {
  if (!OPEN.length) return "";
  const all = formats().result.formats;
  const check = (id, way) => {
    const found = all.find((f) => f.id === id);
    if (!found?.[way]) throw new Error(`the page offers to ${way} ${id}, which this version cannot`);
  };
  OPEN.forEach((id) => check(id, "read"));
  [...EXPORT, "sid", "prg"].forEach((id) => check(id, "write"));
  const item = (id) => `<li>${html(LABELS[id].name)} <code>${LABELS[id].extension}</code></li>`;
  return `  <div class="flow">
    <div><h3 id="h-in">In</h3><ul aria-labelledby="h-in">${OPEN.map(item).join("")}</ul></div>
    <p class="arrow" aria-hidden="true">→</p>
    <p class="hub">Score<code>.yaml</code></p>
    <p class="arrow" aria-hidden="true">→</p>
    <div><h3 id="h-out">Out</h3><ul aria-labelledby="h-out">${EXPORT.map(item).join("")}<li>SID <code>.sid</code></li><li>C64 program <code>.prg</code></li><li>Player for a game</li></ul></div>
  </div>`;
}
