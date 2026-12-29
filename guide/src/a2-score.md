# Score reference {#app-score}

Find [pattern text](#score-pattern-text), [note objects](#score-note-objects), [hard restart](#score-hard-restart),
[wave tables](#score-wavetable), [pulse and filter tables](#score-pulse-and-filter-tables), [tracks](#score-tracks) or
[songs](#score-songs) below. The [language reference]({{repo}}/sidsource/data/sound/sidsource.md) has full rules and examples.

Choose `timeline`, `tracks` or `songs` at the top level. Timeline `loop_to` takes a section name or a 1-based entry
number and excludes `end` and `length_bars`. See [loop and end behaviour]({{repo}}/sidsource/data/sound/sidsource.md#end-and-loop).

`call_rate` (16–480 calls/s) overrides the default rate of `speed` calls per video frame and excludes `songs`.
`call_spacing` requires `call_rate` and repeats a list of 2–32 weights (integers 1–32) at that mean rate. Frame-based durations still
count `speed` calls per frame. See [custom call timing]({{repo}}/sidsource/data/sound/sidsource.md#player-calls-per-second).

`gate_off` sets how many frames before a note ends to clear its gate. A note's value overrides the pattern's,
which overrides the instrument's. With `extends`, each supplied field replaces the inherited field as a whole,
and a new `wavetable` drops the inherited `loop`.
In a pulse table, `continue: true` keeps the channel's width at attack. `reset: false` keeps the table position
when the instrument stays the same.

::: long

{{score-reference}}

:::
