// The five versions of eight bars of the headline song, from the lead alone to the passage as it is in the song. Each is
// made from the song's score by leaving fields, voices and drum hits out, so that none can differ from the song.
import { Document, isMap, isSeq, parse } from "yaml";

const BARS = 8;
/** The section whose first eight bars are the loop: the one the first view starts at. */
export const PASSAGE = "b";

export const STEPS = [
  { name: "Notes", line: "The lead alone, one plain waveform." },
  { name: "Voices", line: "Bass and chords join, still plain." },
  { name: "Envelopes and pulse tables", line: "Each instrument gets its envelope and pulse width." },
  { name: "Wave tables and drums", line: "Arpeggios, attacks, and drums on the free rows." },
  { name: "Filter and effects", line: "The passage exactly as it is in the song." },
];

/** The step from which a field of an instrument, a voice or a section is there. */
const SINCE = {
  waveform: 1,
  adsr: 3, pulsetable: 3, pulse_width: 3, hard_restart: 3, level: 3, volume: 3,
  wavetable: 4, loop: 4, source_note: 4,
  filtertable: 5, vibrato: 5, portamento: 5, sync: 5, filter: 5,
};
const since = (key) => SINCE[key] ?? 1;
const keep = (object, step) => Object.fromEntries(Object.entries(object).filter(([key]) => since(key) <= step));

/** The entries of one bar: notes, holds, rests, drum letters and bracketed chords, without the bar line. */
const tokens = (bar) => (bar.match(/\([^)]*\)\S*|\S+/g) ?? []).filter((t) => t !== "|");

/** The first eight bars of a pattern, one string a bar. */
function bars(pattern) {
  const groove = Array.isArray(pattern.groove) ? pattern.groove : pattern.groove.split("|");
  if (!groove.every((bar) => typeof bar === "string")) throw new Error("the passage has a pattern the build-up cannot cut");
  if (groove.length < BARS) throw new Error("the passage has fewer than eight bars");
  return groove.slice(0, BARS).map((bar) => tokens(bar));
}

/** The song's score reduced to its eight bars, with everything in it. */
function passage(song) {
  const section = song.sections[PASSAGE];
  const voices = song.voices.map((voice, v) => {
    const name = section.layers[`v${v + 1}`];
    const pattern = voice.patterns[name];
    if (!pattern) throw new Error(`voice ${v + 1} does not play one pattern in section ${PASSAGE}`);
    return { ...voice, patterns: { [name]: { ...pattern, groove: bars(pattern), bars: BARS } } };
  });
  // A sweep over the whole section is cut to the part of it that the eight bars hear.
  const sweep = section.filter?.cutoff;
  const share = BARS / section.bars;
  const filter = sweep && typeof sweep === "object"
    ? { cutoff: { from: sweep.from, to: sweep.from + (sweep.to - sweep.from) * share } }
    : section.filter;
  return { ...song, voices, sections: { [PASSAGE]: { ...section, bars: BARS, ...(filter ? { filter } : {}) } }, timeline: [PASSAGE] };
}

/** The version of step 1 to 5 as a plain object. */
function version(song, step) {
  const whole = passage(song);
  const kit = whole.kit ?? {};
  const used = new Set();
  const voices = whole.voices.filter((_, v) => step > 1 || v === 2).map((voice) => {
    const [name, pattern] = Object.entries(voice.patterns)[0];
    const groove = pattern.groove.map((bar) => {
      let silent = false;
      return bar.map((token) => {
        // Drums arrive with the wave tables that make them; until then their rows rest, holds included.
        if (step < 4 && kit[token]) { silent = true; return "-"; }
        if (token === "~") return silent ? "-" : token;
        silent = false;
        if (kit[token]) used.add(kit[token]);
        const named = /@([\w-]+)/.exec(token)?.[1];
        if (named) used.add(named);

        if (voice.instrument) used.add(voice.instrument);
        return token;
      });
    });
    return { ...keep(voice, step), patterns: { [name]: { ...pattern, groove: groove.map((bar, i) => `${bar.join(" ")}${i < BARS - 1 ? " |" : ""}`) } } };
  });
  const instruments = Object.fromEntries(Object.entries(whole.instruments)
    .filter(([name]) => used.has(name)).map(([name, instrument]) => [name, keep(instrument, step)]));
  const section = keep(whole.sections[PASSAGE], step);
  section.layers = Object.fromEntries(Object.entries(section.layers).filter(([key]) => step > 1 || key === "v3"));
  const { sidwave, title, tempo, mode, speed } = whole;
  const sids = whole.sids.map((sid) => keep(sid, step));
  return {
    sidwave, title, tempo, mode, speed, sids, instruments,
    ...(step >= 4 ? { kit: Object.fromEntries(Object.entries(kit).filter(([, name]) => used.has(name))) } : {}),
    voices, sections: { [PASSAGE]: section }, timeline: whole.timeline,
  };
}

/** The score as text: a line for each field of an instrument and for each bar of a pattern. */
function write(object) {
  const document = new Document(object);
  const flow = (node) => { if (isMap(node) || isSeq(node)) node.flow = true; };
  const entries = (key) => document.get(key)?.items ?? [];
  // The fields of an instrument and of a section each stand on one line.
  for (const key of ["instruments", "sections"]) for (const { value } of entries(key)) for (const field of value.items) flow(field.value);
  for (const sid of entries("sids")) flow(sid);
  flow(document.get("timeline"));
  return document.toString({ lineWidth: 0, flowCollectionPadding: false });
}

/** The five scores of the build-up, from the text of the headline song. */
export function buildup(source) {
  const song = parse(source);
  return STEPS.map((step, i) => ({ ...step, source: write(version(song, i + 1)) }));
}
