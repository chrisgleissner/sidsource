# 0009. A pattern can have a tempo of its own

Date: 2027-01-01

Status: Rejected

Decision record: [ADR-0031](../adr/0031-tempo-of-a-pattern.md). The rules are in [spec 0003](0003-sidsource-1.9.md#songs).

**Not part of 1.9.** The field was looked at and left out.

## Need

In a tracker, a command in any row changes the length of the rows that follow. SIDSource has a tempo for the song, a section and a track.

## Songs

91 of 336 GoatTracker songs change their rows in the song. In 73 of them all voices change together and loop together. In the other 18 at most the rows differ between voices.

## What was tried

- **Sections** (`timeline`) have a tempo each. The rows of the 73 songs can be said with them; no song was played against its original.
- **`tracks.v2.tempo`** gives a voice rows of its own. This says the rows when the voice keeps them.

Both were played by the compiler of 1.8, see the scenarios.

## Scenarios

```gherkin
Scenario: the tempo changes in the song
  Given two sections of one bar, the second with tempo: { frames: [5], row: 0.25 }
  Then the rows of the second section have 5 calls, in the player of 1.8 and in the reference

Scenario: a voice with rows of its own
  Given a song with rows of 8 calls and tracks.v2.tempo: { frames: [5, 7], row: 0.25 }
  Then the notes of voice 2 start in calls 0, 5 and 12
```

## Text

The field would save no line: a section names the tempo in one place, and a pattern would name it in each pattern that plays at that time.

```yaml
timeline:
  - { bars: 1, layers: { v1: verse, v2: bass } }
  - { bars: 1, tempo: { frames: [5], row: 1/4 }, layers: { v1: verse, v2: bass } }
```

## Default

There is no field.

## Validation

None.

## Cost

None.

## Decision

Refused. 1.8 says it, and the text is not longer. The importer has to write sections instead of single lengths. If a song is found in which a voice changes its rows more than once and apart from the others, the field can be proposed again with that song.
