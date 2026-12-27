# Samples {#samples}

**What you will hear:** *The Workshop*. A sampled kick and snare drive a bass that runs like a belt, a whistle plays
above it, and an anvil made from two numbers rings at the turn.

A *sample* is a recording: a long list of loudness values. The SID has no sample player, so the C64 writes the values
into the chip's volume register one after the other, thousands of times a second. That gives 4 bits of resolution and a
rough, strong sound.

## Drums from samples

{{score 12-drums.yaml defs}}

``` sh
sidwave play 12-drums.yaml
```

`rate` is the number of values per second. `defs` names each sample. `kit: kick` and `kit: snare` are sounds that
SIDWave makes itself; `file: anvil.wav` takes a recording of yours.

{{score 12-drums.yaml voice}}

A voice with `digi` is a sample voice. Its patterns are rows of kit letters, one character for each step, with `.` for
a rest. It takes none of the three SID voices, which is why the bass and the whistle stay free.

{{figure sample-drums: The first four seconds: the samples before the notes come in.}}

**One thing to change:** write your own row, using `k`, `s` and `x`.

## A sound made from numbers

{{score 12-workshop.yaml}}

`synth` builds a sample from oscillators. The anvil is two square waves at 1397 and 2063 hertz, which are not in
harmony with one another, fading at different speeds. `env` shapes the whole sound, with `a`, `d` and `r` in
milliseconds and `s` from 0 to 1.

``` sh
sidwave play 12-workshop.yaml
sidwave compile 12-workshop.yaml -o workshop.prg
```

**One thing to change:** set the second frequency to `1397 * 2`, written as `2794`. The clang turns into a note.

## What samples cost

Each value takes an interrupt, and the processor has less time left for the music and for your program. Samples also
move the volume of the whole chip, so every voice of that SID is touched. `lint` says so with `DIGI-SHARED`; the file
names that finding in its first lines, because here it is meant.

::: depth
## In depth

On PAL one SID with samples takes 92 to 116 cycles per value, and `compile` refuses a rate whose period is shorter
than the worst case plus 7 cycles. At 6000 Hz a value comes every 164 cycles. The data takes half a byte per value:
3000 bytes per second at this rate, with about 50 KB free for the whole program.

`method: volume_fast` halves the processor time and reaches 10000 Hz, with no `pitch` and one SID. `method: oscillator`
plays 8 bits through voice 3, leaving volume and filter alone, at 2000 to 8000 Hz.

Samples need a PRG, or a SID file, which then has the RSID form. A game build has none. The Ultimate Audio sampler,
for 8 or 16-bit samples from the memory expansion of an Ultimate, is the field `sampler`, described in the
[language reference]({{repo}}/sidwave/data/sound/sidwave.md).
:::
