// Where things stand in the text of a score, by indentation: the editor marks and jumps by line.

const depth = (line) => line.length - line.trimStart().length;

/** The last line of the block that the line `first` opens. */
function end(lines, first) {
  let last = first;
  for (let i = first + 1; i < lines.length; i++) {
    if (!lines[i].trim() || lines[i].trimStart().startsWith("#")) continue;
    if (depth(lines[i]) <= depth(lines[first])) break;
    last = i;
  }
  return last;
}

/**
 * Line numbers from 0. `instruments`: name → [first, last]. `patterns`: "voice:name" → { range, bars }, where bars
 * holds the line of each bar of a groove written as a list. `tables`: name → [instrument, line] in file order.
 */
export function blocks(text) {
  const lines = text.split("\n");
  const found = { instruments: new Map(), patterns: new Map(), tables: { wavetable: [], pulsetable: [], filtertable: [] }, order: -1 };
  let top = "";
  let voice = -1;
  let inPatterns = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = depth(line);
    const key = /^([\w-]+):/.exec(trimmed)?.[1];
    if (indent === 0 && key) {
      top = key;
      if (key === "timeline") found.order = i;
      continue;
    }
    if (top === "instruments" && indent === 2 && key) found.instruments.set(key, [i, end(lines, i)]);
    if (top === "instruments") {
      for (const table of Object.keys(found.tables)) {
        if (new RegExp(`(^|[{ ,])${table}:`).test(trimmed)) found.tables[table].push([[...found.instruments.keys()].at(-1), i]);
      }
    }
    if (top !== "voices") continue;
    if (trimmed.startsWith("- ")) { voice++; inPatterns = 0; }
    if (trimmed === "patterns:") inPatterns = indent;
    else if (inPatterns && indent === inPatterns + 2 && key) {
      const range = [i, end(lines, i)];
      const bars = [];
      for (let k = i + 1, list = false; k <= range[1]; k++) {
        const item = lines[k].trimStart();
        if (item === "groove:") list = true;
        else if (list && item.startsWith("- ") && !item.startsWith("- {")) bars.push(k);
        else if (!item.startsWith("- ")) list = false;
      }
      found.patterns.set(`${voice}:${key}`, { range, bars });
    }
  }
  return found;
}

/** The lines of `after` that are not in `before`, in order (longest common subsequence). */
export function addedLines(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  const length = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let k = b.length - 1; k >= 0; k--) length[i][k] = a[i] === b[k] ? length[i + 1][k + 1] + 1 : Math.max(length[i + 1][k], length[i][k + 1]);
  }
  const added = [];
  for (let i = 0, k = 0; k < b.length;) {
    if (a[i] === b[k]) { i++; k++; }
    else if (i < a.length && length[i + 1][k] >= length[i][k + 1]) i++;
    else added.push(k++);
  }
  return added;
}

const range = ([first, last]) => Array.from({ length: last - first + 1 }, (_, i) => first + i);

/** The lines that sound at `seconds`: the current bar or pattern of each voice and the instrument of its note. */
export function playingLines(found, map, seconds) {
  const lines = new Set();
  map?.forEach((bars, voice) => {
    const bar = bars.findLast((b) => b.start <= seconds + 0.001);
    if (!bar?.pattern) return;
    const pattern = found.patterns.get(`${voice}:${bar.pattern}`);
    if (pattern) {
      const line = pattern.bars[bar.index];
      for (const n of line === undefined ? range(pattern.range) : [line]) lines.add(n);
    }
    const sound = bar.entries?.findLast((e) => e.start <= seconds + 0.001)?.sound;
    const instrument = found.instruments.get(sound);
    if (instrument) for (const n of range(instrument)) lines.add(n);
  });
  return [...lines].sort((x, y) => x - y);
}
