# Arpeggio and slides {#arpeggio}

**What you will hear:** *Harbour Lights*, a slow tune in D minor. One voice plays whole chords by turning their notes
very fast, the bass slides under it, and the melody bends.

## A chord on one voice

A voice plays one note at a time. A chord on one voice is an *arpeggio*: the notes of the chord take turns, fast
enough to be heard together.

{{score 08-arpeggio.yaml}}

``` sh
sidwave play 08-arpeggio.yaml
```

`D4:m` is the chord of D minor, starting on D4. The part after the colon names the kind of chord: nothing for major,
`m` for minor, `7`, `m7b5` and more. `A#3:` is B flat major. The player takes a new note of the chord on every frame,
which is 50 times a second on PAL.

{{figure arpeggio-steps: The pitch of voice 2 in the first 30 frames of the first chord, read from the values the player writes to the chip.}}

**One thing to change:** make the first chord `D4:m7`. The fourth note, a C, darkens it.

## The shape of the turning

An instrument decides how a chord is turned. A wave table step with `note: chord` stands for the tones of whatever
chord the note names:

{{score 08-chord-shape.yaml}}

`frames: 2` holds each tone for two frames, `octaves: 2` goes on into the octave above, and `order: updown` turns back
at the top. The chords now shimmer more slowly, and each one is heard to rise and fall.

**One thing to change:** try `order: down` with `frames: 4`.

## Slides

A slash before a note glides into it from the note before:

{{score 08-slides.yaml}}

`/A2` starts at the pitch of the D before it and reaches A2 in 3 frames. In the file the bass instrument also says
`portamento: 9`, which makes every note of the bass glide, and take 9 frames about it, with or without a slash.

{{figure slide-steps: The pitch of the bass across the first slide, frame by frame: D2, the glide, A2.}}

**One thing to change:** `portamento: 25` on the bass. Its short notes are over before the glide has reached them.

## Ornaments

A note written as an object, between braces, can carry more than its name:

{{score 08-harbour-lights.yaml}}

`{G5}F5` plays a *grace note*, a G heard briefly before the F. `bend` moves the pitch of a held note to another
pitch within `beats`, and a list of targets makes a path. `slide_from` starts a note somewhere else and glides to it.
`trill` alternates with a second note, `rate` times per beat. A `|` in a quoted entry is the bar line of the list.

``` sh
sidwave play 08-harbour-lights.yaml
```

**One thing to change:** give the trill `rate: 10`.

::: depth
## In depth

The chord object is `{ note: D4, chord: m }`, or `chord: [0, 3, 10]` with 1 to 32 semitones above the note, and
`{ chord: Cm7, arp: "0,3,7,10", speed: 2 }` starts in octave 3. The `speed` of an arpeggio is in frames per tone,
1 to 255.

A glide moves the frequency register linearly, so a glide of a given time covers more cents per frame at the bottom
than at the top. `portamento: { add: 40 }` moves 40 register units per frame instead of taking a fixed time, and is an
error when that needs more than 255 calls. `bend: { to: -2, frames: 10 }` gives the time in frames; `beats` follows the
tempo.

`bend` and `slide_from` need an instrument without pitch steps in its wave table. A wave table step with a fixed note
also silences vibrato and slides while it lasts; `lint` reports `MOD-DEAD` when a table ends on one.

`depth` of a vibrato is in semitones, 0.03 to 6. On the highest notes of the chip the limit is smaller: 0.54 on A#7
on PAL.
:::
