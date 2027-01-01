# 0029. A pulse table can pause, in each row or once, and go on across an attack

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

In GoatTracker a pulse table stands still in one call of each row, and once where some commands stand, and an instrument without a pulse program leaves the running table on. Register traces show the pause of the rows in five more players. SIDSource moves the table in every call and ends it at the attack.

## Decision

- An instrument gets `row_pause: { pulsetable: n }`, beside `tempo.row_pause: { pitch: n }` ([ADR-0020](0020-pitch-rests-on-the-row.md)).
- `set: { pulsetable: pause }` holds the table for one call.
- `pulsetable: continue` in an instrument keeps the width and the running table across the attack.

## Consequences

- In an exact model 335 of 336 songs pass with the pauses, 134 without.
- In the texts of 276 songs, played by the reference against a model of the original player, 221 have at most 15 places in 3,000 calls where the pulse width differs by more than 15 units; without the fields 70 have. With every difference counted, 165 have none, and in 48 more all come from the packed player, which stores the width in one byte. They are at most 15 units and do not grow. Forms of 1.8 can write the widths that sound; the converter does not do it yet.
- The reason for `pause` is precision ([ADR-0022](0022-reasons-for-an-extension.md)). A jump into the rest of the table says it only where a pause always meets the same place of the table. In three of 48 songs it meets another place in each pass of the loop. With `pause` the width differs from the original in 3,362, 9,729 and 18 of 10,000 calls. In the first two songs the one-byte width explains each of these calls, and with the widths rewritten no call differs. The 18 calls of the third, 53 units each, are not explained. The jump text differs from the text with `pause` in 5,262, 7,320 and 582 calls, in any register.
- As a side effect `pause` saves 4.7 % of the lines in the median of the 37 songs whose two texts sound the same.
- `pulsetable: continue` also says what two songs need that give no text today, because each place of a continued sweep takes an instrument.

**Not met yet:** the prototype has the pause in the table instead of the instrument, and it has no `pulsetable: continue`.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the pulse registers of the songs with and without the fields.

## Links

[Spec 0011](../specs/0011-pause-of-a-pulse-table.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0022](0022-reasons-for-an-extension.md)
