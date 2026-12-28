# Tools for collections {#collections}

**What you will hear:** three short station signals in one file: morning, noon and night.

A collection of SID files needs names, lengths and notes on each tune. The commands of this chapter read and write them.
They work on single files and, where it says so, on folders.

## A file with three tunes

{{score 16-jukebox.yaml}}

``` sh
sidwave compile 16-jukebox.yaml -o signals.sid
sidwave play signals.sid --song 3
```

`title` and `author` go into the header of the SID file, and each song becomes one tune of the file. The `author` field is where you credit the composer.

{{experiment faster-night}}

## The header

{{figure sid-header: What a SID file says about itself.}}

`sidwave sid info` also reads a folder, one line for each file. `sid edit` changes a field and writes a new file:

``` sh
sidwave sid edit signals.sid --released "2026 A. Listener" --dry-run
sidwave sid edit signals.sid --released "2026 A. Listener" -o signals-2.sid
```

With `--dry-run` it prints the changes and writes nothing. It changes only the bytes of the fields you name.

## Lengths, notes and players

The High Voltage SID Collection (HVSC) keeps a database of song lengths, `Songlengths.md5`, and a file of notes,
`STIL.txt`. SIDWave reads both, and can add a length to a database of your own:

``` sh
sidwave songlengths write lengths.md5 signals.sid \
    --path /TUNES/signals.sid --times 0:04,0:04,0:05
sidwave songlengths lookup signals.sid --db lengths.md5
sidwave stil query <file in the collection> --hvsc ~/C64Music
```

The key of an entry is a checksum of the whole file. Every edit changes it, and `sid edit` prints the old and new key;
`songlengths write --from-md5` moves an entry. `sid player --sidid <file>` names the player of a tune from a signature
file that you supply.

## Many scores

``` sh
sidwave format songs/*.yaml --check
sidwave diff old.yaml new.yaml
sidwave transform song.yaml --transpose 2 -o song-d.yaml
```

`format` writes every score the same way, so that differences between versions are differences of the music. `diff`
lists changed values, `merge` joins two versions of one original, and `transform` transposes, changes the tempo or swaps
an instrument.

::: depth
## In depth

Databases in the older form, `Songlengths.txt`, are read and written too; their key covers the music and some header
fields, not the text fields. `songlengths verify` checks every entry of a database against the files below a folder.

The header strings hold 32 characters in Windows-1252. `sid edit` raises the version of a file when a field needs it,
and refuses a result that a player could not read. `--strict` also refuses a result that departs from the format
specification. Input files over 65,662 bytes are refused unless `--max-bytes` says otherwise. The details are in the
[collection guide]({{repo}}/sidwave/doc/hvsc.md).
:::
