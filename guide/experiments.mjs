// Each edit supplies both the replacement in the score and the code shown in the instruction.
// Prefixes and suffixes disambiguate repeated YAML without becoming part of the displayed edit.
const edit = (before, after, prefix = "", suffix = "", count = 1) => ({ before, after, prefix, suffix, count });

export function changedScore(source, edits) {
  for (const { before, after, prefix, suffix, count } of edits) {
    const match = prefix + before + suffix;
    if (!match || source.split(match).length - 1 !== count || before === after) {
      throw new Error(`Expected ${count} occurrence(s) for edit at ${JSON.stringify(match)}`);
    }
    source = source.replaceAll(match, () => prefix + after + suffix);
  }
  return source;
}

const bars = (count, tempo = 125.31) => count * 240 / tempo;

export const EXPERIMENTS = {
  "watch-tempo": {
    file: "02-first-sound.yaml", edits: [edit("tempo: 125.31", "tempo: 93.98")],
    prompt: "Set $0 in `signal.yaml` and save while it plays.",
    caption: "The same opening notes land farther apart.", pitch: 1, seconds: 2,
  },
  "straight-rows": {
    file: "03-order-list.yaml", edits: [edit("frames: [7, 5]", "frames: [6, 6]")],
    prompt: "Change $before0 to $0.",
    caption: "The short and long rows become equal. Each pair still lasts 12 frames.", pitch: 2, seconds: 0.52,
  },
  "add-bass": {
    file: "04-melody.yaml", afterFile: "04-bass.yaml",
    caption: "The bass joins in, about two octaves below the melody.", seconds: 3.9, pitch: [1, 2], key: ["Melody", "Bass"],
  },
  "add-answer": {
    file: "04-bass.yaml", afterFile: "04-answer.yaml",
    caption: "The new answer makes the second pass finish on a different note.", pitch: 1, from: 7.65, seconds: 7.65,
  },
  "repeat-opening": {
    file: "04-answer.yaml", edits: [edit("timeline: [opening, answer]", "timeline: [opening, opening, answer]")],
    prompt: "Write $0 in `04-answer.yaml`.",
    caption: "The answer arrives four bars later. The opening repeats in its place.", pitch: 1, from: bars(4), seconds: bars(8),
  },
  "named-instruments": {
    file: "04-answer.yaml", afterFile: "05-waveform.yaml",
    caption: "The lead changes from a square pulse to a triangle.", wave: 1, from: 0.21, seconds: 0.005,
  },
  "bass-pulse": {
    file: "05-waveform.yaml", edits: [edit("waveform: saw", "waveform: pulse", "  bass:\n    ")],
    prompt: "Give `bass` $0.",
    caption: "The bass changes from a ramp to a square pulse.", wave: 2, from: 0.19, seconds: 0.019,
  },
  "slow-attack": {
    file: "05-envelope.yaml", edits: [edit("adsr: [2, 9, 9, 8]", "adsr: [9, 9, 9, 8]")],
    prompt: "Raise the lead attack with $0.",
    caption: "The short second note ends while its level is still rising.", audio: 1, from: 0.54, seconds: 0.67,
  },
  "half-pulse": {
    file: "05-pulse-width.yaml", edits: [edit("pulse_width: 0.125", "pulse_width: 0.5")],
    prompt: "Give the lead $0.",
    caption: "The high and low parts of each cycle become equal.", wave: 1, from: 0.2, seconds: 0.006,
  },
  "thin-pulse": {
    file: "05-pulse-width.yaml", edits: [edit("pulse_width: 0.125", "pulse_width: 0.02")],
    prompt: "Start from the listing again and give the lead $0.",
    caption: "The pulse narrows from one eighth of a cycle to one fiftieth.", wave: 1, from: 0.2, seconds: 0.006,
  },
  "wider-motion": {
    file: "05-pulse-table.yaml", edits: [edit("add: 14", "add: 28"), edit("add: -14", "add: -28")],
    prompt: "Double the two steps to $0 and $1.",
    caption: "The width travels twice as far on each pass.", pulse: 1, from: 0.06, seconds: 4,
  },
  "early-vibrato": {
    file: "05-vibrato.yaml", edits: [edit("depth: 0.25", "depth: 0.6"), edit("delay: 18", "delay: 0")],
    prompt: "Set $0 and $1 in `vibrato`.",
    caption: "The held C5 starts wavering sooner and moves farther from its centre.", pitch: 1, from: 2.95, seconds: 0.83, center: 72,
  },
  "shorter-bass": {
    file: "05-separate.yaml", edits: [edit("gate_off: 4", "gate_off: 8")],
    prompt: "Set $0 on the bass.",
    caption: "The bass gate closes sooner, leaving more time for the note to fade.", gate: 2, from: 0.04, seconds: 0.93,
  },
  "higher-kick": {
    file: "06-kick.yaml", edits: [edit("note: G3", "note: C4")],
    prompt: "Start the falling part of the kick with $0.",
    caption: "The first pitched step jumps higher. The rest of the fall is the same.", pitch: 3, from: 0.036, seconds: 0.134,
  },
  "new-drum-row": {
    file: "06-snare-hat.yaml", edits: [edit('"k h s h k k s h"', '"k - s h k - s h"')],
    prompt: "Try $0 in `beat`, then write your own row. A `-` is a rest.",
    caption: "The rests clear space after the two kicks.", audio: true, seconds: 1.92,
  },
  "late-drums": {
    file: "06-band.yaml", edits: [edit(", v3: beat", "", "layers: { v1: first, v2: low")],
    prompt: "Remove $before0 from `opening`.",
    caption: "The drum voice stays quiet until the answer comes in.", audio: 3, from: 5.75, seconds: 3.83,
  },
  "more-fills": {
    file: "06-fill.yaml", edits: [edit('"beat*3 fill"', '"beat fill"', "layers: { v1: first, v2: low, v3: ")],
    prompt: "Use $0 for the drums in `opening`.",
    caption: "The quick roll arrives in bar 2 and returns in bar 4.", audio: 3, seconds: bars(4),
  },
  "higher-sections": {
    file: "07-sequences.yaml", edits: [edit('"verse+3"', '"verse+5"'), edit('"reply+3"', '"reply+5"')],
    prompt: "Replace $before0 with $0 and $before1 with $1.",
    caption: "The returning melody moves two semitones higher.", pitch: 1, from: bars(16), seconds: 3.83,
  },
  "longer-bass-order": {
    file: "07-tracks.yaml", edits: [edit('"am f c g"', '"am am f c g"')],
    prompt: "Write $0 for the bass order list.",
    caption: "A second bar on A puts the bass a bar behind its old progression.", pitch: 2, from: 1.35, seconds: 8.3,
  },
  "slower-ending": {
    file: "07-songs.yaml", edits: [edit("tempo: 93.98", "tempo: 75.19")], song: 2,
    prompt: "Give the ending $0.",
    caption: "Every note of the ending lasts longer, so the melody is still playing when the faster version has finished.", pitch: 1, seconds: 6.45,
  },
  "minor-seventh": {
    file: "08-arpeggio.yaml", edits: [edit("D4:m", "D4:m7", '          - "', " ~ - D4:m - D4:m ~ - |\"" + "\n          - \"A#3:")],
    prompt: "Make the first chord $0.",
    caption: "A fourth step, C5, appears at the top of the turn.", pitch: 2, from: 0.05, seconds: 0.48,
  },
  "downward-chord": {
    file: "08-chord-shape.yaml", edits: [edit("frames: 2", "frames: 4", "note: chord, "), edit("order: updown", "order: down")],
    prompt: "Try $1 with $0 in the chord table.",
    caption: "The chord steps down from the top, with twice as much time per step.", pitch: 2, from: 0.055, seconds: 0.51,
  },
  "slow-glide": {
    file: "08-slides.yaml", edits: [edit("portamento: 9", "portamento: 25")],
    prompt: "Set $0 on the bass.",
    caption: "The first slide takes longer to reach A2.", pitch: 3, from: 1.4, seconds: 0.9,
  },
  "fast-trill": {
    file: "08-harbour-lights.yaml", edits: [edit("rate: 6", "rate: 10", "trill: { to: E5, ")],
    prompt: "Give the trill $0.",
    caption: "D5 and E5 alternate more often within the same note.", pitch: 1, from: 39.08, seconds: 0.59,
  },
  "open-lowpass": {
    file: "09-lowpass.yaml", edits: [edit("cutoff_base: 500", "cutoff_base: 1500")],
    prompt: "Set $0.",
    caption: "What you hear of the bass. Low frequencies are on the left. With the higher cutoff, more of the high ones on the right remain, so the bass sounds brighter.", spectrum: 2, range: [50, 12800], from: 0.1, seconds: 2,
  },
  "reverse-sweep": {
    file: "09-sweep.yaml", edits: [edit("from: -400, to: 500", "from: 500, to: -400")],
    prompt: "Reverse the cutoff sweep to $0.",
    caption: "The filter now closes over the first eight bars.", cutoff: true, from: 0.08, seconds: 17.65,
  },
  "slow-filter-fall": {
    file: "09-pluck.yaml", edits: [edit("add: -60, frames: 14", "add: -30, frames: 28")],
    prompt: "Make the fall slower with $0.",
    caption: "The cutoff starts at the same height and falls half as fast between notes.", cutoff: true, from: 0.04, seconds: 1.12,
  },
  "longer-table-step": {
    file: "10-wavetable.yaml", edits: [edit("frames: 3", "frames: 6", '      - { note: "+12", ')],
    prompt: "Give the last step of `wheel` $0.",
    caption: "The high step lingers, so each turn takes longer.", pitch: 2, from: 0.055, seconds: 0.72,
  },
  "add-table-seventh": {
    file: "10-named.yaml", edits: [edit("", '{ note: "+10", frames: 3 }, ', '    minor: { loop: 0, steps: [{ note: "+0", frames: 3 },\n             { note: "+3", frames: 3 }, { note: "+7", frames: 3 },\n             ', '{ note: "+12"')],
    prompt: "Insert $0 before the octave in `minor`.",
    caption: "A new pitch sits between the fifth and the octave.", pitch: 2, from: 0.055, seconds: 0.72,
  },
  "skip-layered-kick": {
    file: "10-clockwork.yaml", edits: [edit("k&G1", "G1", '          - "', ' G2 h G2 k&G1 G2 h D2 |"\n          - "k&D#1')],
    prompt: "Replace the first $before0 in `base` with $0.",
    caption: "The opening kick's pitch drop gives way to a held G1.", pitch: 3, from: bars(8, 150.37) + 0.035, seconds: 0.38,
  },
  "later-echo": {
    file: "11-echo.yaml", edits: [edit("delay_beats: 0.75", "delay_beats: 2"), edit("volume: 0.45", "volume: 0.7")],
    prompt: "Give the echo $0 and $1.",
    caption: "Each bar is a note, and a thicker bar is louder. The echo now starts two beats after the melody and is louder.", pitch: [1, 2], levels: true, key: ["Melody", "Echo"], from: 20.4, seconds: 4,
  },
  "detuned-unison": {
    file: "11-two-sids.yaml", edits: [edit("detune: 9", "detune: 25")],
    prompt: "Set $0 on the unison.",
    caption: "The melody and its copy played together. Their loudness rises and falls as they drift in and out of step, and the wider detune makes this happen faster.", audio: [1, 4], from: 20.53, seconds: 0.67,
  },
  "remove-sky": {
    file: "11-mirror-lake.yaml", edits: [edit(", v6: sky", "", "", " }", 4)],
    prompt: "Remove $before0 from all four sections.",
    caption: "The high voice falls silent. The other voices play on.", pitch: 6, from: 0.1, seconds: 4,
  },
  "new-sample-row": {
    file: "12-drums.yaml", edits: [edit('"k.s.kks."', '"k.x.s.x."')],
    prompt: "Try $0 for `beat`, then make your own row with `k`, `s` and `x`.",
    caption: "The two anvil hits take the place of the busier kick and snare pattern.", audio: true, seconds: 1.92,
  },
  "harmonic-anvil": {
    file: "12-workshop.yaml", edits: [edit("freq: 2063", "freq: 2794")],
    prompt: "Set the second square wave to $0.",
    caption: "The two tones of the anvil are the two tall peaks. The second moves up to 2794 Hz, one octave above the first.", digi: true, spectrum: true, range: [1000, 3000], span: 30, from: 23.28, seconds: 0.0854,
  },
  "slower-title": {
    file: "13-songs.yaml", edits: [edit("tempo: 107.4", "tempo: 93.98", "  - name: title\n    ")], song: 0,
    prompt: "Give the title $0.",
    caption: "The title notes spread out along the same time axis.", pitch: 1, seconds: 3.1,
  },
  "longer-coin": {
    file: "13-cave-run.yaml", edits: [edit("wait: 8", "wait: 16", "freq: E6, ")],
    prompt: "Give the coin's second step $0.",
    caption: "The coin holds its high E6 for twice as many play calls.", effect: "coin", pitch: 3, seconds: 0.52,
  },
  "tracker-round-trip": {
    file: "14-from-midi.yaml", conversion: "sng",
    prompt: "Convert `06-lantern-road.yaml` to `lantern.$format` with `--verify`, then import it and compare with the MIDI round trip.",
    caption: "The bass at the start of the tune after each round trip. The notes start at the same times but fade differently.", labels: ["MIDI", "GoatTracker"], audio: true, from: 0.05, seconds: 3.8,
  },
  "recovered-triangle": {
    file: "15-recovered.yaml", edits: [edit('waveform: "saw"', 'waveform: "tri"', "  i2:\n    ")],
    prompt: "Give `i2` $0 and play the score.",
    caption: "The recovered bass trades its sawtooth ramp for a triangle.", wave: 2, from: 0.2, seconds: 0.019,
  },
  "faster-night": {
    file: "16-jukebox.yaml", edits: [edit("tempo: 93.98", "tempo: 125.31")], song: 2,
    prompt: "Give the `night` tune $0.",
    caption: "The night signal finishes sooner.", pitch: 1, seconds: 5.15,
  },
  "restored-bar": {
    file: "17-last-orders.yaml", edits: [edit('"E2 B2 E3 B2 |"', '"E2 B2 E3 - |"')],
    prompt: "In `floor`, write $0 for the first bar.",
    caption: "The fourth note of the bass is gone, and the next bar still starts on time.", pitch: 2, seconds: 3.25,
  },
};

export function experimentText({ prompt, edits, conversion }) {
  return prompt?.replace(/\$(format|(before)?(\d+))/g, (_, token, before, index) =>
    token === "format" ? conversion : `\`${edits[Number(index)][before ? "before" : "after"]}\``);
}
