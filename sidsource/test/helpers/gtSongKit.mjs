// A GTS5 song built from parts, from the file layout of GoatTracker 2.77 (src/gsong.c).
export const C4 = 0x60 + 48, REST = 0xbd, OFF = 0xbe, ON = 0xbf;
const pad = (text, size) => Array.from({ length: size }, (_, i) => (i < size - 1 ? text.charCodeAt(i) || 0 : 0));
export const row = (note = REST, instrument = 0, command = 0, data = 0) => [note, instrument, command, data];
export const rows = (count, at = {}) => Array.from({ length: count }, (_, k) => at[k] ?? row());
export const LEAD = { ad: 0x09, sr: 0xa8, wp: 1, pp: 1, fp: 0, sp: 0, vd: 0, gt: 0x02, fw: 0x09, name: "lead" };

/** One pattern per voice; voice 1 plays two notes, the other voices rest. */
export const baseSong = () => ({
  ins: [{ ...LEAD }],
  wave: [[0x41, 0], [0xff, 0]], pulse: [[0x88, 0], [0xff, 0]], filter: [], speed: [],
  patterns: [rows(16, { 0: row(C4, 1), 8: row(C4 + 4, 1) }), rows(16), rows(16)],
});

/** `edit` changes a copy of the base song. `settings` appends the GTUltra settings block. */
export function sng(...edits) {
  const s = baseSong();
  for (const edit of edits) edit?.(s);
  const out = [...Buffer.from("GTS5"), ...pad("T", 32), ...pad("A", 32), ...pad("C", 32), 1];
  for (let voice = 0; voice < 3; voice++) out.push(2, voice, 0xff, 0);
  out.push(s.ins.length);
  for (const i of s.ins) out.push(i.ad, i.sr, i.wp, i.pp, i.fp, i.sp, i.vd, i.gt, i.fw, ...pad(i.name, 16));
  for (const table of [s.wave, s.pulse, s.filter, s.speed]) out.push(table.length, ...table.map((e) => e[0]), ...table.map((e) => e[1]));
  out.push(s.patterns.length);
  for (const pattern of s.patterns) out.push(pattern.length + 1, ...pattern.flat(), 0xff, 0, 0, 0);
  if (s.settings) {
    const { ntsc = 0, model = 0, adsr = 0x0f00, multiplier = 1 } = s.settings;
    const word = (v) => [v & 255, (v >> 8) & 255, 0, 0];
    out.push(0x1f, 0, 0, 0, ntsc, model, ...word(adsr), ...word(multiplier), ...word(3));
  }
  return Buffer.from(out);
}

/** Sets row `at` of the pattern of voice `voice` (0-based). */
export const put = (voice, at, ...cell) => (s) => { s.patterns[voice][at] = row(...cell); };
export const instrument = (patch) => (s) => { Object.assign(s.ins[0], patch); };
