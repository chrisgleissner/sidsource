# Looking inside a SID file {#inside}

**What you will hear:** the melody and bass of chapter 4, taken back out of its SID file, and written as a score that
writes the same values to the chip.

A SID file is a program, not a score. It holds the player and data of its author. SIDWave looks inside by running it and
watching what it writes to the chip.

## Recover a score

{{score 15-recovered.yaml}}

``` sh
sidwave compile 04-bass.yaml -o four.sid
sidwave reconstruct four.sid --seconds 8 -o recovered.yaml
```

The recovered score has no names: instruments are `i1` and `i2`, patterns `P1` and on. The notes are what the player
wrote, and the tempo is a figure that fits the player's calls, here 187.97, where the original score said 125.31. The
report says it is a *strict match*: the score writes the same registers on every call as the tune.

**One thing to change:** change the waveform of `i2` to `tri` and play the score.

## When the match is not exact

Recovery does not always succeed. For the whole of *Lantern Road*, `reconstruct` reports that a share of the calls
differ. `--audible` then aims at the same sound instead of the same calls, and `replica` judges it:

{{figure recovery-verdict: The judgement on the first 30 seconds of *Lantern Road*, recovered with `--audible`.}}

`replica` compares register writes and the rendered sound against thresholds of hearing. The score falls from 100 with
the share of time that differs audibly, and the report places each difference at a bar and beat.

## Other views of a file

``` sh
sidwave info four.sid
sidwave analyze four.sid --seconds 30
sidwave isolate four.sid --voice 2 -o bass.wav
sidwave trace four.sid --seconds 1 -o writes.csv
```

`analyze` reports key, metre, form, repeated figures and the techniques it finds, and marks each fact as *observed* in
the writes or *inferred* by a method it names. `isolate` renders one voice alone. `trace` lists every register write
with its time.

Tunes written by others keep their rights. Keep recovered scores of them private, as you would a disassembly.

::: depth
## In depth

The horizon is `--seconds`, else 180 seconds for `reconstruct`, and 30 for `analyze` unless a song length database is
given with `--songlengths`. A report states which horizon it used, and facts beyond it are unknown.

The strict comparison looks at the first 10 seconds of a longer horizon. `sidwave verify` climbs a ladder of levels:
identical writes per call (T0), the same within a tolerance of cycles (T1), identical sound (A0) and a calibrated
audio comparison (A1). `sidwave compare` lists differences of two tunes or scores, and `preserve` writes a bundle of
score, checksums and verdict.

`isolate` renders from the reconstruction, so it is as exact as that. Voices that share the filter, sync or ring
modulation do not add up to the whole tune, and the output says so.
:::
