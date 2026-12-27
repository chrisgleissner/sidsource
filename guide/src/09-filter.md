# Filter {#filter}

**What you will hear:** *Night Ferry*. A bass engine starts muffled, the filter opens over eight bars, and a horn
enters over a sound that now bites.

The SID has one *filter*, which takes high or low parts out of the sound, and it is shared by the three voices.
Its *cutoff* is the point where it starts to take away, a number from 0 to 2047. *Resonance*, 0 to 15, makes the
sound near that point louder.

## A low-pass filter

{{score 09-lowpass.yaml}}

``` sh
sidwave play 09-lowpass.yaml
```

`filter` belongs to a SID. `owner: v2` gives voice 2 control of it, and `route: [2]` sends channel 2, the bass, through
it; the horn and the drums pass by. `filter_env` holds the settings: a *low-pass*, the default, keeps what lies below
`cutoff_base`.

**One thing to change:** `cutoff_base: 1500`. The bass comes forward.

## Opening it over a section

A section can move the cutoff while it plays. `filter` in a timeline entry adds an offset to what the instrument or the
`filter_env` sets:

{{score 09-sweep.yaml}}

The first eight bars start at 400 below the base and end at 500 above it. The second section has no `filter`, so the
cutoff returns to the base.

{{figure filter-sweep: The cutoff over the first 36 seconds, read from the values the player writes.}}

**One thing to change:** reverse the two numbers. The bass now closes as it goes.

## A filter that moves with each note

A *filter table* runs from the start of every note, like a wave table. Each step sets the cutoff or adds to it:

{{score 09-pluck.yaml}}

`cutoff: 1100` with `resonance: 12` opens the filter as a note starts. `add: -60` then lowers it on each of the next
14 frames, so each note speaks and closes. A filter table takes the place of `filter_env` here; the voice with the
table still needs to own the filter.

{{figure filter-pluck: The cutoff over the first second: each bass note starts high and falls.}}

**One thing to change:** make the fall slower: `add: -30, frames: 28`.

## The whole piece

{{score 09-night-ferry.yaml}}

Four sections. The first opens the filter, the third pushes it further and raises the resonance, and the last closes
it again.

``` sh
sidwave play 09-night-ferry.yaml
sidwave play 09-night-ferry.yaml --model 6581
```

The second command plays it with the older chip, whose filter sounds different.

::: depth
## In depth

The cutoff written is the value of the table, plus the offset of the pattern effect `filter_mod`, plus the offset of
the section, kept within 0 to 2047. It goes to `$D415` (low 3 bits) and `$D416` (high 8 bits). `$D417` holds the
resonance and the routed channels, `$D418` the filter type and the volume.

`type` is `lowpass`, `bandpass`, `highpass` or a sum such as `lowpass+bandpass`. `cutoff_base` and table `cutoff`
take `900Hz` or `1.2kHz` when the SID names a `model`; the conversion uses nominal curves of the chip, and real 6581
chips differ from one another.

Without an `owner`, the filter table of the most recent note wins, and `lint` reports `FILTER-SHARED` when several
sound together. Only the filter table of the owner runs; `FILTER-IGNORED` reports the others. `FILTER-MUTED` reports a
cutoff below the note for more than half of the note.

A `set` on a held note changes `cutoff`, `resonance`, `type` and `route` without a new attack.
:::
