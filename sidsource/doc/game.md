# Using the player in a game

A game build is the player assembled at an address you choose. It has no BASIC stub, installs no interrupt, touches no CIA or KERNAL vector and leaves the call timing to your program. You call it from your own raster interrupt or main loop.

## Compile

```sh
sidsource compile song.sidsource.yaml --target game --origin 0x1000 --symbols acme -o song
```

This writes `song.bin`, the player and music at `$1000` (raw bytes, no load address), and `song.acme`, the symbol file. Load `song.bin` at `$1000` with your loader or include it in your build with `!binary` or `.incbin`. The summary line reports the cycles of one `play` call. `--json` prints the contract, the cycles and the exported labels.

| Option | Effect |
| --- | --- |
| `--origin <addr>` | Address of the entry table, `$0200` to `$CFFF`. The player, its variables and its data must end below `$D000`. Required. |
| `--data-origin <addr>` | Put the streams and tables in a second file, `song.data.bin`, at this address. The player file then holds only code, constants and the entry table. Both files belong together; the contract records a SHA-256 of the data, and `init` does not check it. |
| `--zp <addr>` | Zero page base of the player's pointers, `$02` to `$FE` (default `$FB`). A score with several SIDs needs four bytes, so the base must be at most `$FC`. |
| `--symbols <list>` | Symbol files to write next to the output, separated by commas: `64tass` (`song.64tass`), `acme` (`.acme`), `kickass` (`.kickass`), `ca65` (`.ca65`), `vice` (`.vice`), `json` (`.symbols.json`). |
| `--symbols-all` | Export every internal label too, as `sidsource_int_<label>`. |
| `--no-measure` | Skip the measurement run (see below). |
| `--format asm` | Write one assembler include with the bytes and symbols instead of the binaries; `--asm 64tass\|acme\|kickass\|ca65` selects the syntax. See [Using a score in an assembler project](authoring.md#using-a-score-in-an-assembler-project). |
| `--max-cycles <n>` | Write nothing and exit 5 when a play call takes more than `n` cycles (measured; with `--no-measure` the upper bound). |
| `--reloc` | Also write `<out>.reloc.json`, the bytes that change when the build moves by whole pages. |
| `--format sid` | Write a PSID file of the same player instead. Its start routine passes the clock to `init`, and the header records the largest free page range of `$0400`-`$CFFF`. |

In the library, `compileSidSource(doc, { target: "game", origin, dataOrigin, zeroPage, symbols })` returns `player`, `data`, `combined` (`Uint8Array`), `symbols`, `contract` and `cycles`.

## Call it from a raster interrupt

This program uses the symbol file written above. It starts the music at `$1000` and plays one frame per raster interrupt. It is assembled with ACME syntax; 64tass accepts the symbol file as it is.

```asm
        !source "song.acme"              ; sidsource_init, sidsource_play, sidsource_stop, ...

        * = $0801
        !byte $0b,$08,$0a,$00,$9e,$32,$30,$36,$31,$00,$00,$00   ; 10 SYS2061

start:  sei
        lda #$7f
        sta $dc0d                        ; CIA1 interrupts off
        lda $dc0d
        lda #$01
        sta $d01a                        ; raster interrupt on
        lda #$fa
        sta $d012                        ; at raster line $FA
        lda $d011
        and #$7f
        sta $d011
        lda #0                           ; A = subtune 0
        ldx #$ff                         ; X = $FF: PAL or NTSC from the KERNAL flag at $02A6
        jsr sidsource_init
        lda #<irq
        sta $0314
        lda #>irq
        sta $0315
        cli
main:   jmp main                         ; your game goes here

irq:    lda #$01
        sta $d019                        ; acknowledge the raster interrupt
        jsr sidsource_play                 ; one play call per frame
        jmp $ea81                        ; restore A, X, Y and return from the interrupt
```

Call `sidsource_stop` to silence the voices when the game state changes. `stop` leaves interrupts alone; to start the music again, call `init`.

A score with multispeed (`speed` above 1) needs `speed` play calls per video frame, evenly spaced over the frame. Use `speed` raster interrupts per frame, for example one every `312 / speed` lines on PAL (263 lines on NTSC), and call `play` from each. The contract field `playCallsPerFrame` holds the number.

## Contract

| Item | Guarantee |
| --- | --- |
| Entry points | `origin+0` init, `+3` play, `+6` stop, `+9` sfx. Each is a three byte jump. `sfx` is a one byte `rts` stub unless the score defines `effects`, when it is a jump to the effect entry; the table never changes its layout. |
| `init` input | `A` = song index, 0-based. A score without `songs` has only song 0 and ignores other values; with `songs`, an index beyond the last song plays song 0 (see [Songs](#songs)). `X` = clock: 0 PAL, 1 NTSC (any other value counts as NTSC), `$FF` reads the KERNAL flag at `$02A6` (nonzero on PAL); do not place the player over `$02A6` if you pass `$FF` (the build warns). `init` silences the SID registers and resets the song. |
| `play`, `stop` input | None. Call `play` once per play period. |
| Registers | `init`, `play` and `stop` clobber A, X and Y. The interrupt and decimal flags are never changed; the other flags are undefined on return. |
| Processor port `$01` | Saved on entry, set to `$36` while the routine runs (I/O and KERNAL visible, BASIC ROM off), restored on return. |
| Zero page | `--zp` base and the byte after it (`ptr`); with several SIDs also the next two bytes (`sid_io`). Saved and restored by `play`. |
| SID registers | `$D400`-`$D418` of every SID of the score, written in the same order as the PRG player. The PRG, the PSID and the game build produce identical register writes. |
| RAM written | Only the ranges in `contract.ram`, which lie inside the player image and in the variable block that follows it (`sidsource_ram` to `sidsource_ram_end`). The variable block is not part of the file; keep it free. A score with a voice `detune` also patches four operand bytes inside the image (listed in `contract.patchedCode`), so the player cannot run from ROM then. Nothing else is written. |
| Interrupts | None used. No interrupt vector, CIA or VIC timer is touched. |
| Stack | `contract.maxStackBytes` bytes at most, return address included, measured over the whole song. |
| Cycles | `cycles.worst` is measured: the build runs every play call of the song plus one more pass of the loop on the bundled 6502 emulator, with the call through the entry table. `cycles.estimatedWorst` is the compiler's upper bound. The build fails when the measured value exceeds the estimate. The average is `cycles.average`. VIC and DMA stalls are not included. |
| Ultimate Audio sampler | With `sampler.bank.load: external`. The game loads the bank into the REU, calls `sidsource_sampler_detect` once before `init` and finds the result at `sidsource_sampler_present`; the player then also writes `$DF20`-`$DFFF`. `contract.sampler` lists the bank. |
| Not supported | CIA2 digi samples (`samples:`), which need an installed NMI. A build with a KERNAL that is banked out is not offered; the player sets `$01` to `$36` itself. `cpu: turbo` builds, but the build does not switch the CPU speed. |

The symbol files export `sidsource_init`, `sidsource_play`, `sidsource_stop`, `sidsource_sfx`, `sidsource_ram`, `sidsource_ram_end`, `sidsource_data` and `sidsource_data_end` (with `--data-origin`), `sidsource_zp_ptr`, `sidsource_zp_sid_io` (several SIDs), `sidsource_play_calls_per_frame` and, with songs, `sidsource_songs`. The ACME, KickAssembler and ca65 files also carry the contract as comments.

## Songs

A score can hold several songs that share one player, one instrument table and the same patterns and named sections. Each song has its own `timeline` and may set `loop`, `tempo` and `speed`. [`game_songs.yaml`](../data/sound/examples/game_songs.yaml) has a title tune, an in-game loop and a game-over jingle:

```yaml
sidsource: 1.8
# instruments, voices and sections as in any score
songs:
  - { name: title, timeline: [intro, verse, bridge, verse] }
  - { name: ingame, tempo: 140, loop: drive, timeline: [intro, drive, rise, drive, bridge] }  # repeats from "drive"
  - { name: gameover, tempo: 90, loop: false, timeline: [fallen, { bars: 2, layers: { v3: low } }] }  # plays once
```

The three songs compile to 3091 bytes as one player, against 6205 bytes as three separate PRGs. The game build starts a song when you call `sidsource_init` with its index in `A` (`lda #1 : ldx #0 : jsr sidsource_init`); `init` resets the player, so any song can start at any time. A song with `loop: false` stops writing registers when it ends. `contract.songs` lists the play calls per frame, the loop behaviour and the length of every song, and the cycles are measured for each song. A PRG plays song 0 (or the song given as the `song` option of `compileSidSourceToPrg`); a PSID records the song count and takes the song in `A` as the PSID format defines. At most 32 songs, and songs times voice channels (3 per SID) at most 255. The language rules are in [`sidsource.md`](../data/sound/sidsource.md#songs).

## Sound effects

A score can define sound effects that the game starts at run time, over the music. An effect is a short list of steps (frequency, waveform, pulse width, envelope, gate, filter routing and the number of play calls each step lasts) with a priority from 0 to 15 and the voices of the first SID it may use. While an effect owns a voice, the music keeps running but writes that voice into a shadow instead of the SID; when the effect ends, the shadow goes to the SID in the same play call and the music continues where it is. [`raster_bars.yaml`](https://github.com/chrisgleissner/sidsource/blob/main/sidsource/examples/game/raster_bars.yaml) has one effect:

```yaml
effects:
  pew:
    priority: 8
    voices: [3]
    steps:
      - { freq: 2400, wave: pulse, pulse: 0.25, adsr: [0, 0, 15, 6] }
      - { freq: 1800 }
      - { freq: 1300 }
      - { freq: 900 }
      - { freq: 600 }
      - { gate: false, wait: 3 }
```

The entry `sfx` (`origin+9`) takes the effect index in `A` (the position in the mapping; the symbol file defines `sidsource_fx_<name>`) and the voice in `Y` (1 to 3, or `$FF` for any voice the effect allows). It returns carry clear when the effect started and carry set when it was rejected: no free voice or only voices that play an effect of equal or higher priority, a voice the effect does not allow, an unknown effect, or a play-once song that has ended. The effect begins with the next `play` call. A voice that no effect plays is free; otherwise the lowest-priority effect below the new one is replaced, and the same effect restarts on its own voice. `sfx` disables interrupts while it runs and restores the interrupt flag, so the main program may call it while a raster interrupt calls `play`.

```asm
        lda #sidsource_fx_pew              ; effect index
        ldy #$ff                         ; any allowed voice
        jsr sidsource_sfx                  ; carry clear: started
```

In a PRG the entry is `$0816`: `POKE 780,0: POKE 782,255: SYS 2070` from BASIC, `lda #0 : ldy #$ff : jsr $0816` from machine code. A PSID has the same entry but no standard way to call it. Costs: 604 bytes of engine, 4 bytes per effect and 11 per step; up to about 790 more cycles in a play call with three effects stepping at once (the game build's `cycles.withEffects` measures it). Limits: 32 effects of 255 steps, 1 to 3 voices of the first SID, no centred voices. The rules and the allocation order are in [`sidsource.md`](../data/sound/sidsource.md#effects).

## Example game programs

[`examples/game`](https://github.com/chrisgleissner/sidsource/tree/main/sidsource/examples/game) in the repository has two small games-in-miniature. Each is a SIDSource score with effects (`.yaml`) and a 6502 program (`.asm`) that the build script assembles with 6502-toolkit behind the player into one PRG:

| Program | What it does |
| --- | --- |
| `raster_bars` | A raster interrupt plays the music, starts the effect `pew` on voice 3 when the fire button of joystick port 2 goes down, and draws 64 lines of scrolling raster bars. |
| `sprite_bounce` | A sprite moves across the screen (joystick port 2 steers it) and bounces off the edges. The effect `bounce` plays on a hit at the left or right edge and `thud` on a hit at the top or bottom edge; a corner hit plays both. |

```sh
npm run build
npm run examples:game          # writes examples/game/out/raster_bars.prg and sprite_bounce.prg
x64sc -autostart examples/game/out/raster_bars.prg
```

The build compiles the score at the first page behind the program, passes the ACME symbol file to the assembler as `music.acme`, and assembles the program twice because its size does not depend on the player's address but the symbol values do. The tests (`test/sidSourceGameDemos.test.mjs`) run both programs on the bundled emulator for 600 and 900 frames with scripted joystick input in `$DC00` and a raster position that follows the cycle count: the effect starts in the frame after the press or the hit, the voices that no effect owns write exactly what the plain score writes, the voice gets its music back, the bars and the sprite registers match a model, and the cycles of one frame stay below the PAL budget of 63 x 312 = 19656 cycles. In the frame where player and program together take the most, `raster_bars` spends 2337 cycles in the player, 2419 in its own code and 4304 in the loop that waits for the raster lines of the bars (9060 in all). Without the wait loop it leaves 19656 - 2337 - 2419 = 14900 cycles of every frame for a game; `sprite_bounce` takes 2022 for the player and 174 for its own code, and leaves 17460.

The PRG output is different: it is a standalone program at `$0801` that takes over the CIA 1 timer IRQ, uses zero-page bytes `$FB/$FC` (restored after each call; more with several SIDs) and ends below `$D000`. Its PSID has init at `$0810` and play at `$0813`.
