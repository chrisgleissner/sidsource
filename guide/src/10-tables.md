# Tables {#tables}

**What you will hear** is *Clockwork*, with repeated arpeggios, a bell-like melody and a bass voice that also plays
a kick drum.

A *table* is a list of steps the player runs during a note. A wave table sets waveform, pitch and control bits.
A pulse table changes pulse width. A filter table controls the shared filter.

## A turning figure

{{score 10-wavetable.yaml}}

``` sh
sidwave play 10-wavetable.yaml
```

Each step holds its pitch for `frames` frames. `"+3"` is three semitones above the written note, and `loop: 0`
repeats from the first step. `wheel` plays a minor arpeggio. `cog` uses `extends` to inherit the settings from
`wheel` and supplies its own major arpeggio table.

{{figure wheel-steps: The pitch of voice 2 in the first 36 frames: the four steps of `wheel`, three frames each.}}

**One thing to change:** give the last step `frames: 6`. The figure no longer divides the beat evenly.

## Tables with names

`tables` holds tables several instruments can share.

{{score 10-named.yaml}}

`wavetable: { use: minor }` uses the named table `minor`. A step `{ jump: 2 }` continues at index 2, the third
step. `{ jump: { use: top } }` continues at the start of a table named `top`. A `jump` takes no time.

**One thing to change:** add a step `{ note: "+10", frames: 3 }` to `minor`, the seventh of the chord.

## The finished machine

{{score 10-clockwork.yaml}}

The `chime` instrument starts with one frame of noise and one frame of pulse an octave up, then uses a triangle.
The arpeggio instruments use the named pulse table `breathe`. In the melody, a note such as `G3@wheel` selects
`wheel` for that note.

The bass line has a drum in it: `k&G1` plays the attack of the kit letter `k`, the built-in kick, and then the note G1
on the same voice.

``` sh
sidwave play 10-clockwork.yaml
```

**One thing to change:** swap `k&G1` for `G1` in the first bar. The beat loses its weight and the bass gets longer.

::: depth
## In depth

A wave table step can set `wave`, `gate`, `test`, `ring` and `sync`. For pitch, use `note` (relative,
absolute or `hold`), `reg` for an exact register value, or `add` to increment it. `calls` counts player calls
in place of `frames`. The final step holds unless the table loops.

Pulse steps can set, add or ramp to a width. An `add` needs `frames` or `calls`. With `wrap: true` the width
wraps modulo 4096. For `reset` and `continue`, see the [score reference](#app-score).

The compiled limit is 255 steps per table kind across all instruments. References, ramps and multispeed can
change the compiled count. `TABLE-CUT` flags a wave table cut by the next attack in more than a quarter of its uses.
:::
