# 0023. SIDSource 1.9 adds the constructs that tracker songs need

Date: 2027-01-01

Topic: Language

Status: Accepted

## Context

The gaps of SIDSource 1.8 were found one by one in several reports. Extensions that are designed one by one get different words and orders. The importers write 1.7, and a rule that a release reads two versions would end it at once.

## Decision

- All additions belong to one version, `sidsource: 1.9`. It only adds: no form of 1.8 changes its meaning, also in a 1.9 score, and a new behaviour has a new spelling. Where the spec of the version names no new form, the text of 1.8 decides. A field of 1.9 in an older score is an error that names the version.
- [Spec 0003](../specs/0003-sidsource-1.9.md) holds every rule once: the words, the clocks, the order of a call, the filter and the merging of fields. The other specs of 1.9 refer to it.
- This release line reads 1.7, 1.8 and 1.9. The maintainer decided this on 2027-01-01.
- A song has the text field `copyright`, which goes into the SID file. Every length in beats and every new time in frames can be a fraction. A time in frames has to come to a whole number of player calls.
- Changes that would break a score are collected in the spec with their workarounds, for a later major version ([ADR-0021](0021-changes-before-version-1.md)).
- What 1.8 can say exactly stays out, unless several real songs show a clearly shorter text with equal registers. So a tempo of a pattern ([ADR-0031](0031-tempo-of-a-pattern.md)), an envelope in a wavetable step ([ADR-0025](0025-envelope-in-a-wavetable.md)) and key tracking ([ADR-0028](0028-key-tracking.md)) are refused.
- A combination of fields that no song needs is refused with a message, and not defined. FM voices ([ADR-0030](0030-fm-voices.md)) come in the version after 1.9.

## Consequences

- Three versions have to be tested instead of two.
- Raising the header of a score changes no byte.
- A change of the filter still has to stand in the voice whose filter table runs.
- The version after 1.9 cannot be written as the number 1.10, because YAML reads it as 1.1.

The maintainer accepted the version before a compiler for it existed. The proven benefit that [ADR-0022](0022-reasons-for-an-extension.md) asks for is therefore still to be shown, part by part, in SIDSource's own player. The code of a part is merged only with that measurement. A part without a benefit goes back to the maintainer.

**Open before the code is merged:** nothing of the version is built. The rules exist as an executable reference, and only parts 0001, 0002 and 0011 have a prototype.

## How it is checked

All committed scores compile to the same bytes, as they are and with 1.9 in the first line. Each scenario of the specs has a test, and for each rule a broken version has to fail.

## Links

[Spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0021](0021-changes-before-version-1.md), [ADR-0022](0022-reasons-for-an-extension.md)
