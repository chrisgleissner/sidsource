// Browser stand-in for the parts of `node:path` the compiler and the converters call: names only, no directories.
export const sep = "/";
export const basename = (path, ext = "") => {
  const base = path.slice(path.lastIndexOf("/") + 1);
  return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base;
};
export const extname = (path) => {
  const base = basename(path);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot) : "";
};
export const dirname = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) || "/" : ".");
export const isAbsolute = (path) => path.startsWith("/");
export const join = (...parts) => parts.filter(Boolean).join("/");
export const resolve = join;
export const relative = (_, to) => to;
export const parse = (path) => ({ root: "", dir: dirname(path), base: basename(path), ext: extname(path), name: basename(path, extname(path)) });
export default { sep, basename, extname, dirname, isAbsolute, join, resolve, relative, parse };
