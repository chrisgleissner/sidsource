# 0005. A wavetable step can set the envelope

Date: 2027-01-01

Status: Rejected. Ties say it in 1.8, and a shorter text is shown for one song

Decision record: [ADR-0025](../adr/0025-envelope-in-a-wavetable.md).

**Not part of 1.9.** The field was looked at and left out.

## Need

A drum often starts with a burst of noise at full level and goes on with a quieter body. Trackers write another envelope from the wavetable for this. In SIDSource a wavetable step sets every register of the voice except the envelope and the pulse width.

## Songs

15 of 336 converted GoatTracker songs, in 613 places of their wavetables. The volume macro of Furnace does the same for its instruments; no number is known. Four songs were named as held below 99.5 % by it. In three of them one field in one step was tried, 2,000 or 3,000 calls:

| Song | Calls with a wrong envelope, without and with the step |
| --- | --- |
| 1 | 466, 0 |
| 2 | 122, 0. The table starts on a legato note |
| 3 | 330, 245. The others have another cause |

In the fourth (72 wrong calls) the envelope comes back in the next row, and the text does not hold that second command, so the step alone does not say it.

## What was tried

**The text of 1.8.** `set: { adsr }` on a tie writes the same registers. An importer ends the note at the step that has the envelope command and writes the rest as a tie: with rows of 8 calls and a command in call 2, `{ note: C3, len: 1/16 }, { note: "~", len: 3/16, set: { adsr: [0, 4, 6, 3] } }`. The compiler of 1.8 plays 0 9 15 0 for two calls and 0 4 6 3 from call 2 on. A command that stands in the last step of a table that loops is written once. When a hard restart begins before the command, it is left out, because the restart sets the envelope. Each hit needs two entries with lengths in parts of a row. `with` and another instrument act at the attack only. 1.8 refuses `adsr` in a step. Both texts for four songs, 2,000 calls:

| Song | With ties: lines, characters, longest line | With steps | Calls with other registers |
| --- | --- | --- | --- |
| 4 | 284, 20,207, 120 | 257, 17,030, 120 | 0 |
| 1 | 35, 1,750, 113 | 34, 1,516, 111 | 22 |
| 5 | 1,052, 83,560, 120 | 1,020, 80,463, 120 | 368 |
| 6 | 1,480, 135,378, 277 | 748, 55,423, 120 | 5 |

Only song 4 plays equal registers in its two texts: 10 % of the lines and 16 % of the characters. In song 6 neither text has the right envelope in most places.

## Scenarios

Of the field that was proposed. 1.9 does not have it.

```gherkin
Scenario: a drum with a quieter body
  Given adsr [0, 9, 15, 0], hard_restart { frames: 0 } and the steps { wave: noise, frames: 2 }, { wave: pulse, adsr: [0, 4, 6, 3] }
  When two notes of 8 calls follow each other
  Then the envelope is 0 9 15 0 in calls 0, 1, 8 and 9, and 0 4 6 3 in all others

Scenario: no step in the restart
  Given the steps { wave: noise }, { wave: pulse, adsr: [0, 4, 6, 3] } in a loop, tables_end: next_attack and hard_restart { frames: 2, adsr: [15, 0, 0, 0] }
  Then the envelope in calls 6 and 7 is 15 0 0 0
```

## Text

```yaml
wavetable: [{ wave: noise, frames: 2 }, { wave: pulse, note: G2, adsr: [0, 4, 6, 3] }]
```

## Default

Absent: the step leaves the envelope as it is, as today.

## Validation

Four numbers 0..15, as everywhere. Not in a jump step.

## Cost

Estimates: 45 bytes, two bytes for each wavetable step of a score that uses it, and 15 cycles a call, 30 more in a call with a new envelope.

## Decision

Not accepted. [ADR-0022](../adr/0022-reasons-for-an-extension.md) asks for several real songs whose text becomes clearly shorter with equal registers. One song is shown. The demand, 15 of 336 songs, is real, and ties can say it.

What would change this: several songs whose two texts play equal registers, and a clear gain in the median of them, with short ties as the text of 1.8 and the field played by a prototype.

- **Ties:** they can say each change. Drum patterns in text form are no longer possible in the 15 songs.
- **Separate `sustain` and `release` fields:** a second spelling of the same registers.
- **An envelope table of its own:** a fourth kind of table for 5 % of the songs.
