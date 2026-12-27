# Music for games and demos {#games}

**What you will hear:** *Cave Run*: a title theme, the running music of the game and a short tune for game over, with
jump, coin and hit sounds that interrupt them.

## Songs for the stages of a game

{{score 13-songs.yaml}}

``` sh
sidwave play 13-songs.yaml --song 2
```

The title starts with the theme alone, the cave adds bass and drums, and the ending slows down and stops. All three
share the instruments and patterns, so three songs cost much less memory than three programs.

**One thing to change:** give the title `tempo: 93.98`.

## Sound effects

An *effect* takes one voice for a short time while the music goes on behind it. When it ends, the voice comes back at
the place the music has reached.

{{score 13-cave-run.yaml}}

`priority` decides what happens when two effects want the same voice: the higher number wins. `voices` lists the voices
an effect may take. Each step writes only the fields it names and lasts `wait` player calls.

## The player in your program

A game does not load a program of its own for the music. A *game build* is the player and its data at an address you
choose, without a BASIC line and without an interrupt of its own:

{{figure game-build: A game build at address $2000, with a symbol file for the 64tass assembler.}}

It writes `cave.bin` and `cave.64tass`. The first holds the player, the second the addresses:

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

`sidwave_stop` silences the voices. `--format asm` writes one include file with player and data instead, for 64tass,
ACME, KickAssembler or ca65; the [authoring guide]({{repo}}/sidwave/doc/authoring.md) has a complete program for each.

**One thing to change:** raise the `wait` of the coin's second step from 8 to 16. The coin rings longer.

::: depth
## In depth

The entry table is at the origin: `+0` init, `+3` play, `+6` stop, `+9` sfx, three bytes each. `init` takes the song in
A. `sfx` takes the effect number in A and the channel, 1 to 3 or `$FF`, in Y, and returns with carry clear when the
effect started. In a C64 program made by `compile`, `sfx` is at `$0816`: `POKE 780,0: POKE 782,255: SYS 2070`.

The player uses two bytes of zero page from `$FB`; `--zp` moves them. `--data-origin` puts the data at another address.
`--max-cycles` fails the build when a call would take longer than you allow, and `--reloc` writes which bytes change
when the build is moved by whole pages.

The effects engine adds 604 bytes and, with three effects stepping at once, up to about 790 cycles to a call. There are
32 effects of 255 steps. A PAL frame has 19656 cycles.
:::
