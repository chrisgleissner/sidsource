# When something goes wrong {#trouble}

**What you will hear** is *Last Orders*, a tune with a melody and bass. Save a copy as `slow.yaml` to practise
fixing errors.

## A healthy score

{{score 17-last-orders.yaml}}

``` sh
sidsource live slow.yaml
```

Make one change below and save. Read the terminal message, then undo the change and save.
`live` keeps playing the last version that compiled.

## Errors: the score cannot be compiled

{{figure score-errors: A name that nothing defines.}}

Change `instrument: stool` under voice 2 to `instrument: stoool`. The message path `voices[1].instrument`
points to the second entry in `voices`, counting from 0. `live` gives a line and column when it can.

{{figure range-error: A transposition that goes beyond the chip.}}

Add `transpose: 36,` inside the braces of the second `timeline` entry. The first melody note becomes E8.
The compiler rejects it because default PAL tuning reaches A#7. See [Notes and frequencies](#app-notes).

## Lint: the score compiles but may not sound as meant

{{figure lint-muted: A filter table set far below the notes of the melody.}}

Insert `, filtertable: [{ cutoff: 30, route: [1] }]` before the closing brace of the instrument named `voice`. `FILTER-MUTED`
flags the low cutoff. The unchanged score already has `HR-GAP` for consecutive beats where the sounding voices
restart together. `lint` lists up to 12 findings, the most severe first.

## Nothing is heard

| Sign | Likely cause | Do this |
|------------------------|------------------------|----------------------------------------|
| Play reports no audio program on Linux | No supported player is on the search path | Install `aplay` from `alsa-utils`, or use `sidsource render` to make a WAV |
| `live` opens a page but stays silent | The browser waits for a click | Click *Start the sound*, and keep the page open |
| A voice is silent | Its layer is missing from the section | Add it to `layers` |
| A voice is very quiet | A low-pass cutoff below its notes | Raise the cutoff or take the voice out of the filter route |
| Notes start late or weakly | The envelope counter missed the attack rate | Check [hard restart](#score-hard-restart) |
| Sound differs on the C64 | A different SID model | Match local playback to the chip with `play --model` |
| A PRG returns to BASIC at once | The score has `cpu: turbo` | Play it on an Ultimate, or reduce its work |
| A note dies almost at once | Decay and sustain are both 0 | Raise sustain to hold the note while the gate is open |
| A speed 2 export runs at half speed in GoatTracker | The song file does not store the speed multiplier | Start GoatTracker with `-S2` |
| A fourth voice fails to compile | Each SID has three voices | Declare a second chip in `sids` |

## When the text is read differently

SIDSource scores use YAML. A hyphen followed by a space at the start of a line introduces a list item.
In unquoted text, a space before `#` starts a comment. Write `C#4` for C sharp and quote rest tokens inside
bracketed lists. Keep fields at the indentation shown in the listing.

With only `E2 B2 E3 |` in the first bar of `floor`, the compiler reports a missing beat. A rest can fill that beat.

{{experiment restored-bar}}

::: depth
## In depth

Exit codes are 0 for success, 1 for a failed judgement, 2 for wrong usage, 3 for input that cannot be read or is not
valid, 4 for a missing player or engine, 5 for a limit. `--json` prints `{ ok, command, result }` or the error with its
category, for tools that drive `sidsource`.

`sidsource validate` checks a score without compiling it. `lint --strict` returns 1 when there is a finding that is not
only information, which suits a continuous integration check.

A standalone C64 program must end below `$D000`. If the compiled data exceeds that limit, shorten the
arrangement or reduce its note and table data.
:::
