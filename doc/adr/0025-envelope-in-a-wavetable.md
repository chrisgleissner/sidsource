# 0025. A wavetable step cannot set the envelope

Date: 2027-01-01

Topic: Language

Status: Rejected. Ties say it, and a shorter text is shown for one song

**Not part of 1.9.** The field was looked at and left out.

## Context

Trackers give a drum another envelope from the wavetable, for example after a burst of noise. 15 of 336 converted GoatTracker songs do so, in 613 places. SIDSource 1.8 says it with a second entry for each hit.

## Decision

- A wavetable step gets no `adsr`. The change of the envelope is written with `set: { adsr }` on a tie, which plays the same registers.
- The reasons of [ADR-0022](0022-reasons-for-an-extension.md) are not met: in the one song whose two texts sound the same the field saves 10 % of the lines, and three other pairs do not sound the same.

## Consequences

- In the 15 songs a drum hit with such a command needs two entries.
- The field can be added later without a break, when several songs show a clear gain with equal registers.

## How it is checked

The compiler of 1.8 plays the scenario with ties in [spec 0003](../specs/0003-sidsource-1.9.md#scenarios).

## Links

[Spec 0005](../specs/0005-envelope-in-a-wavetable.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0004](0004-readable-text.md), [ADR-0022](0022-reasons-for-an-extension.md)
