// The one list of the formats the page offers. The texts, the picture of the formats and the tests follow it: remove a
// format here to stop offering it. Ids are those of `sidsource formats --json`.

/**
 * Files the page opens and turns into a score. Empty until opened songs sound close enough to their editor; the page then
 * reads SID files only. Candidates: goattracker, sidwizard, cheesecutter, sf2, midi.
 */
export const OPEN = [];
/** Tracker files and MIDI the page writes from the score: only those that need no player file. */
export const EXPORT = OPEN.length ? ["goattracker", "sidwizard", "midi"] : [];
/** How each is named in a sentence, in a button and as a file. */
export const LABELS = {
  goattracker: { name: "GoatTracker", extension: ".sng" },
  sidwizard: { name: "SID-Wizard", extension: ".swm" },
  cheesecutter: { name: "CheeseCutter", extension: ".ct" },
  sf2: { name: "SID Factory II", extension: ".sf2" },
  midi: { name: "MIDI", extension: ".mid" },
};
