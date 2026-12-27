// The bundled examples declare SIDWave 1.8. The byte and address records of some tests were taken from the same
// scores as 1.7, which this release still reads, so those tests compile the examples with a 1.7 header.
import { readSidwaveExample } from "../../src/sidwaveExamples.js";

export const as17 = (text) => text.replace(/^sidwave: 1\.8$/m, "sidwave: 1.7");
export const readSidwaveExample17 = (name) => as17(readSidwaveExample(name));
