# From your tracker to a score {#from-your-tracker}

A tracker is a music editor that shows a song as rows of notes in numbered patterns. This chapter is for composers who
use one of four C64 trackers: [GoatTracker](https://sourceforge.net/projects/goattracker2/),
[SID-Wizard](https://sourceforge.net/projects/sid-wizard/), [CheeseCutter](https://github.com/theyamo/CheeseCutter) or
[SID Factory II](https://github.com/Chordian/sidfactory2). It shows how to import a song and how the parts of a tracker
are written in a score. If you have never used a tracker, you can skip it.

## Import a song {#import}

Save the song in your tracker, then run the import on that file:

| Tracker | File | Command |
|---|---|---|
| GoatTracker 2 | `.sng` | `sidwave import mysong.sng` |
| SID-Wizard | `.swm` | `sidwave import mysong.swm` |
| CheeseCutter | `.ct` | `sidwave import mysong.ct` |
| SID Factory II | `.sf2` | `sidwave import mysong.sf2` |

The command writes `mysong.yaml` in the current folder and prints what it had to leave out. Play the score, or compile it
into a C64 program:

``` sh
sidwave play mysong.yaml
sidwave compile mysong.yaml
```

**An imported song can sound clearly different from the original.** Compare the two by ear before you continue to work on
the score. GoatTracker and SID-Wizard songs differ the most. A GoatTracker song does not store its speed or hard restart
setting: pass them with `--speed` and `--hard-restart-adsr`.

The [interchange document]({{repo}}/sidwave/doc/interchange.md) describes each format and how to export a score back to a
tracker file.

## The same ideas in a score {#in-a-score}

**What you will hear:** an octave arpeggio that limps against its bass in a funk tempo of 7 and 5 frames, with a pulse
width that keeps moving.

{{score 03-order-list.yaml}}

``` sh
sidwave play 03-order-list.yaml --loop
```

A score is the song data of a tracker written out as text. There is no playroutine to choose: the compiler builds one
that contains what the score uses.

## Order lists and patterns {#order-lists}

| GoatTracker | SID-Wizard | CheeseCutter | SID Factory II | Score |
|---|---|---|---|---|
| Order list | Orderlist | Order list | Order list | `tracks`, or `timeline` |
| Pattern | Pattern | Sequence | Sequence | `patterns` of one voice |
| Transpose | Transpose | Transpose | Transpose | `p+5` |
| Restart position | Jump | Wrap | Loop | `loop_to` |
| Subsongs | Subtunes | Subtunes | Songs | `songs` |

A pattern belongs to one voice and can have any length: it is a list of entries, and each entry lasts `length` beats,
with a beat being a quarter note. An item `p*2` plays a pattern twice, which in GoatTracker is
REPEAT, and `p+5` plays it five semitones higher. In a pattern, `-` releases the gate, `~` holds the sounding note, and `|` is a bar line that the
compiler checks.

`tracks` gives each voice its own order list and loop point, as in a tracker. `sections` and `timeline` name parts of
the song and say what all voices play in each. They are the usual form, and the chapters that follow use them.

## Instruments and tables {#instruments}

| GoatTracker | SID-Wizard | CheeseCutter | SID Factory II | Score |
|---|---|---|---|---|
| Wave table | Waveform/arpeggio table | Wave table | Wave table | `wavetable` |
| Pulse table | Pulse table | Pulse program | Pulse program | `pulsetable` |
| Filter table | Filter table | Filter program | Filter program | `filtertable` |
| Arpeggio in the wave table | Chords | Chord table | Arpeggio table | `wavetable`, or `C4:m` |
| Legato | Legato | Tie | Tie | `( )` or `legato: true` |

Tables belong to the instrument. A step lasts one frame unless it says `frames`, or `calls` to count player calls. A wave table step takes a
waveform, a pitch (`"+7"` relative to the note, or `A2` absolute), and the gate, test, ring and sync bits. `loop: 0`
repeats from the first step. A pulse table `set` gives the width as a fraction, and `add` changes it on every frame.

Commands in a tracker pattern have their counterpart on a note: `/G2` glides to the note, `~` with `set` changes a
held note (ADSR, waveform, pulse width, filter), and `vibrato`, `bend` and `slide` are fields.

## Hard restart and gate timer

The score field `hard_restart` covers both the gate timer and the hard restart envelope:

``` yaml
hard_restart: { frames: 2, adsr: [0, 0, 0, 0], test: true }
```

Before each new note the player releases the gate, writes `adsr` and waits `frames` frames. `frames` is what GoatTracker
calls the gate timer. Without the field an instrument has a restart of 2 frames with ADSR `0000`, which in SID Factory
II terms is a hard restart with `0000` in the HR table. `frames: 0` only releases the gate. `test: true` holds the test
bit during the restart, so the oscillator starts in phase.

## Speed, multispeed and funk tempo

| Tracker setting | Score |
|---|---|
| Speed 6, 4 rows per beat | `tempo: { frames: [6], row: 0.25 }` |
| Funk tempo 7 and 5 | `tempo: { frames: [7, 5], row: 0.25 }` |
| Swing between sixteenths | `swing: 0.6` with a `tempo` in beats per minute |
| Multispeed 2x | `speed: 2` |

`row` is the length of one tracker row in beats. A speed of 6 frames with 4 rows per beat is 125.31 beats per minute on
PAL, which is why that number appears in this book. With `speed: 2` the player runs twice a frame, and table steps,
delays and hard restart count frames as before.

## One thing to change {.unlisted}

Change `frames: [7, 5]` to `frames: [6, 6]`. The tempo stays the same and the funk goes out of it.

::: depth
## In depth

The player is called from the raster interrupt, `speed` times per frame. A PAL frame has 312 lines of 63 cycles, which
is 19656 cycles. `sidwave compile --json` reports `worstCaseCyclesPerCall`, the cycles of the most expensive call.

A wavetable, pulse table and filter table each hold at most 255 steps across all instruments, after shared tables and
jumps have been expanded. `tables` names a table that several instruments share, and `{ jump: n }` continues at step
`n`.

A note lasts at least the hard restart plus one frame, which is 3 frames by default.
:::
