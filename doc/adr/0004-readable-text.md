# 0004. A person can read and edit every text

Date: 2026-12-31, limits added 2027-01-01

Topic: Product

Status: Accepted

## Context

Any song can be matched by writing down what the SID receives in every player call. Such a text has tens of thousands of lines. Nobody can read it, change it or learn from it, and it is a recording, not a score.

Most C64 songs are shorter than 5 minutes. Hardly any is shorter than 10 seconds; what is that short is nearly always a sound effect or a jingle. The limits below follow from these two groups.

## Decision

- Every text that SIDSource writes can be read and edited by a person.
- A text above one of these limits is a defect, even when the sound is right:

  | Playing time | Typical for | Defect above |
  | --- | --- | --- |
  | less than 10 seconds | sound effects, jingles | 1,000 lines |
  | 10 seconds to 5 minutes | most songs | 5,000 lines |

- **The limits are not a target or a permission.** They mark the point from which no explanation is accepted. Most songs need far fewer lines. About 2,000 lines for a short song are already a sign that the format is used for something it was not made for. It counts as a defect, even when the sound is right and the text is below the limits above.
- For a song of more than 5 minutes, a text above 5,000 lines is a defect unless it is shown that the song has that much different material. Its length alone is no reason.
- The playing time is that of one pass through the song, up to the point where it ends or repeats. Playing the song again or recording it for longer does not raise the limit.
- All lines that belong to the song count, in the layout that SIDSource writes, also those in other files. A text is not split, joined into long lines or stripped of its layout to get below a limit.
- Repeated material appears once. A slide, a vibrato, a loop or a table is written as such and not as a list of values for every call.
- Long lines do not make a text shorter.

## Consequences

- The importers and the reconstruction have to find the musical structure of a song.
- A difference between players that would need many lines is solved in the exporter, in the player or by a general setting. If that is not possible, it is reported as a difference.

**Not met yet:** `sidsource reconstruct --audible` writes texts with thousands of lines for most tunes.

## How it is checked

The number of lines, the number of characters, the longest line and the playing time are reported together with the match. A high match in an unreadable text is a failure.

For each text, ask in this order:

1. Is it above the limit for its playing time? Then it is a defect. For a song of more than 5 minutes, it is a defect above 5,000 lines unless it is shown that the song has that much different material. Find the musical structure; do not change the limit, the count or the layout.
2. Is it below the limit, but long for what one hears? About 2,000 lines for a short song are a defect in any case. Otherwise look for repeated or written-out material. If there is any, it is a defect.
3. Can a person find a note, an instrument and the order of the parts, and change them? If not, it is a defect at any length.

## Links

[ADR-0001](0001-common-language.md), [ADR-0003](0003-fidelity.md)
