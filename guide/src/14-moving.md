# Moving music between editors {#moving}

**What you will hear:** *Lantern Road* after a trip to a MIDI file and back: every note is there, and every sound is
gone.

SIDWave reads and writes the files of other programs. No format holds everything another one does, so each conversion
reports what it leaves out. Listen to the result before you rely on it.

## What can go where

| Format | Read | Write | What gets lost |
|----------------|------|-------|------------------------------------------------------------|
| MIDI | yes | yes | Envelopes, waveforms, pulse width, ring, sync, filter. |
| MusicXML | yes | yes | Instruments become General MIDI programs; no articulation. |
| ABC | yes | no | Grace notes, decorations, lyrics, slurs; chords are split. |
| GoatTracker | yes | yes | Levels, volume, portamento, static filter. |
| SID-Wizard | yes | yes | Drums on export; chords and most effects on import. |
| CheeseCutter | yes | yes | Drums and glides on export. |
| SID Factory II | yes | yes | Drums, filter tables, glides on export. |
| Furnace | yes | yes | Filter, pulse modulation, vibrato, slides on export. |
| ProTracker MOD | yes | no | Samples become SID waveforms; only three voices per SID. |
| SID file | yes | yes | Reading is a recovery by tracing, approximate. |

`sidwave formats` prints the complete list with each format's losses.

## Out and back

{{figure midi-losses: The report of a conversion to MIDI.}}

Each loss has a weight. `info` means nothing you would hear is missing, `approx` that something is close but not equal,
and `lost` that it is not in the file. The command below shows the same report without writing a file:

``` sh
sidwave convert lantern-road.yaml lantern.sng --dry-run
sidwave convert lantern-road.yaml lantern.mid --verify
sidwave import lantern.mid -o from-midi.yaml
```

`--verify` reads the output again and counts how many notes came back. For this piece every note did, with no error in
time. The voices do not keep their numbers, and the five instruments are not the ones that went in.

The import begins like this:

{{score 14-from-midi.yaml}}

One `lead` instrument now stands where `lead` and `bass` were. The voices are numbered by the order in the file, the
bass first. Sections and names of patterns are gone; the music is split into patterns of four bars. Before you go on,
give the voices instruments again, copied from your original score.

**One thing to change:** run the same commands with a `.sng` file in place of the `.mid`, and compare the reports.

## Into a tracker

``` sh
sidwave export lantern-road.yaml --format goattracker -o lantern.sng
```

The report names what differs. For this piece the pulse table restarts on every note, the vibrato turns a little
faster, and section levels are missing. GoatTracker keeps the hard restart envelope outside the file, so play it with
`goattrk2 -A0000`. CheeseCutter and SID Factory II need a driver from their own distribution, given with `--driver`;
SIDWave does not include one.

::: depth
## In depth

`sidwave convert` detects the input by its content. `--strict` writes nothing when anything is lost, `--report` writes
the whole report as JSON, `--keep-score` also keeps the score in between, `--voices` and `--sids` choose how many
voices survive. `--grid` sets the quantisation of MIDI and MusicXML input, in quarter notes (default 0.25).

`sidwave export score.yaml -o run.dump` writes the register writes as VICE dumps them, one SID only, with exact cycle
numbers. `.wav`, `.prg`, `.bas` and the event list are written and cannot be read back. A `.prg` has no title or author.

No command changes its input, and an existing output file needs `--force`. Exit codes: 0 done, 1 a loss with
`--strict`, 2 usage, 3 unreadable input, 4 an engine is missing, 5 a limit.
:::
