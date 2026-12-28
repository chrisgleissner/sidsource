# Arpeggio and slides {#arpeggio}

**What you will hear** is *Harbour Lights*, a tune in D minor. One voice cycles through chord tones, the bass
slides between pitches, and the melody adds brief notes and pitch changes.

## A chord on one voice

A *chord* is a group of pitches. To suggest a chord on a single voice, play its pitches in rapid succession.
This is an *arpeggio*.

{{score 08-arpeggio.yaml}}

``` sh
sidwave play 08-arpeggio.yaml
```

`D4:m` plays a D minor chord rooted at D4. After the colon, `m` means minor and an empty suffix means major.
`A#3:` is A sharp major (also called B flat major). The [score reference](#app-score) lists the chord suffixes.
Here the player changes chord tone once per frame, about 50 times a second on PAL.

{{figure arpeggio-steps: The pitch of voice 2 in the first 30 frames of the first chord, read from the values the player writes to the chip.}}

**One thing to change:** make the first chord `D4:m7`. The fourth note, a C, darkens it.

## The shape of the turning

A wave table step with `note: chord` uses the pitches of the chord in the pattern. In `08-chord-shape.yaml`,
the `keys` instrument uses the step shown below.

{{score 08-chord-shape.yaml}}

`frames: 2` holds each tone for two frames. `octaves: 2` includes the octave above and `order: updown` plays
upward and then downward.

**One thing to change:** try `order: down` with `frames: 4`.

## Slides

A slash before a note glides into it from the note before.

{{score 08-slides.yaml}}

`/A2` glides from the preceding D2 to A2. A slash defaults to a 3-frame glide. In this file the bass has
`portamento: 9`, so the glide takes 9 frames and bass notes glide even without a slash.

{{figure slide-steps: The pitch of the bass across the first slide, frame by frame: D2, the glide, A2.}}

**One thing to change:** `portamento: 25` on the bass. Its short notes are over before the glide has reached them.

## Ornaments

A note written as an object, between braces, can include more fields.

{{score 08-harbour-lights.yaml}}

`{G5}F5` plays a *grace note*, a brief G5 that takes time from F5. In a note object, `len` overrides the
pattern length for that entry. `bend` moves to one pitch or through a series of pitches. `slide_from` glides
from a given pitch to the written note. `trill` alternates with another note at `rate` notes per beat.

``` sh
sidwave play 08-harbour-lights.yaml
```

**One thing to change:** give the trill `rate: 10`.

::: depth
## In depth

A chord object can name a quality (`{ note: D4, chord: m }`) or give 1 to 32 semitone offsets
(`{ note: D4, chord: [0, 3, 10] }`). `{ chord: Cm7, arp: "0,3,7,10", speed: 2 }` starts in octave 3.
Here `speed` is 1 to 255 frames per tone.

A glide moves the frequency register linearly, so a glide of a given time covers more cents per frame at the bottom
than at the top. `portamento: { add: 40 }` moves 40 register units per frame instead of taking a fixed time, and is an
error when that needs more than 255 calls. `bend: { to: -2, frames: 10 }` gives the time in frames. `beats` follows the
tempo.

A wave table step with a relative pitch can keep pitch modulation. An absolute pitch suppresses vibrato and slides
for that step. `MOD-DEAD` flags modulation on a table that ends on a fixed pitch. The reference lists the
restrictions for [bends and slides]({{repo}}/sidwave/data/sound/sidwave.md#grace-notes-trills-rolls-and-bends).

`depth` of a vibrato is in semitones, 0.03 to 6. On the highest notes of the chip the limit is smaller: 0.54 on A#7
on PAL.
:::
