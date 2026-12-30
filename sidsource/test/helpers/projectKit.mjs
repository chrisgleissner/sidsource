// GoatTracker songs assembled from a description, from the file layout of GoatTracker 2.77 (src/gsong.c), so that a test
// can renumber, share, drop and add elements. Nothing here uses the SIDWave parser or a project reader.
const field = (text, size) => Array.from({ length: size }, (_, i) => (i < text.length ? text.charCodeAt(i) : 0));
export const C4 = 0x60 + 48;
/** A pattern of `rows` rows with `notes`: [row, note, instrument, command, data]. The end row is appended. */
export const pattern = (notes, rows = 4) => {
  const out = Array.from({ length: rows }, () => [0xbd, 0, 0, 0]);
  for (const [row, note, instrument = 0, command = 0, data = 0] of notes) out[row] = [note, instrument, command, data];
  return out;
};
export const instrument = (name, { ad = 0x09, sr = 0xa4, wave = 1, pulse = 0, filter = 0, speed = 0, delay = 0, gate = 2, first = 9 } = {}) =>
  ({ fields: [ad, sr, wave, pulse, filter, speed, delay, gate, first], name });

export const BASE = () => ({
  title: "Fixture", author: "Tester", copyright: "",
  subtunes: [[[0, 1], [2], [2]]],
  instruments: [instrument("lead"), instrument("bass", { wave: 3, pulse: 1 })],
  wave: [[0x11, 0], [0xff, 0], [0x41, 0], [0xff, 0]],
  pulse: [[0x88, 0], [0xff, 0]],
  filter: [],
  speed: [],
  patterns: [pattern([[0, C4, 1], [2, C4 + 4]]), pattern([[0, C4 - 24, 2], [2, 0xbe]]), pattern([])],
});

export function sng(song) {
  const out = [...Buffer.from("GTS5"), ...field(song.title, 32), ...field(song.author, 32), ...field(song.copyright, 32), song.subtunes.length];
  // `restarts` holds the loop position of each order list, in the order of the lists; the default is 0.
  for (const [i, list] of song.subtunes.flat().entries()) out.push(list.length + 1, ...list, 0xff, song.restarts?.[i] ?? 0);
  out.push(song.instruments.length);
  for (const i of song.instruments) out.push(...i.fields, ...field(i.name, 16));
  for (const table of [song.wave, song.pulse, song.filter, song.speed]) out.push(table.length, ...table.map((r) => r[0]), ...table.map((r) => r[1]));
  out.push(song.patterns.length);
  for (const rows of song.patterns) out.push(rows.length + 1, ...rows.flat(), 0xff, 0, 0, 0);
  return Uint8Array.from(out);
}
