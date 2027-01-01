# 0023. A wavetable step can set the envelope

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

A step of a wavetable sets waveform, pitch, gate and switches, but not the envelope. 16 of 323 decoded GoatTracker tunes write it there, mostly in drums. A tie with `set: { adsr }` says the same with two entries for each hit.

## Decision

- A wavetable step takes `adsr`, with the form and order that it has in an instrument.
- The value is written once in the first call of the step and stays until something else writes an envelope.
- `level` and accents do not change it.

## Consequences

- A drum with two envelopes stays one instrument and one letter in a pattern.
- The construct exists beside `set`. It is justified by the length of the text ([ADR-0004](0004-readable-text.md)), not by a sound that 1.8 cannot make.

**Not part of 1.9.** The gain is below the limit of [ADR-0030](0030-readable-text-can-justify-an-extension.md): 9.6 % of the lines in the median of 15 songs, and 1.8 says the sound exactly. The draft stays Proposed for a later version, with the numbers in the spec.

**Not met yet:** there is no prototype.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match and the length of the 16 songs with and without the field.

## Links

[Spec 0005](../specs/0005-envelope-in-a-wavetable.md), [ADR-0005](0005-language-extensions.md), [ADR-0006](0006-no-register-lists.md)
