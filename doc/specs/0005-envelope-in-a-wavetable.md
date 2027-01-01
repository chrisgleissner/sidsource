# 0005. A wavetable step can set the envelope

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0023](../adr/0023-envelope-in-a-wavetable.md)

**Not part of 1.9.** SIDSource 1.8 says the same sound exactly with a tie and `set: { adsr }`. In the 15 of 336 songs of the sample that have such a wavetable the field saves 9.6 % of the lines and 9.8 % of the characters in the median (estimated from the converted texts, one change for each hit). That is below the limit of 10 % in [ADR-0030](../adr/0030-readable-text-can-justify-an-extension.md). The draft stays for a later version. Open points of the review:

- **Levels.** The values are written as they are, so an echo with `volume: 0.3` or a quiet note gets louder at the step. `set.adsr` does the same today. Scaling the sustain of the step as that of the attack is the better rule, and has to be decided before a release.
- **Order of writes.** When a release falls into the call of the step, `player.gate_first` decides whether the gate or the envelope is written first. Both orders have the same values at the end of the call and can sound different.
- **Sustain.** A higher sustain while the gate is on does not raise the level. It does not force the level to zero in that call either, as the text below says; what the envelope does depends on its phase.

## Need

A drum often starts with a burst of noise at full level and goes on with a quieter body. Trackers write another envelope from the wavetable for this. In SIDSource a wavetable step sets every register of the voice except the envelope and the pulse width.

## Songs

16 of 323 decoded GoatTracker tunes; 11 of 240 converted ones, counted again from the raw output. The volume macro of Furnace does the same for its instruments; no number is known. It can be counted by reading the instruments of a collection of `.fur` files.

## What was tried

- `set: { adsr }` on a tie writes the same registers. Each hit then needs two entries, `{ note: C2, len: ... }` and `{ note: "~", len: ..., set: { adsr } }`, with lengths in parts of a row. Drum patterns in text form are no longer possible.
- `with` and another instrument act at the attack only.
- SIDSource 1.8 refuses `adsr` in a step (`unknown field`).

## Scenarios

```gherkin
Scenario: a drum body with an envelope of its own
  # worked out by hand
  Given an instrument with adsr [0, 9, 15, 0] and the wavetable [{ wave: noise, frames: 2 }, { wave: pulse, adsr: [0, 4, 6, 3] }]
  When a note is held for 8 calls and another follows without a hard restart
  Then $D405 and $D406 are $09 and $F0 in calls 0 and 1, and $04 and $63 from call 2
  And the attack of the next note writes $09 and $F0 again

Scenario: a level does not change the step
  Given the same instrument on a note with level 8
  Then the sustain is 8 in calls 0 and 1, and 6 from call 2
```

## Text

```yaml
instruments:
  snare:
    waveform: pulse
    adsr: [0, 9, 15, 0]
    wavetable: [{ wave: noise, note: C6, frames: 2 }, { wave: pulse, note: G3, adsr: [0, 4, 6, 3] }]
```

## Meaning

- The step writes attack, decay, sustain and release in its first call, before the control register, in the order that `player` sets for an attack.
- The values are written as they are, like those of `set.adsr`. `level`, accents and section levels change only the envelope of the attack. Steps are shared between notes, and a level belongs to a note.
- The envelope stays until another step, a `set` or the next attack writes one. In one call `set` acts first and the step second, as for the other fields.
- In a loop the step writes its envelope in each round. A last step that holds writes it once; its `wave` is written in every call, as today.
- After a release the step still writes when the table goes on (`tables_end`). In a hard restart it does not: the restart has the envelope.
- The SID cannot raise the level while the gate is on. A higher sustain in a later step lets the level fall to zero, as with `set.adsr`.
- `hit` keeps the envelope of the instrument of the note, so it leaves `adsr` of the steps out.

## Default

Absent: the envelope stays. Existing scores keep their bytes.

## Validation

Four values 0..15, as `adsr` elsewhere. Not in a jump step. With `release_start` on the same instrument the rule of `set` applies: notes that change their envelope end as without the field. The lint names it.

## Cost

Estimate, not measured: 45 bytes, two bytes for each wavetable step of a score that uses it, 15 cycles a call and 30 more in a call with a new envelope.

## Decision

`adsr` as a field of the step, with the shape it has everywhere.

- **Separate `sustain` and `release` fields:** a second spelling of the same registers.
- **An envelope table of its own:** a fourth kind of table for 5 % of the songs.
- **Pulse width in a step:** the pulse table does this.
