// The five steps of "Your first tune in five minutes". A test compiles every score.

const head = (title, tempo) => `sidwave: 1.7
title: ${title}
tempo: ${tempo}
`;

export const LESSONS = [
  {
    short: "A note",
    title: "Play a note",
    what: "A score is plain text. This one has one voice and one note, C4, four beats long. The SID has two more voices waiting.",
    change: "Turn C4 into G4, or pulse into triangle.",
    score: `${head("One note", 93.98)}voices:
  - id: 1
    waveform: pulse       # pulse, saw, triangle or noise
    pulse_width: 0.4      # 0.5 is a square wave
    adsr: [1, 9, 8, 9]    # attack, decay, sustain, release: 0 to 15
    patterns:
      tune: { length: 4, groove: "C4" }
timeline:
  - { section: Tune, bars: 1, layers: { v1: tune } }
`,
  },
  {
    short: "A melody",
    title: "Make a melody",
    what: "Notes follow each other, one beat each. “~” holds the note before it, “-” is a rest and “|” ends a bar.",
    change: "Replace a “~” with a note of your own.",
    score: `${head("A melody", 107.41)}voices:
  - id: 1
    waveform: pulse
    pulse_width: 0.4
    adsr: [1, 6, 9, 6]
    patterns:
      tune:
        length: 1         # one beat for each entry
        bars: 4
        groove: "A4 C5 E5 ~ | D5 C5 B4 ~ | C5 A4 G4 A4 | E4 ~ ~ -"
timeline:
  - { section: Tune, bars: 4, layers: { v1: tune } }
`,
  },
  {
    short: "A sound",
    title: "Give it a sound",
    what: "An instrument is a named sound. Here the width of the pulse wave moves, and vibrato starts after a moment.",
    change: "Set depth to 1, or pulse_width to 0.1.",
    score: `${head("A sound", 107.41)}instruments:
  lead: { waveform: pulse, pulse_width: 0.2, adsr: [2, 8, 9, 8] }
voices:
  - id: 1
    instrument: lead
    patterns:
      tune:
        length: 1
        bars: 4
        groove: "A4 C5 E5 ~ | D5 C5 B4 ~ | C5 A4 G4 A4 | E4 ~ ~ -"
        fx:
          pwm_sweep: { depth: 0.25, speed: 0.4 }
          vibrato: { depth: 0.3, rate: 6, delay: 10 }
timeline:
  - { section: Tune, bars: 4, layers: { v1: tune } }
`,
  },
  {
    short: "Bass and drums",
    title: "Add bass and drums",
    what: "Voice 2 plays the bass. Voice 3 plays drums: a letter in “steps” chooses a sound, and “.” is a rest.",
    change: "Move the k and s letters around.",
    score: `${head("The band", 107.41)}instruments:
  lead: { waveform: pulse, pulse_width: 0.2, adsr: [2, 8, 9, 8] }
  bass: { waveform: saw, adsr: [0, 7, 6, 3] }
  k: { waveform: pulse, adsr: [0, 8, 0, 0], wavetable: [{ wave: noise, note: A6 }, { wave: pulse, note: A3, slide_to: D2, frames: 3 }] }
  s: { waveform: noise, adsr: [0, 7, 0, 0], wavetable: [{ wave: noise, note: C6 }, { wave: noise, note: A5, frames: 2 }] }
  h: { waveform: noise, adsr: [0, 3, 0, 0], wavetable: [{ wave: noise, note: G7 }] }
voices:
  - { id: 1, instrument: lead, patterns: { tune: { length: 1, bars: 2, groove: "A4 C5 E5 ~ | D5 C5 B4 ~" } } }
  - { id: 2, instrument: bass, patterns: { low: { length: 0.5, bars: 2, groove: "A2 A2 A3 A2 A2 A3 A2 E2 G2 G2 G3 G2 G2 G3 G2 B2" } } }
  - id: 3
    patterns:
      beat: { length: 0.5, bars: 1, drums: { kit: { k: k, s: s, h: h }, steps: "k.h.s.h." } }
timeline:
  - { section: Tune, bars: 2, layers: { v1: tune, v2: low, v3: beat } }
`,
  },
  {
    short: "Take it home",
    title: "Loop it and take it to your C64",
    what: "Sections build a form: drums alone, then the band. “loop_to” says where the song starts again.",
    change: "Set loop_to to intro, so that the drum opening returns.",
    score: `${head("My first tune", 107.41)}instruments:
  lead: { waveform: pulse, pulse_width: 0.2, adsr: [2, 8, 9, 8] }
  bass: { waveform: saw, adsr: [0, 7, 6, 3] }
  k: { waveform: pulse, adsr: [0, 8, 0, 0], wavetable: [{ wave: noise, note: A6 }, { wave: pulse, note: A3, slide_to: D2, frames: 3 }] }
  s: { waveform: noise, adsr: [0, 7, 0, 0], wavetable: [{ wave: noise, note: C6 }, { wave: noise, note: A5, frames: 2 }] }
voices:
  - { id: 1, instrument: lead, patterns: { tune: { length: 1, bars: 2, groove: "A4 C5 E5 ~ | D5 C5 B4 ~" } } }
  - { id: 2, instrument: bass, patterns: { low: { length: 0.5, bars: 2, groove: "A2 A2 A3 A2 A2 A3 A2 E2 G2 G2 G3 G2 G2 G3 G2 B2" } } }
  - id: 3
    patterns:
      beat: { length: 0.5, bars: 1, drums: { kit: { k: k, s: s }, steps: "k...s..." } }
sections:
  intro: { bars: 1, layers: { v3: beat } }
  band: { bars: 4, layers: { v1: tune, v2: low, v3: beat } }
timeline: [intro, band]
loop_to: band
`,
  },
];
