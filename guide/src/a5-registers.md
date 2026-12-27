# SID registers {#app-registers}

The first SID begins at `$D400`. Voice 2 uses the registers of voice 1 plus 7, and voice 3 plus 14.

## The registers of a voice {.unlisted}

| Address | Name | Contents |
|---|---|---|
| `$D400`, `$D401` | Frequency | Low and high byte of the 16-bit frequency value. |
| `$D402`, `$D403` | Pulse width | 12 bits; the upper 4 bits are in `$D403`. |
| `$D404` | Control | See the bits below. |
| `$D405` | Attack, decay | Attack in the upper 4 bits, decay in the lower. |
| `$D406` | Sustain, release | Sustain in the upper 4 bits, release in the lower. |

| Control bit | Score field | Effect |
|---|---|---|
| 0 | `gate` | Starts the attack when set, the release when cleared. |
| 1 | `sync` | Hard sync from the source voice. |
| 2 | `ring` | Ring modulation from the source voice. |
| 3 | `test` | Holds the oscillator at its start. |
| 4 | `tri` | Triangle. |
| 5 | `saw` | Sawtooth. |
| 6 | `pulse` | Pulse. |
| 7 | `noise` | Noise. |

The source voice of voice 1 is voice 3, of voice 2 voice 1, and of voice 3 voice 2.

## Filter, volume and inputs {.unlisted}

| Address | Contents |
|---|---|
| `$D415` | Cutoff, low 3 bits. |
| `$D416` | Cutoff, high 8 bits. |
| `$D417` | Resonance in bits 4 to 7; bits 0 to 2 route voices 1 to 3 through the filter, bit 3 the outside input. |
| `$D418` | Volume in bits 0 to 3; bit 4 low-pass, bit 5 band-pass, bit 6 high-pass, bit 7 mutes voice 3. |
| `$D419`, `$D41A` | Paddle inputs, read only. |
| `$D41B` | Output of the oscillator of voice 3, read only. |
| `$D41C` | Envelope of voice 3, read only. |

The player writes the registers `$D400` to `$D418` of every SID of a score. `sidwave trace` lists the writes, with
addresses counted from 0: address 24 is `$D418`.
