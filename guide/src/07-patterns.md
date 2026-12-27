# Patterns and songs {#patterns-songs}

**What you will hear:** *Lantern Road* goes round again three semitones higher, with two new bars that pull it up to
the new key, and comes home for a last chord.

## Sections in any order

{{score 07-sequences.yaml}}

``` sh
sidwave play 07-sequences.yaml
```

A section is a block of bars with a layer for each voice. The timeline puts the blocks in order, and a block can be
used as often as you like. `"verse+3"` plays the section `verse` three semitones higher; every pitched note moves and
the drums stay where they are. `{ use: verse, ... }` takes a section and replaces the fields that are written beside
it, here the drum layer with `"-"`, which is silence.

{{figure song-map: The timeline of the piece. Each row is a voice, each block the pattern it plays. The numbers below are bar numbers.}}

The section `turn` is new. It holds two bars on the chord of E, the chord that leads back to A minor. Heard after
`reply+3`, it sets up the return.

A layer can also play several patterns one after the other. `"first close"` is a *sequence*: each name plays once.
`"beat*3 fill"` plays `beat` three times, `"(a b)*2"` repeats a group, and `-` inside a sequence is a bar of rest.
`beat+5` and `beat^` transpose an item by five semitones or by an octave. A sequence starts again when it is shorter
than its section.

**One thing to change:** replace `"verse+3"` with `"verse+5"` and `"reply+3"` with `"reply+5"`.

## An order list for each voice

Trackers give each voice a list of its own. `tracks` does the same, in place of `sections` and `timeline`:

{{score 07-tracks.yaml}}

``` sh
sidwave play 07-tracks.yaml --loop
```

The bass list is four bars long, the melody list twelve and the drum list four. Each voice returns to its own start,
or to the item that `loop_to` names, so the melody skips the two bars of rest it begins with. `"call+7"` plays the
melody seven semitones higher, over an unchanged bass. Section levels and the filter offset do not exist in `tracks`.

**One thing to change:** write `"am am f c g"` for the bass. Its list is then five bars long, and the melody meets
a different chord each time round.

## Several songs in one file

A game or a demo needs more than one piece of music. `songs` holds up to 32 songs that share instruments and patterns:

{{score 07-songs.yaml}}

``` sh
sidwave play 07-songs.yaml --song 2
```

`--song 2` plays the second song. A song with `loop: false` plays once and stops; the others start again. A song
may have its own `tempo`. A SID file made from this score has three tunes, which a SID player lets you step through,
and the C64 program plays the first one unless `sidwave compile --song` names another, counted from 0.

**One thing to change:** give the ending `tempo: 75.19`.

::: depth
## In depth

`loop_to` names the section, or gives the number of the timeline entry, where a song continues after its end; `end`
plays it once; `length_bars` cuts or repeats the timeline. The three exclude each other.

With `songs`, the document has no top-level `timeline`, `loop_to` or `end`. Songs multiplied by voice channels,
three for each SID, is at most 255. A game calls `init` with the index of the song, counted from 0, in the accumulator.
[Music for games and demos](#games) shows the call.

`lint` reports `UNUSED-PATTERN` and `UNUSED-SECTION` when something is defined and never played, and `TRACK-DRIFT` when
the loops of `tracks` line up again only after ten minutes or more.
:::
