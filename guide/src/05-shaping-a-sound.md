# Shaping a sound {#shaping-a-sound}

**What you will hear:** the same eight bars, step by step turning into two instruments: a soft lead whose tone slowly
moves and sings on its long notes, and a short, dry bass.

An *instrument* is a sound with a name. From here on the score has a list of them, and each voice says which one it
plays. In `05-waveform.yaml` the voices say `instrument: lead` and `instrument: bass`, and the instruments stand above
them.

To follow along in your own file: put the `instruments` block above `voices`, add `instrument: lead` to voice 1, and in
voice 2 replace `waveform: saw` with `instrument: bass`.

## Waveform

{{score 05-waveform.yaml}}

A voice repeats one shape many hundred times a second. How often gives the pitch. The shape, the *waveform*, gives the
colour of the tone.

{{figure waveforms: Three periods of the note C3 for each waveform, rendered by the SID emulation.}}

The triangle is round and quiet. The sawtooth is bright and buzzing. The pulse jumps between high and low and
can be tuned from hollow to thin. Noise has no pitch of its own and is the material of drums and wind.

**One thing to change:** give `bass` the waveform `pulse`.

## Envelope

The *envelope* is how loud a note is from its start to its end. The SID shapes it in four parts, written as `adsr`:

- **Attack**: the time to rise to full volume. `attack 2 = 16 ms`, `attack 9 = 250 ms`.
- **Decay**: how fast the note falls from full volume to the sustain level. `decay 9 = 750 ms` is the time of a fall
  all the way to silence, so a fall that stops at a sustain level ends sooner.
- **Sustain**: the level that is held while the note lasts, from 0 to 15. It is a level, not a time.
- **Release**: the time to fade out after the note ends. `release 8 = 300 ms`, `release 3 = 72 ms`.

{{figure envelope: One note with `adsr: [9, 9, 9, 10]`, rendered by the SID emulation. The note is released after two seconds.}}

The moment a note is released is called *gate off*: the gate is the switch that starts and ends a note.

{{score 05-envelope.yaml}}

The lead starts at once, settles and rings on after each note. The bass strikes at once, falls back further and stops
sooner.

**One thing to change:** raise the attack of the lead from 2 to 9: `adsr: [9, 9, 9, 8]`. Its shortest notes, about
240 ms long, end before they reach full volume.

## Pulse width

A pulse wave is high for part of each repeat of its shape and low for the rest. That part is the *pulse width*. At 0.5 the wave is a
square and sounds hollow. Narrower pulses sound thinner and more nasal.

{{figure pulse-widths: Two periods of a pulse wave at three widths.}}

{{score 05-pulse-width.yaml}}

**One thing to change:** try `0.5`, then `0.02`.

## A width that moves

A fixed width sounds still. A *pulse table* changes the width while notes play. Each step either sets the width or
adds to it on every *frame*, and `loop` names the step to go back to. Steps are counted from 0. A frame is one picture
of the C64 screen, a fiftieth of a second on PAL, and the player does its work once in each.

{{score 05-pulse-table.yaml}}

The width starts at 0.15, rises for 100 frames, falls for 100 frames, and so on. `add: 14` widens the pulse by 14 of
4095 parts on every frame. Without the two extra lines a new
note would start the table and the width afresh. `reset: false` keeps the place in the table and `continue: true`
keeps the width, so the movement runs on through the melody.

{{figure pulse-motion: The pulse width of voice 1 during the first six seconds, read from the values the player writes to the chip.}}

**One thing to change:** make both `add` values twice as large, `28` and `-28`. The colour moves twice as far.

## Vibrato

*Vibrato* is a small, regular rise and fall of the pitch, the way a singer holds a long note. Add one line to `lead`:

{{score 05-vibrato.yaml}}

`depth` is in semitones, the distance from one key of a piano to the next. `rate` is in swings per second. `delay`
waits 18 frames, about a third of a second, so short notes stay plain. `fade` then raises the depth over 24 frames.

{{figure vibrato: The pitch of the C5 in bar 2, in cents (hundredths of a semitone), read from the values the player writes.}}

**One thing to change:** set `depth: 0.6`, then `delay: 0`.

## Space between notes

The bass plays short notes one after the other. The player releases each one 2 frames before the next, which is less
than a release of `72 ms` needs. `gate_off: 4` releases every note 4 frames, about 80 ms, before its end:

{{score 05-separate.yaml}}

{{figure note-ends: Two beats of the bass alone. A dark line marks where it is nearly silent.}}

The file `05-separate.yaml` is the tune with both instruments complete. Chapter 6 adds the drums to it.

**One thing to change:** `gate_off: 8` makes the bass shorter still.

::: depth
## In depth

The nominal envelope times of the SID, from the chip's data sheet, for values 0 to 15:

{{envelope-table}}


Attack rises linearly, decay and release fall along a curve that is steeper at the start. A note that is released
before it has decayed releases from the level it has reached.

The chip compares its envelope counter with the rate of the present stage. When a new note asks for a faster rate than
the one before, the counter can already be past it, and then runs up to 32768 cycles, 33 ms, before the envelope moves.
The *hard restart* avoids this: 2 frames before a note the player releases the gate and writes ADSR `0000`. An
instrument changes it with `hard_restart: { frames, adsr, test }`.

The pulse width register has 12 bits. A fraction is multiplied by 4095 and kept between 1 and 4094. `add` in a pulse
table is in register units per frame, from -2048 to 2047. `set: 0.15` is register value 614 (`$266`). `reset: false` without `continue: true` keeps only the place
in the table: each new note writes the pulse width of the instrument, and the `add` steps go on from there. A pulse table takes priority over the `pwm_sweep` pattern
effect.

Waveforms can be combined, such as `tri+saw` or `saw+pulse`. Combined waveforms are quieter and differ between the
6581 and the 8580.
:::
