# Notes and frequencies {#app-notes}

For each note, the table gives its default frequency in hertz and its 16-bit SID register value in decimal.
The player uses round(frequency × 16777216 / clock), with a clock of 985248 Hz on PAL and 1022727 Hz on NTSC.
“none” means the result exceeds 65535. Use `mode` to set the video standard and `tuning` to change the pitches.

{{note-table}}
