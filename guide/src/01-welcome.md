# Welcome and two routes {#welcome}

The Commodore 64 (C64) makes sound with a chip called the SID. One SID can play three notes at once, one on each of
its three voices. With SIDSource you write a *score*, a text file that says what the voices play and how they sound.
SIDSource turns the score into a C64 program or a SID file for players that can run C64 music.

Think of a score as sheet music for the SID. It holds the notes, and also the sound of each note, so SIDSource can turn
it into a C64 program. You can write a tune directly as text. If you find melodies by playing, work them out at an
instrument first and import the MIDI file.

The score below repeats four notes.

{{score 01-four-notes.yaml}}

## Why use SIDSource {#why}

A tune written as text can be read, searched, compared and shared like any other text file. One score holds the whole
tune and builds the same music every time.

- **Compose while the tune plays.** With `sidsource live`, a saved change is heard within a fraction of a second, and the
  tune goes on at the same bar and beat. See [Compose while it plays](#live).
- **Shape the whole SID sound.** Set waveforms, envelopes, pulse width, filter, vibrato and arpeggios. Add drums and samples.
- **Go beyond three voices.** Use up to 10 SIDs, or 30 voices. A SID file with more than three SIDs uses SID file version 5
  and needs a player that supports it.
- **Add recorded sounds on Ultimate machines.** The Ultimate Audio sampler of machines such as the Commodore 64 Ultimate
  adds up to 7 voices.
- **Build for games and demos.** Put songs and sound effects in one player, and set a limit on the processor time it may use.
- **Exchange music.** Convert to and from MIDI, MusicXML and trackers such as GoatTracker. Each conversion lists the losses
  it knows about.
- **Study and compare.** Estimate the key of a tune, find repeated bars, and see which notes and settings differ between
  two scores.

You can ignore most of this at first. The guide starts with one SID, which every C64 has. Chapters
[11](#several-sids) and [12](#samples) cover more SIDs and samples.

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

## How the chapters are built

A listing is a block of score text. It may show only the lines being discussed. In the web guide, click its filename
for the complete file. In print, find that filename in the [guide scores](https://github.com/chrisgleissner/sidsource/tree/main/guide/scores).

Times assume a PAL C64 (the video standard used in Europe), unless stated otherwise. **In depth** covers timing,
registers and limits.

In the figures, voice 1 is blue, voice 2 is orange and voice 3 is plum. **One thing to change** suggests an edit. The figure
below it shows the sound before and after. Where grey appears under **After**, it repeats the line from **Before**.
