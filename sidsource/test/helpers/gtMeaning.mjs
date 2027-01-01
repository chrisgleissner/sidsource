// What a GoatTracker song plays, independent of how its patterns, instruments and table rows are numbered. Two songs with
// the same meaning differ only in what gt2reloc does not keep. Written from gplay.c and greloc.c of GoatTracker 2.77,
// without the decoder under test.
const COMMAND_TABLE = { 1: 3, 2: 3, 3: 3, 4: 3, 8: 0, 9: 1, 10: 2, 14: 3 };

/** The rows that a table program runs from `pointer`, with jumps as the position they go back to. */
function program(song, table, pointer, seen = new Set()) {
  if (!pointer) return null;
  if (table === 3) return [song.ltable[3][pointer - 1], song.rtable[3][pointer - 1]];
  const out = [], at = new Map(), jumps = new Set();
  for (let row = pointer - 1; row < 255;) {
    if (at.has(row)) return [...out, ["loop", at.get(row)]];
    const l = song.ltable[table][row], r = song.rtable[table][row];
    if (l === 0xff) {
      if (!r) return [...out, ["stop"]];
      // A jump that leads back to itself through jumps only runs no further step.
      if (jumps.has(row)) return [...out, ["loop", out.length]];
      jumps.add(row);
      row = r - 1;
      if (at.has(row)) return [...out, ["loop", at.get(row)]];
      continue;
    }
    at.set(row, out.length);
    jumps.clear();
    out.push(step(song, table, l, r, seen));
    row++;
  }
  return out;
}

function step(song, table, l, r, seen) {
  if (table === 0) {
    if (l >= 0xf0) return [l, argument(song, l & 0x0f, r, seen)];
    // A silent wave of 0 and no wave change are the same without wave delays.
    return [l === 0xe0 ? 0 : l, r];
  }
  if (table === 1) return [l, r];
  // Only the passband bits of a filter setting are used; cutoff and modulation rows are kept.
  return l >= 0x80 ? [l === 0x80 ? 0x80 : 0x80 | (l & 0x70), r] : [l, r];
}

function argument(song, command, data, seen) {
  const table = COMMAND_TABLE[command];
  if (table === undefined) return data;
  const key = `${table}:${data}`;
  if (seen.has(key)) return "again";
  return program(song, table, data, new Set([...seen, key]));
}

function instrument(song, number) {
  const i = song.instruments[number];
  const [wave, pulse, filter, speed] = i.ptr;
  return JSON.stringify([i.ad, i.sr, i.firstwave, i.gatetimer & 0x40 ? i.gatetimer & 0x7f : i.gatetimer,
    program(song, 0, wave), program(song, 1, pulse), program(song, 2, filter),
    i.vibdelay && speed ? [i.vibdelay, program(song, 3, speed)] : null]);
}

function pattern(song, number, { authorInfo }) {
  const rows = song.patterns[number], out = [];
  let current = 0;
  for (let at = 0; at * 4 < rows.length && rows[at * 4] !== 0xff; at++) {
    let [note, inst, command, data] = rows.subarray(at * 4, at * 4 + 4);
    // An instrument that is named again is left out by the packer.
    const change = inst && inst !== current ? instrument(song, inst) : "";
    if (inst) current = inst;
    if (command === 13 && data > 15 && !authorInfo) command = data = 0;
    if (command === 15 && (data & 0x7f) === 2) data++;
    out.push(`${note} ${change} ${command} ${JSON.stringify(argument(song, command, data, new Set()))}`);
  }
  return out.join("|");
}

/** Per subsong and channel: the entries of the order list and where it restarts. */
export function meaning(song, { authorInfo = false } = {}) {
  const cache = new Map();
  const rows = (number) => { if (!cache.has(number)) cache.set(number, pattern(song, number, { authorInfo })); return cache.get(number); };
  return song.songs.map((lists) => lists.map((list) => {
    const entries = Array.from(list.subarray(0, list.length - 2), (e) => (e < 0xd0 ? rows(e) : e));
    return [...entries, "restart", list[list.length - 1]];
  }));
}
