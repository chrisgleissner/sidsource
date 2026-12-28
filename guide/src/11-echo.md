# Echo, unison and several SIDs {#several-sids}

**What you will hear** is *Mirror Lake*, a D major melody with a delayed copy. The later version uses two SIDs.

A voice can copy another voice. A copy has no patterns, and the timeline does not name it.

## Echo

{{score 11-echo.yaml}}

``` sh
sidwave play 11-echo.yaml
```

Voice 2 copies voice 1 three quarters of a beat later (`delay_beats: 0.75`). `volume: 0.45` scales the echo's
sustain to 45%. The delay follows the tempo. Use `delay` to give a number of frames.

{{figure echo-voices: The melody and its echo, each rendered alone, eight seconds from where the melody starts.}}

**One thing to change:** `delay_beats: 2` and `volume: 0.7` turn the echo into a second player who follows the first.

## A second chip

A C64 Ultimate and some other C64 setups can provide multiple SIDs. `sids` lists them in voice order.
Voices 1 to 3 use the first SID and voices 4 to 6 the second. Local playback emulates both in mono.

{{score 11-two-sids.yaml sids}}

`address` is the chip's base address in C64 memory. `pan` describes the intended position in the Ultimate mixer.
Set the mixer and SID addresses on the machine to match the score.

{{score 11-two-sids.yaml copies}}

`unison` copies the notes at the same time. Here `detune: 9` raises the copy by nine cents, or nine hundredths
of a semitone. `follow` can delay, transpose and change the instrument. Here it copies the bass one beat
later, two octaves higher and at a lower level.

**One thing to change:** `detune: 25`. The unison begins to sound out of tune.

## Everything together

{{score 11-mirror-lake.yaml}}

Voice 6 plays one long, slow-attack note per bar wherever the layer uses `sky`.

``` sh
sidwave play 11-mirror-lake.yaml
sidwave compile 11-mirror-lake.yaml -o mirror-lake.sid
```

Standard versions 2 to 4 of the SID file hold up to three SIDs. More SIDs require version 5 and a compatible
player. Use `--sid-version 5` to request version 5 stereo positions for fewer SIDs.

**One thing to change:** remove `v6: sky` from the sections.

::: depth
## In depth

A score has up to 10 SIDs and 30 voices. Addresses run from `$D400` to `$D7E0` in steps of `$20`, and from `$DE00` to
`$DFE0`. `sids: { layout: ultisid8 }` names the eight addresses of an Ultimate with both UltiSIDs split, and
`center` places one voice in the middle by playing it on two chips.

A `follow` does not copy drum letters, built-in drums or the voices of a `role: drums`. Unison with `detune: 0` on a
second chip copies a voice at the same pitch. Use a TEST hard restart for phase-matched copies. Ring modulation
and sync use the preceding channel on the same chip, wrapping from channel 1 to channel 3.

`sidwave play` does not change the settings of a device. The addresses of the score and those of the machine have to
agree, or the voices are silent there.

Each SID adds register writes. `compile --json` reports `worstCaseCyclesPerCall`. If the player exceeds its
stock CPU budget, simplify the score or use `cpu: turbo` for an Ultimate with turbo support.
:::
