# Drums {#drums}

**What you will hear:** a kick drum, then snare and hi-hat, then the whole of *Lantern Road* with all three voices.

The SID has no drum machine. A drum is an instrument that changes its waveform and pitch very fast, within the first
few frames of a note. A *frame* is one picture of the C64 screen, a fiftieth of a second on PAL.

## A kick drum

{{score 06-kick.yaml}}

A *wave table* is a list of steps that the player runs from the start of each note, one step per frame unless a step
says `frames`. Each step can set the waveform, the pitch and the gate. This kick starts with a burst of noise, the
click of the beater. The triangle wave then falls from G3 to C2, and the gate goes off.

{{figure kick: The first ten frames of the kick: what the player writes and what the chip makes of it.}}

In the listing, `kit` gives the instrument the letter `k`, and the pattern `beat` plays that letter once a beat.

**One thing to change:** start the fall higher, with `C4` in place of `G3`. The kick gets harder.

## Snare and hi-hat

{{score 06-snare-hat.yaml}}

A snare is a short tone followed by noise. A hi-hat is very high noise that stops at once. The pattern plays two entries
a beat, `k h s h k k s h`: a kick on the first and third beat, a snare on the second and fourth, hi-hats in between and one more kick.

**One thing to change:** write your own row of eight letters. A `-` is a rest.

## The band

Voice 3 carries the drums. Add the three instruments and the `kit` line from the listing above to the tune of
chapter 5, then add voice 3 and name it in both sections:

{{score 06-band.yaml}}

`levels` sets a level for each voice. The drums are left out of it, because their loudness is part of their sound.

{{figure drum-voices: The three voices of the first eight seconds, each rendered alone.}}

**One thing to change:** remove `v3: beat` from `opening`, so that the drums enter with the answer.

## A fill

A *fill* breaks the beat at the end of a phrase and leads into the next one. `fill` is a second pattern of voice 3,
with entries of a quarter beat:

{{score 06-fill.yaml}}

`"beat*3 fill"` plays `beat` three times and `fill` once.

{{figure drum-grid: The two drum patterns. Each column is one entry: half a beat in `beat`, a quarter beat in `fill`.}}

**One thing to change:** use `"beat fill"` in one of the sections. The fill then comes every second bar.

## The whole piece

The last step is a bridge of eight bars, where both melody and bass move to new notes. Voice 1 gets two more patterns:

{{score 06-lantern-road.yaml 1}}

Voice 2 gets two as well:

{{score 06-lantern-road.yaml 2}}

The sections put the piece together:

{{score 06-lantern-road.yaml 3}}

The intro is the bass alone. The bridge is the loudest part, and the outro is quiet, without drums. `end` stops the
music after holding the last note for two beats, in place of starting again.

``` sh
sidwave play 06-lantern-road.yaml
sidwave compile 06-lantern-road.yaml -o lantern-road.prg
```

::: depth
## In depth

`lint` has one finding for this piece, and it is meant:

{{figure lint-finding: The finding for the complete piece.}}

On some beats all three voices start a new note together, so all three run their hard restart together and the output
is silent for 2 frames. Here that gap is part of the rhythm. To fill it, hold one voice across the beat or give one
drum `hard_restart: { frames: 0 }`.

A note lasts at least 3 frames: 2 of hard restart and 1 of sound. A wave table that does not fit before the next note
is cut, and `lint` reports it as `TABLE-CUT` when this happens in more than a quarter of its uses.

One voice can play drum and bass. `k&A1` plays the attack of `k` and then the note A1 on the same channel, which leaves
a voice free:

{{score 06-one-voice.yaml}}

The built-in instruments `lib:kick`, `lib:snare`, `lib:hat`, `lib:open_hat`, `lib:tom`, `lib:clap` and `lib:crash`
can be used in place of your own.
:::
