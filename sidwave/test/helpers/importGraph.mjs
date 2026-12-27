// The modules that a source file reaches through relative imports, for the independence rule of native adapters (V51).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));

/** Paths relative to `src` of `entry` and everything it imports, statically or with `import()`. */
export function importGraph(entry) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.[^"']*)["']/g)) {
      visit(path.resolve(path.dirname(file), m[1].replace(/\.js$/, ".ts")));
    }
  };
  visit(path.join(SRC, entry));
  return [...seen].map((f) => path.relative(SRC, f));
}

/** Importers, exporters and tracker parsers of SIDWave. */
export const FORBIDDEN_FOR_ADAPTERS = /^interchange\/|^reconstruct\/|^sidwave(Compiler)?\.ts$|^cli/;
