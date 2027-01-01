// Lists every field and fixed value of the SIDSource schema, for the check against the decision records (doc/adr/0022).
// Usage: node scripts/language-fields.mjs   prints the fields that doc/adr/language-fields.json does not
// assign, and the hashes of the schema for a new entry in `changes`.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const schemaPath = path.join(root, "sidsource", "data", "sound", "sidsource.schema.json");
export const fieldsPath = path.join(root, "doc", "adr", "language-fields.json");

/** Paths such as `$defs.instrument.adsr` for a field and `mode=PAL` for a fixed value. */
export function languageFields(schema) {
  const found = new Set();
  const visit = (node, at) => {
    if (Array.isArray(node)) { for (const item of node) visit(item, at); return; }
    if (!node || typeof node !== "object") return;
    for (const value of [...(node.enum ?? []), ...("const" in node ? [node.const] : [])]) found.add(`${at}=${value}`);
    for (const [key, value] of Object.entries(node)) {
      if (key === "properties" || key === "$defs") {
        for (const [name, child] of Object.entries(value)) {
          const next = key === "$defs" ? `$defs.${name}` : at ? `${at}.${name}` : name;
          if (key === "properties") found.add(next);
          visit(child, next);
        }
      } else if (!["enum", "const", "default", "examples", "description", "title", "required"].includes(key)) visit(value, at);
    }
  };
  visit(schema, "");
  return [...found].sort();
}

const WORDING = new Set(["description", "title", "examples", "$comment"]);
/** The schema with sorted keys. `structure` leaves out the texts; a field that is named like one, in `properties`, stays. */
function normalised(node, structure, names = false) {
  if (Array.isArray(node)) return node.map((item) => normalised(item, structure));
  if (!node || typeof node !== "object") return node;
  return Object.fromEntries(Object.keys(node).filter((key) => names || !structure || !WORDING.has(key)).sort()
    .map((key) => [key, normalised(node[key], structure, !names && ["properties", "$defs", "patternProperties"].includes(key))]));
}
const sha256 = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** `schema` changes with every edit, `structure` only with an edit that is more than wording. */
export const schemaHashes = (schema) => ({ schema: sha256(normalised(schema, false)), structure: sha256(normalised(schema, true)) });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { baseline, extensions } = JSON.parse(fs.readFileSync(fieldsPath, "utf8"));
  const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
  const known = new Set([...baseline.fields, ...Object.keys(extensions)]);
  const missing = languageFields(schema).filter((field) => !known.has(field));
  console.log(missing.length ? missing.join("\n") : "every field is assigned");
  console.log(JSON.stringify(schemaHashes(schema)));
}
