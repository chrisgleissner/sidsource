# Patterns and songs {#patterns-songs}

**What you will hear** is part of *Lantern Road* repeated three semitones higher, followed by a return to the
original pitch range.

## Sections in any order

{{score 07-sequences.yaml}}

``` sh
sidwave play 07-sequences.yaml
```

The timeline can reuse a named section. `"verse+3"` raises the section `verse` by three semitones. Changing
pitches this way is called *transposition*. Kit letters and absolute pitches in tables stay fixed.
`{ use: verse, layers: { v3: "-" } }` uses `verse` with voice 3 silent. Its other layers still play.

{{figure song-map: The timeline of the piece. Each row is a voice, each block the pattern it plays. The numbers below are bar numbers.}}

The new section `turn` lasts two bars. Its notes outline an E major chord, a group of pitches that leads back
to A minor here.

A layer can also play several patterns one after the other. `"first close"` is a *sequence*: each name plays once.
`"beat*3 fill"` plays `beat` three times, `"(a b)*2"` repeats a group, and `-` inside a sequence is a bar of rest.
`first+5` and `first^` raise a pattern by five semitones or an octave. A short sequence repeats until the
section ends.

**One thing to change:** replace `"verse+3"` with `"verse+5"` and `"reply+3"` with `"reply+5"`.

## An order list for each voice

`tracks` gives each voice its own order list, in place of `sections` and `timeline`.

{{score 07-tracks.yaml}}

``` sh
sidwave play 07-tracks.yaml --loop
```

Each voice loops on its own. `loop_to: 3` returns to `call`, the third item after expanding the two rests in
`rest*2`. `"call+7"` raises the melody pattern seven semitones. With `tracks`, set levels on notes and change
the filter with `set` on held notes.

**One thing to change:** write `"am am f c g"` for the bass. Its list is then five bars long, and the melody meets
a different chord each time round.

## Several songs in one file

`songs` holds up to 32 songs that share instruments and patterns.

{{score 07-songs.yaml}}

``` sh
sidwave play 07-songs.yaml --song 2
```

`play --song 2` selects the second song. A song with `loop: false` plays once and stops. Each song can set its
own `tempo`. A SID file from this score contains three selectable tunes. To make a PRG that plays the second
one, run `sidwave compile 07-songs.yaml --song 1`. The compile index starts at 0.

**One thing to change:** give the ending `tempo: 75.19`.

::: depth
## In depth

`loop_to` gives a section name or a 1-based timeline entry. `end` plays once. `length_bars` cuts or repeats the
timeline to a set length. Use at most one of these fields.

With `songs`, put the arrangement inside each song. The number of songs multiplied by the number of channels
(three per SID) must be at most 255. [Game builds](#games) take a 0-based song index in the accumulator at `init`.

`lint` reports `UNUSED-PATTERN` and `UNUSED-SECTION` when something is defined and never played, and `TRACK-DRIFT` when
the loops of `tracks` line up again only after ten minutes or more.
:::
