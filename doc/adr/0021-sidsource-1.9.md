# 0021. SIDSource 1.9 adds the constructs that tracker songs need, and a release reads three versions

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

The gaps of SIDSource 1.8 were found one by one in several reports. Extensions that are designed one by one get different words and orders. ADR-0008 lets a release read the current version and the one before it. The importers write 1.7, and 1.9 would end it at once.

## Decision

- All additions belong to `sidsource: 1.9`. A field of 1.9 in an older score is an error that names the version.
- Spec 0003 defines the shared words, the clocks, the states of a filter table and the order of a call. The other specs of 1.9 refer to it.
- This release line reads 1.7, 1.8 and 1.9. The maintainer decided this on 2027-01-01. It is an exception to the rule of ADR-0008 that a release reads one older version.
- FM voices ([ADR-0028](0028-fm-voices.md)) come in the version after 1.9, by the same decision.
- In a 1.9 score `set` changes only the filter fields that it names. Older headers keep their meaning. It is a second exception to ADR-0008, which asks for version 2.0 when a meaning changes, and the maintainer has not decided it. Without it, 1.9 refuses the forms that would change.
- A song has the text field `copyright`, which goes into the SID file.
- Every length in beats, and every new time in frames, can be written as a fraction. A time in frames has to come to a whole number of player calls.

## Consequences

- Three versions have to be tested instead of two.
- No committed score changes when its header is raised. A converted text that changes the filter on a voice without a filter table does.
- The version after 1.9 cannot be written as the number 1.10, because YAML reads it as 1.1. It needs quotes, or it is 2.0.
- Each part of 1.9 has its own record, so the maintainer can refuse one without the others. Records [0023](0023-envelope-in-a-wavetable.md), [0026](0026-key-tracking.md), [0027](0027-tempo-of-a-pattern.md) and 0028 are drafts for later and not parts of 1.9.

**Not met yet:** nothing of the version is built. The parts 0004, 0006 and 0007 have no prototype and no measured gain.

## How it is checked

All committed scores compile to the same bytes, as they are and with 1.9 in the first line. Each numbered combination of the spec has a test.

## Links

[Spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0005](0005-language-extensions.md), [ADR-0007](0007-existing-scores.md), [ADR-0008](0008-language-versions.md)
