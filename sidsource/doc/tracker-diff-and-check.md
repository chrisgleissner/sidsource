# Tracker diffs and build limits

## sidsource diff on tracker files

`sidsource diff old.sng new.sng` compares two files of GoatTracker (`.sng`), SID-Wizard (`.swm`, `.sws`), CheeseCutter
(`.ct`) or SID Factory II (`.sf2`, driver 11) by their content. Each line names a place as the editor shows it: pattern
and instrument numbers in hexadecimal, rows in decimal for GoatTracker and in hexadecimal for the others, order list
positions, and table rows (GoatTracker counts them from 01). Equal changes share a line.

- Elements are matched by number. A pattern or an instrument that was moved or renumbered is matched by its content.
- A value that a row takes from a shared table (a speed or command table) is reported in the table, not on every row.
- "no longer shared" means that order positions which played one pattern now play different ones.
- The file size is always compared. The peak cycles of a player call, and for GoatTracker the packed size, are measured
  when the editor's own player is available (see [conversion-guarantees.md](conversion-guarantees.md) for the tools).
  Cycles are CPU cycles of the player routine without the VIC's cycle stealing.
- `--audible` lists the time ranges in which the register writes of the two players differ. A change of tempo moves all
  later notes, so it marks everything after it.

The exit code is 0 when nothing differs, 1 when something does, 2 for two different formats and 3 for a file that
cannot be read. To check a conversion between formats, use `sidsource convert --verify-native`.

### Tracker diffs in git

With the attributes file in the repository and the driver configured, `git diff` and `git log -p --ext-diff` show the
musical diff:

```gitattributes
# .gitattributes
*.sng diff=sidsource
*.swm diff=sidsource
*.ct  diff=sidsource
*.sf2 diff=sidsource
```

```sh
# once per clone; sidsource must be on the PATH of the shell that git uses
git config diff.sidsource.command "sidsource diff --git"
```

The driver does not run the players, so it needs no tools.

## sidsource check

`sidsource check <file> [--max-bytes <n>] [--max-cycles <n>]` reports what a game or demo has to reserve for a piece of
music and fails when a limit is broken. See `sidsource check --help`.

| Value | Score | Tracker file |
| --- | --- | --- |
| Size in memory, load range | game build | GoatTracker only (the build of `gt2reloc`) |
| Zero page | contract of the game build | written by the editor's player in the measured calls |
| Worst-case estimate | analytic upper bound | unknown |
| Measured peak cycles | game build on the emulator | editor's player on the emulator |
| Play rate, SID addresses | yes | when the player is available |
| Sound effects | effects of the score | unknown |

`--max-cycles` is compared with the measured peak, never with the estimate. A limit on an unknown value fails.

| Exit | Meaning |
| --- | --- |
| 0 | every limit is met, or no limit was given |
| 5 | a limit is exceeded |
| 6 | a limit cannot be checked because its value is unknown |
| 2, 3 | usage error, unreadable input |

### A build step with limits

```yaml
# .github/workflows/music.yml
name: music limits
on: [push, pull_request]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with: { node-version: 24 }
      - run: npm install --global sidsource
      # The step fails with exit code 5 when the title music outgrows its memory block or its raster budget.
      - run: sidsource check music/title.sidwave.yaml --max-bytes 8192 --max-cycles 4500
```
