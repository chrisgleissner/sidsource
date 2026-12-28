# Moving music between editors {#moving}

**What you will hear** is *Lantern Road* after export to MIDI and import into a score. The pitches match,
but the instruments sound different.

SIDWave can convert between scores, tracker projects and formats such as MIDI, which stores note events.
Read the conversion report and compare the result with the original.

## What can go where

| Format | Read | Write | What gets lost |
|----------------|------|-------|------------------------------------------------------------|
| MIDI | yes | yes | Envelopes, waveforms, pulse width, ring, sync, filter. |
| MusicXML | yes | yes | Uses General MIDI instruments and omits articulations. |
| ABC | yes | no | Omits grace notes, decorations, lyrics and slurs. Splits chords among voices. |
| GoatTracker | yes | yes | Levels, volume, portamento, static filter. |
| SID-Wizard | yes | yes | Omits drums on export, and chords and most effects on import. |
| CheeseCutter | yes | yes | Drums and glides on export. |
| SID Factory II | yes | yes | Drums, filter tables, glides on export. |
| Furnace | yes | yes | Filter, pulse modulation, vibrato, slides on export. |
| ProTracker MOD | yes | no | Converts samples to SID waveforms and limits each SID to three voices. |
| SID file | approximate | yes | Import recovers a score from register writes over a limited time. |

`sidwave formats` prints the complete list with each format's losses.

## Out and back

{{figure midi-losses: The report of a conversion to MIDI.}}

Use the complete `06-lantern-road.yaml` from chapter 6 in your terminal folder. Conversion reports mark items
`info`, `approx` (approximated) or `lost` (omitted). The first command previews a GoatTracker export.
The next two write a MIDI file and import it as a score.

``` sh
sidwave convert 06-lantern-road.yaml lantern.sng --dry-run
sidwave convert 06-lantern-road.yaml lantern.mid --verify
sidwave import lantern.mid -o from-midi.yaml
```

`--verify` reimports the MIDI and compares it with the source score. Here the notes match and start at the same
times. Durations, voice numbers and sounds can differ. Run `sidwave play from-midi.yaml` to hear the result.

The listing shows the start of the imported score.

{{score 14-from-midi.yaml}}

The import numbers voices in file order, bass first. It rebuilds patterns without the original section and
pattern names. To restore SID sounds, copy the original instrument definitions and assign them to the matching
parts by pitch and role.

**One thing to change:** run the same commands with a `.sng` file in place of the `.mid`, and compare the reports.

## Into a tracker

``` sh
sidwave export 06-lantern-road.yaml --format goattracker -o lantern.sng
```

Start GoatTracker with `goattrk2 -A0000` to match the example's restart ADSR, then open `lantern.sng`.
For CheeseCutter or SID Factory II exports, pass a compatible project or player binary with `--driver`.
The [interchange guide]({{repo}}/sidwave/doc/interchange.md) lists supported driver versions and conversion losses.

::: depth
## In depth

`convert` detects the input format, or takes `--from`. `--strict` writes nothing on a `lost` report item.
`--report report.json` saves the report. `--keep-score intermediate.yaml` saves the intermediate score.
`--voices` and `--sids` limit imported voice lanes. `--grid` sets the MIDI or MusicXML timing grid in quarter
notes (default 0.25).

`sidwave export 06-lantern-road.yaml --format vice-dump -o run.dump` writes a one-SID VICE dump with cycle
deltas, register offsets and values. `convert` can recover an approximate score from a dump.

`convert` needs `--force` to replace an output file. Exit codes are 0 for success, 1 for a strict-mode loss,
2 for usage, 3 for bad input, 4 for an unavailable engine and 5 for a limit.
:::
