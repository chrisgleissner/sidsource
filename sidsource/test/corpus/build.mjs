// Builds the corpus: every case in every format whose encoder can express it.
import { CASES } from "./cases.mjs";
import { FORMATS, FORMAT_IDS } from "./formats.mjs";
import { Unsupported } from "./spec.mjs";

/** The bytes of a definition in a format, or why the format cannot express it. */
export function encode(format, spec) {
  try {
    return { bytes: Buffer.from(FORMATS[format].encode(spec)) };
  } catch (error) {
    if (error instanceof Unsupported) return { unsupported: error.message };
    throw error;
  }
}

/** `{ id, category, format, spec, expect }` of every case and format; formats whose encoder lacks its tool are left out. */
export function corpus(formats = FORMAT_IDS) {
  return CASES.flatMap((c) => formats.filter((format) => (c.formats?.includes(format) ?? true) && FORMATS[format].encodes()).flatMap((format) => {
    const spec = c.build();
    const { bytes } = encode(format, spec);
    return bytes ? [{ id: c.id, category: c.category, format, spec, expect: c.expect, bytes }] : [];
  }));
}
