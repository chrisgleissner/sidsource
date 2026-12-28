# Filter {#filter}

**What you will hear** is *Night Ferry*. The bass starts muffled and gains higher frequencies over eight bars.
Then the melody and drums enter.

The three voices on a SID share one *filter*. A filter reduces parts of a sound according to their frequency.
*Cutoff* sets the frequency where that change occurs, on a scale from 0 to 2047. *Resonance*, from 0 to 15,
emphasises frequencies near the cutoff.

## A low-pass filter

{{score 09-lowpass.yaml}}

``` sh
sidwave play 09-lowpass.yaml
```

`filter` belongs to the chip. `owner: v2` lets voice 2 control it. `route: [2]` sends only channel 2, the bass,
through it. `filter_env` sets the initial cutoff. The default *low-pass* mode reduces frequencies above that cutoff.

**One thing to change:** `cutoff_base: 1500`. The bass comes forward.

## Opening it over a section

In `09-sweep.yaml`, the first timeline entry adds a changing cutoff offset to the base set by `filter_env`.

{{score 09-sweep.yaml}}

The first eight bars start at 400 below the base and end at 500 above it. The second section has no `filter`, so the
cutoff returns to the base.

{{figure filter-sweep: The cutoff over the first 36 seconds, read from the values the player writes.}}

**One thing to change:** reverse the two numbers. The bass now closes as it goes.

## A filter that moves with each note

A *filter table* normally restarts at each attack. Its steps can set or change the cutoff. Open `09-pluck.yaml`
to hear this table on the bass instrument.

{{score 09-pluck.yaml}}

`cutoff: 1100` and `resonance: 12` emphasise the start of each note. `add: -60` lowers the cutoff by 60 units
each frame for 14 frames. This file uses the table in place of `filter_env` and keeps voice 2 as the owner.

{{figure filter-pluck: The cutoff over the first second: each bass note starts high and falls.}}

**One thing to change:** make the fall slower: `add: -30, frames: 28`.

## The whole piece

{{score 09-night-ferry.yaml}}

The first and third sections raise the cutoff offset. The third also sets resonance to 14. The last lowers
the cutoff offset.

``` sh
sidwave play 09-night-ferry.yaml
sidwave play 09-night-ferry.yaml --model 6581
```

The second command emulates the older 6581. The filter responds differently on that model.

::: depth
## In depth

The cutoff written is the value of the table, plus the offset of the pattern effect `filter_mod`, plus the offset of
the section, kept within 0 to 2047. It goes to `$D415` (low 3 bits) and `$D416` (high 8 bits). `$D417` holds the
resonance and the routed channels, `$D418` the filter type and the volume.

`type` is `lowpass`, `bandpass`, `highpass` or a sum such as `lowpass+bandpass`. `cutoff_base` and table `cutoff`
take `900Hz` or `1.2kHz` when the SID names a `model`. The conversion uses nominal curves. Real 6581 chips vary.

Without an `owner`, the newest note with a filter table controls the filter. `FILTER-SHARED` flags overlapping
tables. When you set an owner, only its tables run. `FILTER-IGNORED` flags the others. `FILTER-MUTED` flags a
low-pass cutoff below a note's fundamental for more than half its duration.

A `set` on a held note changes `cutoff`, `resonance`, `type` and `route` without a new attack.
:::
