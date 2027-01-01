// Writes plain data as YAML that fits in a line width: blocks for what a reader looks up by name, short values on one line,
// long ones wrapped at commas or, for note strings, at spaces and bar lines.
export const WIDTH = 120;

const PLAIN = /^[A-Za-z_$/~][\w#+\-./@!*$ ]*$/;
const RESERVED = /^(?:true|false|null|yes|no|on|off|~|-)$/i;

export function scalar(value: unknown): string {
  if (typeof value === "string") return PLAIN.test(value) && !RESERVED.test(value) && value !== "~" && !value.endsWith(" ") && !value.includes(" #") ? value : JSON.stringify(value);
  return String(value);
}

const entriesOf = (value: object): Array<[string, unknown]> => Object.entries(value).filter(([, v]) => v !== undefined);

/** The value on one line. */
export function flow(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(flow).join(", ")}]`;
  if (value && typeof value === "object") {
    const inner = entriesOf(value).map(([k, v]) => `${scalar(k)}: ${flow(v)}`).join(", ");
    return inner ? `{ ${inner} }` : "{}";
  }
  return scalar(value);
}

/** A long string as the lines of a folded block; a line ends after a bar line where one is near. */
function fold(text: string, pad: string): string[] {
  const lines: string[] = [];
  let words: string[] = [];
  const length = (list: string[]) => pad.length + list.join(" ").length;
  for (const word of text.split(" ")) {
    if (words.length && length([...words, word]) > WIDTH) {
      const bar = words.lastIndexOf("|");
      const cut = bar >= 0 && length(words.slice(0, bar + 1)) > WIDTH / 2 ? bar + 1 : words.length;
      lines.push(pad + words.slice(0, cut).join(" "));
      words = words.slice(cut);
    }
    words.push(word);
  }
  if (words.length) lines.push(pad + words.join(" "));
  return lines;
}

/**
 * A flow collection over several lines: items are packed, and an item too wide for a line is broken itself. `lead` is
 * what the first line holds before the collection beyond its indent, `tail` what follows its closing bracket.
 */
function wrap(value: object, indent: number, lead: number, tail: number): string[] {
  const list = Array.isArray(value);
  const pad = " ".repeat(indent);
  const items = list ? value.map((v) => ["", v] as const) : entriesOf(value).map(([k, v]) => [`${scalar(k)}: `, v] as const);
  const lines: string[] = [];
  let line = list ? "[" : "{";
  const used = () => indent + line.length + (lines.length ? 0 : lead);
  items.forEach(([key, v], i) => {
    const last = i === items.length - 1;
    const comma = last ? "" : ",";
    const text = key + flow(v) + comma;
    const closing = last ? 2 + tail : 0;
    const space = line.length === 1 && line !== " " ? 0 : 1;
    if (used() + space + text.length + closing <= WIDTH) { line += space ? ` ${text}` : text; return; }
    if (line.trim().length > 1) { lines.push(pad + line); line = " "; }
    if (typeof v === "string" && used() + 1 + text.length + closing > WIDTH) {
      // A quoted string may run over lines; each line break reads as the space it stands for.
      const words = (key + JSON.stringify(v) + comma).split(" ");
      line += line === " " ? " " : space ? " " : "";
      words.forEach((word, w) => {
        const after = w === words.length - 1 ? closing : 0;
        if (w && used() + 1 + word.length + after > WIDTH) { lines.push(pad + line); line = `  ${word}`; }
        else line += w ? ` ${word}` : word;
      });
      return;
    }
    if (used() + 1 + text.length + closing <= WIDTH || typeof v !== "object" || v === null) { line += line === " " ? ` ${text}` : text; return; }
    const opening = (line === " " ? "  " : `${line} `) + key;
    const inner = wrap(v as object, indent + 2, opening.length - 2 + (lines.length ? 0 : lead), last ? 2 + tail : 1);
    lines.push(pad + opening + inner[0]!.trimStart(), ...inner.slice(1));
    lines[lines.length - 1] += comma;
    line = " ";
  });
  const close = list ? "]" : "}";
  if (line.trim()) lines.push(`${pad}${line}${line.length === 1 ? "" : " "}${close}`);
  else lines[lines.length - 1] += ` ${close}`;
  return lines;
}

/** `head: value` at `indent`. `depth` levels of mappings are written as blocks even when they would fit on a line. */
export function emit(head: string, value: unknown, indent: number, depth = 0): string[] {
  const pad = " ".repeat(indent);
  const one = `${pad}${head} ${flow(value)}`;
  const container = value !== null && typeof value === "object";
  const mapping = container && !Array.isArray(value);
  if (one.length <= WIDTH && !(depth > 0 && mapping)) return [one];
  if (!container) {
    if (typeof value === "string" && !value.includes("\n")) return [`${pad}${head} >-`, ...fold(value, `${pad}  `)];
    return [one];
  }
  if (mapping && depth > 0) return [pad + head, ...entriesOf(value as object).flatMap(([k, v]) => emit(`${scalar(k)}:`, v, indent + 2, depth - 1))];
  // A mapping with note strings in it is a block, so that each string has its own lines.
  if (mapping && entriesOf(value as object).some(([k, v]) => k === "groove" || k === "layers" || k === "play" || (typeof v === "string" && indent + k.length + v.length + 4 > WIDTH))) {
    return [pad + head, ...entriesOf(value as object).flatMap(([k, v]) => emit(`${scalar(k)}:`, v, indent + 2))];
  }
  const lines = wrap(value as object, indent + 2, head.length + 1 - 2, 0);
  lines[0] = `${pad}${head} ${lines[0]!.trimStart()}`;
  return lines;
}
