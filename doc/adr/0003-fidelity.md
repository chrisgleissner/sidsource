# 0003. A converted song matches the original

Date: 2026-12-31

Topic: Product

Status: Accepted

## Context

A musician who converts a song expects to hear the same song. Small test songs passed while real songs changed audibly, and some conversions reported no loss although the result sounded different.

## Decision

- Every real song matches by at least 99.5 % after the conversion. The figure holds for each song, not for an average.
- The match is measured by playing both songs: the original in the player of its editor, the text in SIDSource's player, the exported song in the player of the target.
- The aim behind the figure is that advanced listeners hear no difference. The figure does not prove this; only a listening test does.
- No loss is silent. A result below the limit carries a warning that names the match and the causes.
- A song that misses the limit is a defect, unless evidence shows that the target player cannot do it. Such songs are listed.

## Consequences

- Small feature songs are useful tests, but they do not show how well real songs convert.
- Published results name the songs that were left out and why.
- A test, a threshold or a measure is not loosened to reach the figure.

**Not met yet:** no real tracker song is proven to meet this decision in version 0.18.1.

## How it is checked

Real songs of each supported tracker are measured, including songs that the authors of a change do not know. A wrong song and silence have to fail the same measure clearly.

## Links

[Conversion guarantees](../../sidsource/doc/conversion-guarantees.md), [ADR-0004](0004-readable-text.md), [ADR-0016](0016-neutral-review.md)
