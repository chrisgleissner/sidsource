# 0005. A wavetable step can set the envelope

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0025](../adr/0025-envelope-in-a-wavetable.md). The rules are in [spec 0003](0003-sidsource-1.9.md#envelope-steps-and-key-tracking).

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

`set: { adsr }` on a tie writes the same registers. Each hit then needs two entries with lengths in parts of a row. `with` and another instrument act at the attack only. 1.8 refuses `adsr` in a step. Both texts for four songs, 2,000 calls:

| Song | With ties: lines, characters, longest line | With steps | Calls with other registers |
| --- | --- | --- | --- |
| 4 | 284, 20,207, 120 | 257, 17,030, 120 | 0 |
| 1 | 35, 1,750, 113 | 34, 1,516, 111 | 22 |
| 5 | 1,052, 83,560, 120 | 1,020, 80,463, 120 | 368 |
| 6 | 1,480, 135,378, 277 | 748, 55,423, 120 | 5 |

Only song 4 compares equal sound: 10 % of the lines and 16 % of the characters. In song 6 neither text has the right envelope in most places.

## Scenarios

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

`adsr` as a field of the step, with the shape that it has everywhere. By the figures above the gain in lines is small, and the reason is the drum pattern that stays one entry for each hit.

- **Ties:** exact. Drum patterns in text form are no longer possible.
- **Separate `sustain` and `release` fields:** a second spelling of the same registers.
- **An envelope table of its own:** a fourth kind of table for 5 % of the songs.
- **Pulse width in a step:** the pulse table does this.
