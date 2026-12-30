# SID registers {#app-registers}

These addresses use the standard SID base `$D400`. For another SID, add the same offsets to its base address.
On each chip, channel 2 uses the registers of channel 1 plus 7, and channel 3 plus 14.

## The registers of a voice {.unlisted}

| Address | Name | Contents |
|---|---|---|
| `$D400`, `$D401` | Frequency | Low and high byte of the 16-bit frequency value. |
| `$D402`, `$D403` | Pulse width | 12 bits. The upper 4 bits are in `$D403`. |
| `$D404` | Control | See the bits below. |
| `$D405` | Attack, decay | Attack in the upper 4 bits, decay in the lower. |
| `$D406` | Sustain, release | Sustain in the upper 4 bits, release in the lower. |

| Control bit | Score field | Effect |
|---|---|---|
| 0 | `gate` | A rising edge starts attack. A falling edge starts release. |
| 1 | `sync` | Resets the oscillator on the source oscillator's high-bit rise. |
| 2 | `ring` | Changes the triangle waveform using the source oscillator's high bit. |
| 3 | `test` | Resets and holds the oscillator. |
| 4 | `tri` | Triangle. |
| 5 | `saw` | Sawtooth. |
| 6 | `pulse` | Pulse. |
| 7 | `noise` | Noise. |

The source channel for 1 is 3, for 2 is 1 and for 3 is 2, all on the same SID.

## Filter, volume and inputs {.unlisted}

| Address | Contents |
|---|---|
| `$D415` | Cutoff, low 3 bits. |
| `$D416` | Cutoff, high 8 bits. |
| `$D417` | Bits 4–7 set resonance. Bits 0–2 route channels 1–3 through the filter. Bit 3 routes the external input. |
| `$D418` | Bits 0–3 set volume. Bits 4, 5 and 6 enable low-pass, band-pass and high-pass. Bit 7 mutes channel 3's direct output. |
| `$D419`, `$D41A` | Paddle inputs, read only. |
| `$D41B` | Output of the oscillator of voice 3, read only. |
| `$D41C` | Envelope of voice 3, read only. |

`sidsource trace 04-bass.yaml --seconds 1 -o writes.csv` saves chip index, register offset, value and cycle.
Chip indexes start at 0. Register offset 24 is the volume and filter mode register (`$D418` on the first SID).
