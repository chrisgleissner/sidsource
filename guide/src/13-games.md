# Music for games and demos {#games}

**What you will hear** is the in-game music of *Cave Run*. The file also has title and game-over tunes.

## Songs for the stages of a game

{{score 13-songs.yaml}}

``` sh
sidwave play 13-songs.yaml --song 2
```

`--song 2` plays the cave music with bass and drums. Song 1 is the title and song 3 is the slower ending.
The songs share the player, instruments and patterns in a single build.

**One thing to change:** give the title `tempo: 93.98`.

## Sound effects

The game triggers a *sound effect* by calling the player. An effect temporarily uses one voice. When it ends,
that voice resumes at the current point in the music.

{{score 13-cave-run.yaml}}

`voices` lists allowed channels on the first SID. The player prefers a free channel. It can replace a running
effect if the new `priority` is strictly higher, or restart the same effect. Each step lasts `wait` player calls.

## The player in your program

A *game build* gives your program the player and data at a chosen address. Your program calls the player on
schedule. Save the complete `13-cave-run.yaml` as `cave.yaml`, then run the command in the figure.

{{figure game-build: A game build at address $2000, with a symbol file for the 64tass assembler.}}

Place `cave.bin` at `$2000` in your program and include `cave.64tass` in your 64tass assembly source for
the routine addresses. The calls below initialise song index 1, play a frame and request a coin sound.

``` asm
        lda #1              ; song 1: the cave
        ldx #0
        jsr sidwave_init
        ...
        jsr sidwave_play    ; once in every frame
        ...
        lda #sidwave_fx_coin
        ldy #$ff            ; any voice the effect allows
        jsr sidwave_sfx
```

`sidwave_stop` silences the voices. With `--format asm --asm 64tass`, the game build writes a source include
file containing the player and data. The [game player guide]({{repo}}/sidwave/doc/game.md) describes integration and
the ACME, KickAssembler and ca65 targets.

**One thing to change:** raise the `wait` of the coin's second step from 8 to 16. The coin rings longer.

::: depth
## In depth

The entry offsets from the origin are `+0` init, `+3` play, `+6` stop and `+9` sfx. `init` takes the
0-based song index in A. Call `play` at the song's documented call rate. `sfx` takes the 0-based effect index
in A and the channel (1 to 3 or `$FF`) in Y. Carry clear means accepted. The effect starts on the next play call.

`--zp` moves the zero-page workspace (default `$FB`, two bytes for one SID or four for multiple SIDs).
`--data-origin` writes data to a separate binary. `--max-cycles` sets the play-call budget. `--reloc` writes
relocation offsets for moving the build by whole pages.

An effect has up to 255 steps and a score has up to 32 effects. The game build reports the cycle cost, including
calls with running effects. A PAL frame has 19656 cycles before system overhead.
:::
