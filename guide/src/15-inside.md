# Looking inside a SID file {#inside}

**What you will hear** is the melody and bass from chapter 4, recovered from a SID file.

A SID file contains player code and music data. SIDWave runs the player in an emulator and uses its SID register
writes to infer a score.

## Recover a score

{{score 15-recovered.yaml}}

``` sh
sidwave compile 04-bass.yaml -o four.sid
sidwave reconstruct four.sid --seconds 8 -o recovered.yaml
```

The commands write `four.sid` and recover its first eight seconds as `recovered.yaml`. Run
`sidwave play recovered.yaml` to hear the result. SIDWave assigns names such as `i1` and `P1` and chooses
a tempo that fits the observed timing. A *strict match* means the recompiled score matches the original trace
of register writes per call over the checked passage.

**One thing to change:** change the waveform of `i2` to `tri` and play the score.

## When the match is not exact

Use `sidwave compile 06-lantern-road.yaml -o lantern-road.sid` to make the SID file for the next figure.
Then run `sidwave reconstruct lantern-road.sid --seconds 30 --audible -o audible.yaml` to recover a score that
prioritises the sound. Run the command in the figure to compare it with the SID file.

{{figure recovery-verdict: The judgement on the first 30 seconds of *Lantern Road*, recovered with `--audible`.}}

`replica` compares register writes and emulated audio against audibility thresholds. A score of 100 means it
found no audible difference. The report locates differences by bar and beat.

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

Check the tune's licence before sharing a recovered score.

::: depth
## In depth

The *horizon* is how much of the tune the command examines. Set it with `--seconds`. Without that option,
`reconstruct` defaults to 180 seconds. `analyze` uses a matching `--songlengths` entry or 30 seconds.

`reconstruct` can stop verification after a 10-second probe if the traces differ. Read the verified duration
in the report. `verify` tests identical writes per call (T0), cycle tolerance (T1), identical emulated audio
(A0) or calibrated audio similarity (A1). `compare` accepts SID files or scores. `preserve` saves the score
and evidence.

`isolate` renders from the reconstruction, so it is as exact as that. Voices that share the filter, sync or ring
modulation do not add up to the whole tune, and the output says so.
:::
