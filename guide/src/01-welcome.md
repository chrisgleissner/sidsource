# Welcome and two routes {#welcome}

**What you will hear:** four notes that climb and turn round, again and again. By chapter 6 they have grown into a
minute of music with a melody, a bass and drums.

A C64 makes its sound with one chip, the SID. It has three voices, and they share one filter. SIDWave is a way to write
music for that chip as text. You write which notes each voice plays and how each voice sounds. The `sidwave` command
turns the text into a program for the C64, or into a SID file for a SID player.

This is a complete piece of SIDWave music. It plays four notes, again and again:

{{score 01-four-notes.yaml}}

The text is called a *score*. It can be read, copied into a message, compared with an earlier version and changed in
any text editor. Every score in this book is also a file, and each one compiles as it stands.

## What you will build

Chapters 4 to 6 write one short piece, *Lantern Road*. It starts as four bars of melody on one voice. A bass joins it,
both voices get their own sound, and drums take the third voice. At the end it lasts about a minute and has an opening,
an answer and a bridge.

## Two routes

New to music or to the SID
:   Read [Setting up](#setting-up), then go on to [Your first tune](#first-tune). At the end of chapter 4, about 15 pages in, you have
    a whole tune of your own that runs on a C64. The later chapters make it sound better and longer. No knowledge of music
    notation or of the chip is needed. Terms are explained where they first matter.

You already write SID music
:   Read [From your tracker to a score](#from-your-tracker), which maps order lists, wave tables, hard restart and the
    rest to a score. Then use the [language reference]({{repo}}/sidwave/data/sound/sidwave.md), and come back to the
    chapters on sound and drums for what they say about the player.

In the figures, voice 1 is blue, voice 2 is orange and voice 3 is plum, in every chapter.

## How the chapters are built

A chapter says what you will hear, shows a listing that plays it, explains how the listing works and names one thing to
change. A listing shows only what is new. The whole score is in the file whose name stands above the listing.

Each chapter from the second on ends with **In depth**, set apart by a tinted page area. It holds register values,
timing, limits and cost. The rest of the book never depends on it.

Times and envelope values are given for a PAL machine, the European C64, unless the text says otherwise.
