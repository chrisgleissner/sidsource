// The converters run without files in the browser: nothing exists, and reading or writing says so.
const none = () => {
  throw new Error("This feature needs the sidsource command line tool.");
};
export const existsSync = () => false;
export const readFileSync = none, writeFileSync = none, readdirSync = none, statSync = none, mkdirSync = none, renameSync = none, rmSync = none, copyFileSync = none, closeSync = none, fstatSync = none, openSync = none, readSync = none, realpathSync = none;
export default { existsSync, readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, renameSync, rmSync, copyFileSync };
