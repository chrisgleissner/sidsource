// Scores on the page import no libraries and use no sampler, so no hash is ever needed.
export const createHash = () => {
  throw new Error("This feature needs the sidsource command line tool.");
};
