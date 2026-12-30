# Samples {#samples}

**What you will hear** is *The Workshop*, with sampled drums, a bass line, a high melody and a metallic sound.

A *sample* is a recorded or generated sound stored as a list of values that describe the signal. These examples
play samples by writing the values to the SID's volume register thousands of times a second. Each value has
4 bits, or 16 possible levels.

Ultimate machines also have the Ultimate Audio sampler. It plays 8- or 16-bit samples on up to 7 voices of its own.
The [score reference](#score-ultimate-audio-sampler) describes it.

## Drums from samples

{{score 12-drums.yaml defs}}

``` sh
sidsource play 12-drums.yaml
```

`rate` counts values per second. `defs` names the samples. Inside a definition, `kit: kick` selects a sound
SIDSource generates. To use a recording, replace `{ kit: hat }` with `{ file: anvil.wav }` and save the WAV
beside the score. The top-level `kit` maps letters to the named samples.

{{score 12-drums.yaml voice}}

`digi: sid1` sends the sample voice to the SID named `sid1`. In `drums.steps`, each character is one step and
`.` is a rest. Volume-register playback leaves all three note voices available.

{{figure sample-drums: The first four seconds: the samples before the notes come in.}}

{{experiment new-sample-row}}

## A sound made from numbers

{{score 12-workshop.yaml}}

`synth` generates a sample by mixing waveforms. The anvil mixes two square waves at 1397 and 2063 Hz.
`env` shapes the whole sample. Attack (`a`), decay (`d`) and release (`r`) are in milliseconds.
Sustain (`s`) ranges from 0 to 1.

``` sh
sidsource play 12-workshop.yaml
sidsource compile 12-workshop.yaml -o workshop.prg
```

{{experiment harmonic-anvil}}

## What samples cost

The processor handles one timer interrupt per value, leaving less time for other work. Volume-register playback
also changes the volume of every note voice on that SID. `DIGI-SHARED` reports when a SID plays both.

::: depth
## In depth

The basic volume method on one SID takes 92 to 116 cycles per value. `compile` requires at least the worst case
plus 7 cycles between values. At 6000 Hz on PAL a value arrives about every 164 cycles. Two 4-bit values fit
in a byte, so a second of sample data takes 3000 bytes at that rate.

`method: volume_fast` lowers the interrupt cost and reaches 10000 Hz on one SID. It has no `pitch` option.
`method: oscillator` plays 8-bit samples through voice 3 at 2000 to 8000 Hz.

`samples` uses CIA2 timer interrupts and compiles to PRG or RSID. Game builds do not support it.
`sampler` is the separate block for the Ultimate Audio sampler.
:::
