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
- In the texts of 276 songs, played by the reference against a model of the original player, the pulse width is right in all but 0.5 % of the calls in 221. Without the fields it is in 70.
- The reason for `pause` is precision ([ADR-0022](0022-reasons-for-an-extension.md)). A jump into the rest of the table says it only where a pause always meets the same place of the table. In three of 48 songs it meets another place in each pass of the loop. With `pause` two of them play the pulse width of the original in all of 10,000 calls and the third in all but 18; the jump text differs in 5,262, 7,320 and 582 calls.
- As a side effect `pause` saves 4.7 % of the lines in the median of the 37 songs whose two texts sound the same.
- `pulsetable: continue` also says what two songs need that give no text today, because each place of a continued sweep takes an instrument.

**Not met yet:** the prototype has the pause in the table instead of the instrument, and it has no `pulsetable: continue`.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the pulse registers of the songs with and without the fields.

## Links

[Spec 0011](../specs/0011-pause-of-a-pulse-table.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0022](0022-reasons-for-an-extension.md)
