# From your tracker to a score {#from-your-tracker}

A tracker is a music editor that shows a song as rows of notes in numbered patterns. This chapter is for composers who
use C64 trackers such as [GoatTracker](https://sourceforge.net/projects/goattracker2/),
[SID-Wizard](https://sourceforge.net/projects/sid-wizard/), [CheeseCutter](https://github.com/theyamo/CheeseCutter) or
[SID Factory II](https://github.com/Chordian/sidfactory2). It shows how to import a song and how the parts of a tracker
are written in a score. If you have never used a tracker, you can skip it.

## Import a song {#import}

Save the original tracker project in the folder from [Setting up](#setting-up). Run the matching terminal command
with your filename in place of `mysong`.

| Tracker | File | Command |
|---|---|---|
| GoatTracker 2 | `.sng` | `sidwave import mysong.sng` |
| SID-Wizard | `.swm` | `sidwave import mysong.swm` |
| CheeseCutter | `.ct` | `sidwave import mysong.ct` |
| SID Factory II | `.sf2` | `sidwave import mysong.sf2` |

The command writes `mysong.yaml` in the current folder and prints what it had to leave out. Play the score, or compile it
into a C64 program with these commands.

``` sh
sidwave play mysong.yaml
sidwave compile mysong.yaml
```

Compare the imported score with the original in the tracker. The import may approximate or omit commands.
GoatTracker files omit the player's speed multiplier and hard restart ADSR. Pass the settings you used to play
the original, for example `sidwave import mysong.sng --speed 2 --hard-restart-adsr 0000`.

The [interchange document]({{repo}}/sidwave/doc/interchange.md) describes each format and how to export a score back to a
tracker file.

## The same ideas in a score {#in-a-score}

**What you will hear** is a minor arpeggio over a bass line. Rows alternate between 7 and 5 frames, and the lead's
pulse width changes during each note.

{{score 03-order-list.yaml}}

``` sh
sidwave play 03-order-list.yaml --loop
```

The compiler builds a playroutine for the features the score uses.

## Order lists and patterns {#order-lists}

| GoatTracker | SID-Wizard | CheeseCutter | SID Factory II | Score |
|---|---|---|---|---|
| Order list | Orderlist | Order list | Order list | `tracks`, or `timeline` |
| Pattern | Pattern | Sequence | Sequence | `patterns` of one voice |
| Transpose | Transpose | Transpose | Transpose | `p+5` |
| Restart position | Jump | Wrap | Loop | `loop_to` (1-based item or name) |
| Subsongs | Subtunes | Subtunes | Songs | `songs` |

A pattern belongs to one voice. Its entries last `length` quarter notes (default 1). Here `length: 0.25` fits each
entry to one grid row. `p*2` plays `p` twice and `p+5` raises it five semitones. In a pattern,
`-` releases the gate, `~` holds the note and `|` marks a checked bar boundary.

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

Tables belong to the instrument. A step defaults to one frame. Use `frames` for a different duration or `calls`
to count player calls. Wave steps can set a waveform, pitch (`"+7"` relative or `A2` absolute), gate, test, ring
and sync. `loop: 0` repeats from the first step. A pulse step can `set` a width or `add` register units to it.

`/G2` glides to G2. A note object such as `{ note: "~", set: { wave: saw } }` changes a held note.
See the [score reference](#app-score) for note fields, pattern effects and table syntax.

## Hard restart and gate timer

The `hard_restart` field sets the gate timer and restart envelope.

``` yaml
hard_restart: { frames: 2, adsr: [0, 0, 0, 0], test: true }
```

Before each attack the player clears the gate and loads the restart ADSR for `frames` frames (the GoatTracker
gate timer). The default is 2 frames with ADSR `0000`. `frames: 0` uses a soft re-gate by default.
`test: true` holds TEST during the restart and resets oscillator phase. See [hard restart](#score-hard-restart)
for `regate` and the other options.

## Speed, multispeed and funk tempo

| Tracker setting | Score |
|---|---|
| Speed 6, 4 rows per beat | `tempo: { frames: [6], row: 0.25 }` |
| Funk tempo 7 and 5 | `tempo: { frames: [7, 5], row: 0.25 }` |
| Swing between sixteenths | `swing: 0.6` with a `tempo` in beats per minute |
| Multispeed 2x | `speed: 2` |

`row` is the length of one tracker row in beats. At 6 frames per row and 4 rows per beat, PAL gives about 125.31
beats per minute. With `speed: 2`, each frame of a table, delay or hard restart lasts two player calls.

## One thing to change {.unlisted}

Change `frames: [7, 5]` to `frames: [6, 6]`. The tempo stays the same and the funk goes out of it.

::: depth
## In depth

The standalone PRG calls the player from a CIA 1 timer interrupt. Without `call_rate`, it runs `speed` times
per frame. PAL gives 19656 cycles per frame before system overhead. Run
`sidwave compile 03-order-list.yaml --json -o order-list.prg` for `worstCaseCyclesPerCall`.

Each table kind has room for 255 compiled steps across all instruments. References, jumps and multispeed can
change the compiled count. In a 1.8 score, the note before a restart needs room for the restart plus one player call.
:::
