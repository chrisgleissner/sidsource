// The bundled examples declare SIDSource 1.8. The byte and address records of some tests were taken from the same
// scores as 1.7, which this release still reads, so those tests compile the examples with a 1.7 header.
import { readSidSourceExample } from "../../src/sidSourceExamples.js";

export const as17 = (text) => text.replace(/^sidsource: 1\.8$/m, "sidsource: 1.7");
export const readSidSourceExample17 = (name) => as17(readSidSourceExample(name));
