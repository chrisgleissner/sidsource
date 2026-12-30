// Which characters of the score each voice is playing at which moment.

/** The words of a groove written as text: notes, holds, rests, drum letters and bracketed chords. */
const words = (text) => (text.match(/\([^)]*\)\S*|\S+/g) ?? []).filter((word) => word !== "|");

/** The entries of one pattern as short texts and the beats each lasts, or undefined for a form the page does not list. */
function patternEntries(pattern) {
  if (!pattern) return undefined;
  const length = pattern.length;
  let texts;
  if (Array.isArray(pattern.groove)) texts = pattern.groove.flatMap((entry) => (typeof entry === "string" ? words(entry) : [entry.note ?? entry.chord]));
  else if (typeof pattern.groove === "string") texts = words(pattern.groove);
  else if (typeof pattern.drums?.steps === "string") texts = [...pattern.drums.steps.replace(/[\s|]/g, "")];
  if (!texts || !length || !pattern.bars || texts.some((t) => typeof t !== "string")) return undefined;
  return { texts, length, bars: pattern.bars };
}

/** The instrument an entry plays; a hold or a rest keeps the one before. */
function sound(doc, voice, pattern, text, before) {
  if (text === "~" || text === "-") return before;
  const named = /@([\w-]+)/.exec(text)?.[1];
  return named ?? pattern.drums?.kit?.[text] ?? doc.kit?.[text] ?? voice.instrument;
}

/**
 * One row for every bar of every voice: the bar's entries, each with the second it starts.
 * A bar the page cannot list from the pattern has `entries: undefined`.
 */
export function scoreMap(doc, arrangement) {
  const { clock, fps } = arrangement;
  if (!clock?.sections || !doc.timeline) return undefined;
  const seconds = (beat) => clock.frameAt(beat) / fps;
  return doc.voices.slice(0, 3).map((voice, v) => {
    const bars = [];
    for (const span of clock.sections) {
      const layer = span.section.layers?.[`v${v + 1}`];
      const names = typeof layer === "string" ? layer.split(/\s+/).filter((n) => n && n !== "-") : [];
      const starts = clock.barStarts.filter((b) => b >= span.startBeat - 1e-6 && b < span.endBeat - 1e-6);
      const queue = [];
      for (const name of names) {
        const count = voice.patterns?.[name]?.bars ?? 1;
        for (let i = 0; i < count; i++) queue.push({ name, i });
      }
      starts.forEach((beat, n) => {
        const nextBeat = starts[n + 1] ?? span.endBeat;
        const row = { start: seconds(beat), end: seconds(nextBeat), bar: clock.barStarts.indexOf(beat) + 1, section: span.section.section };
        const slot = queue.length ? queue[n % queue.length] : undefined;
        if (slot) {
          row.pattern = slot.name;
          row.index = slot.i;
          const found = patternEntries(voice.patterns?.[slot.name]);
          if (found) {
            const perBar = found.texts.length / found.bars;
            if (Number.isInteger(perBar) && Math.abs(perBar * found.length - (nextBeat - beat)) < 1e-6) {
              let last = voice.instrument;
              row.entries = found.texts.slice(slot.i * perBar, (slot.i + 1) * perBar).map((text, k) => {
                last = sound(doc, voice, voice.patterns[slot.name], text, last);
                return { text: text.replace(/@.*$/, ""), sound: last, start: seconds(beat + k * found.length) };
              });
            }
          }
        }
        bars.push(row);
      });
    }
    return bars;
  });
}
