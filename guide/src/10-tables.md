# Tables {#tables}

**What you will hear:** *Clockwork*, a music box in G minor. Two chord figures turn like wheels, a bell plays above
them and a low voice beats time with a kick inside its bass line.

A *table* is a list of steps that the player runs while a note sounds. There are three: the wave table for waveform and
pitch, the pulse table for the width of a pulse wave, and the filter table of the chapter before.

## A turning figure

{{score 10-wavetable.yaml}}

``` sh
sidwave play 10-wavetable.yaml
```

Each step holds its pitch for `frames` frames. `"+3"` is three semitones above the written note, and `loop: 0` goes
back to the first step, counted from 0. `wheel` turns a minor chord. `cog` takes everything from `wheel` with
`extends` and replaces the table with a major one.

{{figure wheel-steps: The pitch of voice 2 in the first 36 frames: the four steps of `wheel`, three frames each.}}

**One thing to change:** give the last step `frames: 6`. The figure no longer divides the beat evenly.

## Tables with names

`tables` holds tables that several instruments share:

{{score 10-named.yaml}}

`wavetable: { use: minor }` takes the table by its name. A step `{ jump: 2 }` continues at step 2 of the same table,
and `{ jump: { use: top } }` continues in another table.

**One thing to change:** add a step `{ note: "+10", frames: 3 }` to `minor`, the seventh of the chord.

## The finished machine

{{score 10-clockwork.yaml}}

The bell starts with one frame of noise and one of pulse an octave up before the triangle settles. The ear takes
those two frames as the strike of the bell, not as separate notes. The figures also get a pulse table by name,
`breathe`, which widens and narrows the pulse across notes.

The bass line has a drum in it: `k&G1` plays the attack of the kit letter `k`, the built-in kick, and then the note G1
on the same voice.

``` sh
sidwave play 10-clockwork.yaml
```

**One thing to change:** swap `k&G1` for `G1` in the first bar. The beat loses its weight and the bass gets longer.

::: depth
## In depth

A wave table step takes `wave`, `gate`, `test`, `ring`, `sync`, and one pitch: `note` (relative, absolute or `hold`),
`reg` for an exact register value, or `add` to add to the frequency register on every frame. `calls` counts player
calls instead of frames. After the last step the table holds it, unless the instrument has a `loop`.

A pulse table step is `set` or `add`, the latter with `frames`; `wrap: true` goes round at the ends of the range instead
of stopping there. A table runs from each attack unless `reset: false`.

Each kind of table holds at most 255 steps, summed over all instruments after `use` and `jump` are resolved. A wave table longer than the note it plays in is cut, and `lint` reports `TABLE-CUT` when that
happens to more than a quarter of its uses.
:::
