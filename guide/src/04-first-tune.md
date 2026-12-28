# Your first tune {#first-tune}

**What you will hear:** a melody in A minor that sets off on a long E and ends on an open question. A bass joins it,
and four more bars answer on the way back.

## A melody

Make a file named `melody.yaml`:

{{score 04-melody.yaml}}

``` sh
sidwave watch melody.yaml
```

The first four lines set the stage. `sidwave: 1.8` names the version of the score language. `title` is the name of the
piece. `tempo` counts beats per minute, where a *beat* is the steady pulse you would tap your foot to. `sids` names the
chip: `$D400` is the place in the C64's memory where the chip is found, and `8580` is the newer of the two SID models.

Then comes `voices`. A *voice* plays one note at a time, and the SID has three. Voice 1 has one *pattern*, a list of
notes, which we called `first`. `groove` holds the notes, one line for each bar. A hyphen at the start of a line only
separates the items of a list.

`timeline` says what is played: for 4 bars, voice 1 (`v1`) plays `first`. When the
timeline ends, it starts again.

## Notes, holds and rests

A note is a letter from `A` to `G`, sometimes with `#`, which raises it by one key of a piano, and a number that says how high. `A4` is
higher than `A3` by one *octave*: the same note, twice the frequency.

`length: 0.5` gives each entry of the list half a beat. A *bar* is a group of four beats, so eight entries fill it. The
sign `|` marks the end of a bar.

| Entry | Meaning |
|---|---|
| `E5` | Start this note. |
| `~` | Hold the note that sounds for one more entry. |
| `-` | Rest: let the note go. |
| `|` | End of a bar. It takes no time. |

So the first bar, `E5 ~ ~ A4 C5 ~ B4 A4`, is a long E lasting three entries, a short A, a C held for two, then B and A.

{{figure first-score: The first four bars. Above each bar is the text of the score, below it the notes the compiler made from it: a higher block is a higher note, a longer block a longer note.}}

The compiler counts every bar. If one has an entry too few or too many, it says so instead of playing something you did
not write. Delete one `~` in the third bar and save. The message names the pattern, and `group 3` is its third bar:

{{figure bar-error: The message for a bar that is half a beat short.}}

## A bass

A second voice plays low notes under the melody. Add these lines after the last line of voice 1, keeping the spaces at
their start, and replace the `timeline` at the end with the new one:

{{score 04-bass.yaml}}

`waveform: saw` gives voice 2 a brighter, buzzing tone, so that the ear can tell the two apart. Chapter 5 is about such
choices. The bass moves between a note and the same note one octave up. The note that a bar of bass rests on is its *root*.
The four roots here are A, F, C and G.

In the timeline, both voices are listed under `layers`, and they play at the same time.

{{figure first-voices: The first two bars of each voice, rendered alone by the SID emulation. Each swelling shape is one note.}}

## An answer

The first four bars end on G. Four more bars answer them. Each voice gets a
second pattern. Put this one into voice 1, below `first`:

{{score 04-answer.yaml 1}}

and this one into voice 2, below `low`:

{{score 04-answer.yaml 2}}

A `#` inside a note name is part of the note. A `#` at the start of a line or after a space begins a comment, which the
compiler ignores.

## Sections

A named *section* says what every voice plays during a stretch of the song. Replace the `timeline` with this:

{{score 04-answer.yaml 3}}

`timeline` now lists the sections by name, in order. `level` sets how loud a section is, with the marks of written
music: `mf` is medium loud and `ff` very loud. The answer is louder than the opening.

## Take it to the C64 {#to-the-c64}

That is a whole tune. Save your file and compile it:

``` sh
sidwave compile melody.yaml
```

The result, `melody.prg`, is a program for a C64 or the VICE emulator. Load it and type `RUN`.

## One thing to change {.unlisted}

Write `timeline: [opening, opening, answer]`. The opening is heard twice before the answer comes. The listing in the
file `04-answer.yaml` has the whole tune.

::: depth
## In depth

A note sets a 16-bit frequency register: register = frequency × 16777216 / clock. On PAL, with a clock of 985248 Hz,
A4 = 440 Hz is register 7493 (`$1D45`). Notes run from C0 to B7. The highest one a PAL machine can play is A#7.

A voice without instrument fields plays a pulse wave of width 2048, half of the 4096 steps, with ADSR `22A3`. Before
each new note the player runs a hard restart of 2 frames. One PAL frame is 19.95 ms.

At `tempo: 125.31` a beat is 24 frames and an entry of `length: 0.5` is 12 frames. A note starts on the first frame at
or after its place in time. `lint` reports a tempo at which a sixteenth note is not a whole number of frames, and names
the nearest tempos that are.

A level scales the sustain value that is written when a note starts: `mf` multiplies it by 10/15 and `ff` leaves it
as it is. A sustain of 10, the default, becomes 7 under `mf`. A held note keeps its level.
:::
