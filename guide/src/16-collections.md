# Tools for collections {#collections}

**What you will hear** is the third of three short tunes in one SID file.

Use these commands to read SID file metadata, edit header fields and look up tune lengths and notes.

## A file with three tunes

{{score 16-jukebox.yaml}}

``` sh
sidwave compile 16-jukebox.yaml -o signals.sid
sidwave play signals.sid --song 3
```

`title` and `author` go into the SID file header. Each song becomes a selectable *subtune*. Press Ctrl-C
in the terminal to stop playback.

**One thing to change:** put your own name in `author`.

## The header

{{figure sid-header: What a SID file says about itself.}}

Run `sidwave sid info signals.sid` to read the header. You can also pass a directory. The first command
below previews a header edit. The second writes a copy with new release text.

``` sh
sidwave sid edit signals.sid --released "2026 A. Listener" --dry-run
sidwave sid edit signals.sid --released "2026 A. Listener" -o signals-2.sid
```

`signals-2.sid` keeps the music data and has an updated header.

## Lengths, notes and players

The High Voltage SID Collection (HVSC) keeps tune lengths in `Songlengths.md5` and notes in `STIL.txt`.
Save an empty file called `lengths.md5` in the terminal folder. The commands add and look up its entry for `signals.sid`.

``` sh
sidwave songlengths write lengths.md5 signals.sid \
    --path /TUNES/signals.sid --times 0:04,0:04,0:05
sidwave songlengths lookup signals.sid --db lengths.md5
```

To look up notes, run:

``` sh
sidwave stil query /MUSICIANS/H/Hubbard_Rob/Commando.sid --hvsc ~/C64Music
```

Use a path from your installed collection and set `--hvsc` to its root. To identify the player with a SIDId signature file that you supply, run:

``` sh
sidwave sid player signals.sid --sidid sidid.cfg
```

A `.md5` database key identifies the whole file. A header edit changes the key. `sid edit` prints both keys.
`songlengths write --from-md5` moves an entry to the key of the edited file.

## Many scores

``` sh
sidwave format songs/*.yaml --check
sidwave diff old.yaml new.yaml
sidwave transform song.yaml --transpose 2 -o song-d.yaml
```

Use your own filenames in these examples. `format --check` checks formatting without editing. `diff` shows
field changes. `transform --transpose 2` writes a new score raised by two semitones.

::: depth
## In depth

The older `Songlengths.txt` uses a key based on music data and playback fields, so title and author edits
keep its key. `songlengths verify` checks entries with path comments against the collection.

The header text fields hold 32 bytes each in Windows-1252. `sid edit` can raise the version for fields that
need it. `--strict` rejects format warnings. `--max-bytes` changes the default SID input limit of 65,662 bytes.
See the
[collection guide]({{repo}}/sidwave/doc/hvsc.md).
:::
