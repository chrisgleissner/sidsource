# Shaping a sound {#shaping-a-sound}

**What you will hear** is the same eight bars with a changing tone and pitch on the melody, and shorter bass notes.

An *instrument* is a named set of sound settings. A voice's `instrument` field selects its default instrument.

To edit `melody.yaml`, put the block below above `voices:`. Add `instrument: lead` to voice 1, aligned with
`patterns:`. In voice 2, replace `waveform: saw` with `instrument: bass`. The later listings give replacement
instrument settings. You can also open each complete file with `sidwave watch`.

## Waveform

{{score 05-waveform.yaml}}

A voice repeats a shape hundreds of times a second. The number of repeats per second sets the pitch. The shape, or
*waveform*, affects how the note sounds.

{{figure waveforms: Three periods of the note C3 for each waveform, rendered by the SID emulation.}}

The triangle has fewer high frequencies than the buzzing sawtooth. A pulse switches between two levels.
Noise has no clear pitch and can make drum sounds.

**One thing to change:** give `bass` the waveform `pulse`.

## Envelope

The *envelope* is how loud a note is from its start to its end. The four values in `adsr` set its shape.

- **Attack** sets the rise time to full level. `attack 2 = 16 ms`, `attack 9 = 250 ms`.
- **Decay** sets the fall time from full level. `decay 9 = 750 ms` to silence, or less if it stops at the sustain level.
- **Sustain** sets the level held after decay, from 0 to 15.
- **Release** sets the fade time from full level after gate off. `release 8 = 300 ms`, `release 3 = 72 ms`.

{{figure envelope: One note with `adsr: [9, 9, 9, 10]`, rendered by the SID emulation. The note is released after two seconds.}}

The *gate* is a switch. Turning it on starts the attack. Turning it off starts the release.

{{score 05-envelope.yaml}}

Both instruments have a short attack. The bass drops to a lower sustain level and releases faster.

**One thing to change:** raise the attack of the lead from 2 to 9: `adsr: [9, 9, 9, 8]`. Its shortest notes, about
240 ms long, end before they reach full volume.

## Pulse width

A pulse wave is high for part of each repeat of its shape and low for the rest. That part is the *pulse width*. At 0.5 the wave is a
square and sounds hollow. Narrower pulses sound thinner and more nasal.

{{figure pulse-widths: Two periods of a pulse wave at three widths.}}

{{score 05-pulse-width.yaml}}

**One thing to change:** try `0.5`, then `0.02`.

## A width that moves

A *pulse table* changes the width while a note plays. Each step can set the width or add to it over several
*frames*. A frame is one screen refresh, about 1/50 second on PAL. This score runs one player call per frame.
`loop` gives the step to repeat from, counting the first step as 0.

{{score 05-pulse-table.yaml}}

The width starts at 0.15, rises by 14 register units each frame for 100 frames, then falls for 100 frames.
`reset: false` keeps the table position across attacks with the same instrument. `continue: true` keeps the
current width when a new note starts. Together they let the sweep continue across notes.

{{figure pulse-motion: The pulse width of voice 1 during the first six seconds, read from the values the player writes to the chip.}}

**One thing to change:** make both `add` values twice as large, `28` and `-28`. The colour moves twice as far.

## Vibrato

*Vibrato* is a regular rise and fall in pitch. Add this line to `lead`, aligned with `adsr:`.

{{score 05-vibrato.yaml}}

`depth` gives the pitch change in semitones on either side of the note and `rate` gives cycles per second.
`delay` waits 18 frames, about a third of a second. `fade` then raises the depth over 24 frames.

{{figure vibrato: The pitch of the C5 in bar 2, in cents (hundredths of a semitone), read from the values the player writes.}}

**One thing to change:** set `depth: 0.6`, then `delay: 0`.

## Space between notes

Before consecutive bass notes, the default restart clears the gate 2 frames before the next attack. To allow
more time for the release, add `gate_off: 4` to `bass`. It clears the gate 4 frames, about 80 ms, before the note ends.

{{score 05-separate.yaml}}

{{figure note-ends: Two beats of the bass alone. A dark line marks where it is nearly silent.}}

The file `05-separate.yaml` is the tune with both instruments complete. Chapter 6 adds the drums to it.

**One thing to change:** `gate_off: 8` makes the bass shorter still.

::: depth
## In depth

The table gives the nominal envelope times from the SID data sheet.

{{envelope-table}}


Attack rises linearly, decay and release fall along a curve that is steeper at the start. A note that is released
before it has decayed releases from the level it has reached.

If the envelope counter has already passed a new, faster rate period, it can take up to 32768 cycles (33 ms) to
wrap. The default *hard restart* clears the gate and writes ADSR `0000` 2 frames before the attack.
An instrument can change this with [`hard_restart`](#score-hard-restart). Use
[`release_start`](#score-release-start) to control the delay after gate off.

The pulse width register has 12 bits. A fraction is multiplied by 4095 and kept between 1 and 4094. `add` in a pulse
table is in register units per frame, from -2048 to 2047. `set: 0.15` is register value 614 (`$266`). `reset: false` without `continue: true` keeps only the place
in the table: each new note writes the pulse width of the instrument, and the `add` steps go on from there. A pulse table takes priority over the `pwm_sweep` pattern
effect.

Waveforms can be combined, such as `tri+saw` or `saw+pulse`. Combined waveforms are quieter and differ between the
6581 and the 8580.
:::
