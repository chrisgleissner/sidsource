# When something goes wrong {#trouble}

**What you will hear:** *Last Orders*, a tired tune in E minor over a walking bass. It is the piece to break on
purpose.

## A healthy score

{{score 17-last-orders.yaml}}

``` sh
sidwave watch 17-last-orders.yaml
```

Make one of the mistakes below, save, and read what comes back. `watch` keeps playing the last version that was
correct.

## Errors: the score cannot be compiled

{{figure score-errors: A name that nothing defines.}}

The message starts with a *path*: `$.voices[1].instrument` is the field `instrument` of the second entry of `voices`,
counted from 0. `watch` adds the line and column in the file.

{{figure range-error: A transposition that goes beyond the chip.}}

The SID plays from C0 to A#7 on a PAL machine, and `compile` refuses what lies outside.

## Lint: the score compiles but may not sound as meant

{{figure lint-muted: A filter table set far below the notes of the melody.}}

`lint` lists up to 12 kinds of finding, the most serious first, and never stops a build. `HR-GAP` here says that all
voices restart together and the sound stops for two frames. In this file that is accepted, and its first lines say so.

## Nothing is heard

| Sign | Likely cause | Do this |
|------------------------|------------------------|----------------------------------------|
| Play reports no audio program on Linux | No supported player is on the search path | Install `aplay` from `alsa-utils`, or use `sidwave render` to make a WAV |
| A voice is silent | Its layer is missing from the section | Add it to `layers` |
| A voice is very quiet | A filter below its notes | Raise `cutoff_base`, or route another voice |
| Notes start late or weakly | A slow release before a fast attack | Keep the hard restart; see `release_start` |
| Sound differs on the C64 | 6581 against 8580 | Name `model` in `sids` |
| A PRG returns to BASIC at once | The score has `cpu: turbo` | Play it on an Ultimate, or reduce its work |
| A note dies almost at once | Decay and sustain are both 0 | Raise sustain to hold the note while the gate is open |
| A speed 2 export runs at half speed in GoatTracker | The song file does not store the speed multiplier | Start GoatTracker with `-S2` |
| A fourth voice fails to compile | Each SID has three voices | Declare a second chip in `sids` |

## When the text is read differently

A line of YAML that starts with `-` is an item of a list. A `#` after a space begins a comment, so `C#4` is a note and
`C #4` is not. Inside brackets, write a rest as `"-"`. Keep the indentation: two spaces for each level.

With only `E2 B2 E3 |` in the first bar of `floor`, the compiler reports a missing beat. A rest can fill that beat.

{{experiment restored-bar}}

::: depth
## In depth

Exit codes are 0 for success, 1 for a failed judgement, 2 for wrong usage, 3 for input that cannot be read or is not
valid, 4 for a missing player or engine, 5 for a limit. `--json` prints `{ ok, command, result }` or the error with its
category, for tools that drive `sidwave`.

`sidwave validate` checks a score without compiling it. `lint --strict` returns 1 when there is a finding that is not
only information, which suits a continuous integration check.

A C64 program made by SIDWave ends below `$D000`. Longer music is refused with the message that the compiled voice
streams would end past the limit; shorten the timeline or use longer notes.
:::
