# 0025. A wavetable step can set the envelope

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

Trackers give a drum another envelope from the wavetable, for example after a burst of noise. 15 of 336 converted GoatTracker songs do so, in 613 places. SIDSource 1.8 says it with a second entry for each hit.

## Decision

- A wavetable step takes `adsr`, in the shape that it has everywhere.
- It is written when the step starts, and not during a hard restart.
- The reason is the readable text: a drum stays one entry. In the one song whose two texts sound the same, the field saves 10 % of the lines and 16 % of the characters.

## Consequences

- The importer can write each envelope command of a wavetable that starts at a step.
- An envelope that a later row takes back needs a second command, which the text already has.

**Not met yet:** there is no prototype, so the gain in the product is not measured.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the envelope registers of the 15 songs with and without the field.

## Links

[Spec 0005](../specs/0005-envelope-in-a-wavetable.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0004](0004-readable-text.md), [ADR-0022](0022-reasons-for-an-extension.md)
