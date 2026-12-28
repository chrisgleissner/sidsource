# Welcome and two routes {#welcome}

The Commodore 64 (C64) makes sound with a chip called the SID. It can play three notes at once, one on each of its
three voices. With SIDWave you write a *score*, a text file that says what the voices play and how they sound.
SIDWave turns the score into a C64 program or a SID file for players that can run C64 music.

The score below repeats four notes.

{{score 01-four-notes.yaml}}

## What you will build

In chapter 4 you write *Lantern Road*, a short tune with a melody and a bass line of low notes. In chapters 5 and 6
you change how the voices sound, add drums and extend the tune to about a minute.

## Two routes

New to music or to the SID
:   Read [Setting up](#setting-up), then skip to [Your first tune](#first-tune). By the end of chapter 4 you have a
    complete tune you can play on your computer or on a C64.

You already write SID music
:   Use the [tracker mapping](#from-your-tracker), [command reference](#app-commands), [score reference](#app-score),
    [SID registers](#app-registers) or [Index](#word-index). The contents links to each chapter's **In depth** section.

In the figures, voice 1 is blue, voice 2 is orange and voice 3 is plum, in every chapter.

## How the chapters are built

A listing is a block of score text. It may show only the lines being discussed. In the web guide, click its filename
for the complete file. In print, find that filename in the [guide scores](https://github.com/chrisgleissner/sidwave/tree/main/guide/scores).

Times assume a PAL C64 (the video standard used in Europe), unless stated otherwise. **In depth** covers timing,
registers and limits.
