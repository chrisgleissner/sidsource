# Drums {#drums}

**What you will hear** is a kick drum made from a click and a falling pitch, then the full tune with drums,
a new middle section and a held final note.

To make drums on the SID, change an instrument's waveform and pitch during the first few frames of a note.

## A kick drum

{{score 06-kick.yaml}}

A *wave table* is a list of steps that the player starts at each attack. Each step here lasts one frame unless
it specifies `frames`. It can set the waveform, pitch and gate. This kick starts with a click of noise. A
triangle wave then falls from G3 to C2 before the gate turns off.

{{figure kick: The first ten frames of the kick: what the player writes and what the chip makes of it.}}

In the listing, `kit` gives the instrument the letter `k`, and the pattern `beat` plays that letter once a beat.

**One thing to change:** start the fall higher, with `C4` in place of `G3`. The kick gets harder.

## Snare and hi-hat

{{score 06-snare-hat.yaml}}

The snare starts with a short tone and switches to noise. The hi-hat uses a short burst of high noise.
The pattern plays two entries per beat. Read `k h | s h | k k | s h` as four pairs, one pair per beat.

**One thing to change:** write your own row of eight letters. A `-` is a rest.

## The band

Open the complete `06-band.yaml`, or edit the tune from chapter 5. Add `kick`, `snare` and `hat` under
`instruments:` from `06-snare-hat.yaml`. Copy its top-level `kit:` line before `voices:`.
Replace everything from `sections:` to the end with the block below, starting with voice 3.

{{score 06-band.yaml}}

`levels` sets the melody and bass levels. The drums use their instrument settings. Save and listen with `watch`.

{{figure drum-voices: The three voices of the first eight seconds, each rendered alone.}}

**One thing to change:** remove `v3: beat` from `opening`, so that the drums enter with the answer.

## A fill

A *fill* is a short change to the drum rhythm. Here `fill` is voice 3's second pattern, with entries a quarter
beat long. The listing replaces voice 3, `sections` and `timeline` from the previous step.

{{score 06-fill.yaml}}

`"beat*3 fill"` plays `beat` three times and `fill` once.

{{figure drum-grid: The two drum patterns. Each column is one entry: half a beat in `beat`, a quarter beat in `fill`.}}

**One thing to change:** use `"beat fill"` in one of the sections. The fill then comes every second bar.

## The whole piece

The full tune adds an eight-bar middle section, called a *bridge*. In `06-lantern-road.yaml`, voice 1 gets
`bridge` and `last`, both under its `patterns:`.

{{score 06-lantern-road.yaml 1}}

Voice 2 gets `bridge` and `land` under its own `patterns:`.

{{score 06-lantern-road.yaml 2}}

The full file replaces `sections` and `timeline` and adds `end`.

{{score 06-lantern-road.yaml 3}}

The intro plays bass alone. The ending plays without drums. `end` holds notes that are still sounding for two
beats, releases them and stops. Run these commands with the full file.

``` sh
sidwave play 06-lantern-road.yaml
sidwave compile 06-lantern-road.yaml -o lantern-road.prg
```

::: depth
## In depth

`lint` reports one finding for the complete score.

{{figure lint-finding: The finding for the complete piece.}}

On consecutive beats all three voices restart together. `HR-GAP` flags the resulting break in sound before
each attack. To avoid the gap, hold one voice across the beat or shorten one drum's restart.

With the default restart and one call per frame, a note before another attack must last at least 3 frames.
`TABLE-CUT` means a wave table is cut by the next attack in more than a quarter of its uses.

One voice can play drum and bass. `k&A1` plays the attack of `k` and then the note A1 on the same channel, which leaves
a voice free.

{{score 06-one-voice.yaml}}

The built-in instruments `lib:kick`, `lib:snare`, `lib:hat`, `lib:open_hat`, `lib:tom`, `lib:clap` and `lib:crash`
can be used in place of your own.
:::
