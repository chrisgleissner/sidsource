// Browser stand-in for the one `node:path` function the compiler calls on a score without imports.
export const extname = (path) => {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot) : "";
};
