# 0001. SIDSource is a common language for SID songs

Date: 2026-12-31

Topic: Product

Status: Accepted

## Context

Trackers and players for the SID store the same musical events in different ways. They also differ in timing: one player starts a filter table with the note, another starts it one call later. A song that is written in the terms of one tracker cannot be understood by another.

## Decision

SIDSource is an interchange format between trackers and a language to compose in. It describes a song in general terms and abstracts from the differences between trackers and players.

- A text has exactly one meaning. The [language specification](../../sidsource/data/sound/sidsource.md) defines it.
- The meaning does not depend on where the text came from. The text has no field, value or dialect that belongs to one tracker.
- The text holds no copy of an original file, no encoded tracker data and no hidden information.
- The aim is that every SID song can be expressed.

## Consequences

- An importer translates the behaviour of its tracker into the meaning of the specification. An exporter translates that meaning into the behaviour of its tracker. The differences between players belong in this code, not in the text.
- When the specification and SIDSource's own player disagree, the specification decides and the player is corrected. Where the specification is silent, it is completed first.
- A structure that all trackers know, such as patterns, order lists and tables, may stay as it is in the song. A code or a rule that only one tracker knows may not.

## How it is checked

- The same text is played by SIDSource's player and exported to at least two trackers. All of them have to reproduce the song.
- A text written by hand, which never was a tracker song, exports and plays the same.
- An edit of a note, an instrument, a table step or an order entry has the effect that the specification describes.

## Links

[Language specification](../../sidsource/data/sound/sidsource.md), [ADR-0002](0002-conversion-through-the-text.md), [ADR-0003](0003-fidelity.md)
