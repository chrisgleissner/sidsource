# Echo, unison and several SIDs {#several-sids}

**What you will hear:** *Mirror Lake*. A slow melody in D major meets its own reflection a moment later, then spreads
to two chips, left and right.

A voice can copy another voice. A copy has no patterns, and the timeline does not name it.

## Echo

{{score 11-echo.yaml}}

``` sh
sidwave play 11-echo.yaml
```

Voice 2 plays every note of voice 1 three eighths of a beat later (`delay_beats: 0.75`) at 0.45 of its level. The echo
follows the tempo. `delay` gives the time in frames instead.

{{figure echo-voices: The melody and its echo, each rendered alone, eight seconds from where the melody starts.}}

**One thing to change:** `delay_beats: 2` and `volume: 0.7` turn the echo into a second player who follows the first.

## A second chip

A C64 Ultimate and other devices can hold more than one SID. `sids` lists them, and their voices are numbered in that
order: 1 to 3 on the first, 4 to 6 on the second. A SID emulation, which `sidwave play` uses, plays both.

{{score 11-two-sids.yaml sids}}

`address` is where the chip answers in the C64's memory. `pan` sets the side on an Ultimate's mixer;
the emulation on your computer does not use it.

{{score 11-two-sids.yaml copies}}

`unison` plays the same notes on the same frames, `detune: 9` cents sharp, which widens the tone. `follow` copies with
a delay and may move the copy in pitch and give it another instrument: here the bass comes back two octaves higher,
one beat late and quiet.

**One thing to change:** `detune: 25`. The unison begins to sound out of tune.

## Everything together

{{score 11-mirror-lake.yaml}}

The sixth voice holds one long note to each bar, with a slow attack. It fills the space that the echo leaves.

``` sh
sidwave play 11-mirror-lake.yaml
sidwave compile 11-mirror-lake.yaml -o mirror-lake.sid
```

A SID file holds up to three SIDs in the common form. With more, SIDWave writes version 5 of the format, which not
every player knows.

**One thing to change:** remove `v6: sky` from the sections.

::: depth
## In depth

A score has up to 10 SIDs and 30 voices. Addresses run from `$D400` to `$D7E0` in steps of `$20`, and from `$DE00` to
`$DFE0`. `sids: { layout: ultisid8 }` names the eight addresses of an Ultimate with both UltiSIDs split, and
`center` places one voice in the middle by playing it on two chips.

A `follow` does not copy drum letters, built-in drums or the voices of a `role: drums`. Unison with `detune: 0` on a
second chip mirrors a voice. Ring modulation and sync take their source from the channel before on the same chip.

`sidwave play` does not change the settings of a device. The addresses of the score and those of the machine have to
agree, or the voices are silent there.

Every SID adds its own register writes to the player call. `sidwave compile --json` reports
`worstCaseCyclesPerCall`. A call that does not fit the time of a frame needs `cpu: turbo`, which only Ultimate
hardware provides.
:::
