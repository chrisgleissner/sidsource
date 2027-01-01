# 0009. A pattern can have a tempo of its own

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0027](../adr/0027-tempo-of-a-pattern.md)

**Not part of 1.9.** SIDSource 1.8 says tempo changes exactly with a section for each tempo: `tempo: { frames: [4], row: 1/4 }` in an entry of the `timeline`, with `meter` for sections of any length (tested). Counted again in the model:

- 91 of 336 songs change their rows in the song, with a median of 4 and at most 139 changes.
- In 73 of them all voices change in the same call and loop together, so sections say it. The patterns are divided at the same places as with a tempo in each pattern.
- In 65 of the 91 songs some pattern (356 in all) is played at two tempos. A tempo in the pattern needs a copy of each; a section does not. So the field makes these texts longer.
- At most 18 songs (5 %) have rows that differ between the voices. They were not examined one by one.

The draft below is kept as it was reviewed. Before it can come back it needs songs that sections cannot say, and a rule for the grid that goes on behind the pattern: the track's own grid would need a single value.

## Need

In a tracker, a command in any row changes the length of the rows that follow. SIDSource has a tempo for the song, a section and a track. A song with `tracks` has no sections, so a voice has one tempo from the first to the last note. An importer then writes the other rows with lengths of their own, entry by entry.

## Songs

84 of 288 GoatTracker songs have rows of irregular length, 38 of them among the 117 that can pass with `tables_end` and `pitch_moves`. In another set 90 of 323 texts stand on a grid of one frame because the tempo changes. Their median is 1,195 lines, against 476 on a row grid. 30 of 117 decoded SID-Wizard songs and 8 of 65 decoded SID Factory II songs use tempo programs or commands. The importer's message does not say how many of them change the tempo in the song.

Not known: how many of the 84 songs need more than 16 row lengths in a pattern. The importer can count this when it is built.

## What was tried

- **`timeline`** has a tempo for each section. It works when all voices change their patterns together: in 23 of 97 texts. The others keep their order lists only with `tracks`.
- **`len` on each entry** is exact and not readable. With `pitch_moves: between_rows` the pitch then also rests in the wrong calls, because the rows of the grid are not those that are heard.
- **`tracks.v1.tempo`** holds for the whole voice.

## Scenarios

```gherkin
Scenario: a pattern with shorter rows
  # worked out by hand
  Given tempo { frames: [6] }, patterns a and b of 4 entries of one row each, b with tempo { frames: [4] }, and play "a b a"
  Then the entries start in calls 0, 6, 12, 18, then 24, 28, 32, 36, then 40, 46, 52, 58

Scenario: a grid starts again with its pattern
  Given a pattern of 3 entries with tempo { frames: [7, 5] } that plays twice
  Then the entries start in calls 0, 7, 12, 19, 26, 31

Scenario: the pitch rests on the rows of the pattern
  Given the first scenario with pitch_moves: between_rows in the tempo of b, and slide { add: 10 }
  Then in b the distance from a note is 30 in calls 3 and 4 after its start, when the note lasts two rows
```

## Text

```yaml
patterns:
  walk: { length: 0.25, groove: "C2 - G1 - C2 - E2 G2" }
  rush: { length: 0.25, tempo: { frames: [4], pitch_moves: between_rows }, groove: "C3 E3 G3 C4" }
```

## Meaning

- `tempo` of a pattern takes what the `tempo` of a track takes: a number or a frame grid. It replaces the tempo of the voice while the pattern plays and ends with it.
- A grid starts at row 0 in each pass of the pattern, as in a section. With a number the exact position goes on, and an entry starts in the first call at or after it, as today.
- It changes the voice that plays the pattern, and no other. A tempo change for the whole song stands in the patterns of all voices. Where a voice has a longer pattern there, the pattern is divided; a tie carries the note over.
- A tie at the start of the next pattern holds the note. Everything inside a note counts frames, so vibrato, slides and tables do not change their speed.
- A note behind the change can have a hard restart in the last calls of the pattern before, as at every tempo change.
- `pitch_moves` stands in each grid. It is not taken from the song.
- `TRACK-DRIFT` counts with the lengths that result.

## Default

Absent: the tempo of the voice. Existing scores keep their bytes.

## Validation

- Only in patterns that `tracks` play. In a section: `patterns.rush.tempo: a section has its own tempo; a pattern with a tempo needs tracks`.
- `row` has to divide the length of the pattern entries, as for other grids.
- A grid excludes `swing` of the same pattern and of its voice: the message of today.
- `{ from, to }`: `a tempo that changes evenly is a field of a section`.

## Cost

No player code: the compiler calculates the calls. A pattern that is divided costs the bytes of one more order entry and a tie.

## Decision

The field that the song, the section and the track have, for the pattern.

- **`tempo` on an entry, for all voices:** nearer to a tracker, and `fermata` works this way. But with `tracks` the voices can loop at different places, and one voice would change the time of the others in each round.
- **A track of its own for the tempo:** the same problem, and a new kind of list.
- **A tempo behind each item of `play`:** hides numbers in the order list, and the same pattern would sound at two speeds in one line. This can be added later if songs need it.
