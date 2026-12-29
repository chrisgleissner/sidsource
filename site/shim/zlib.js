// Browser stand-in for the part of `node:zlib` the converters call.
import { inflateSync as inflateRaw, unzlibSync, zlibSync } from "fflate";

export const constants = { Z_SYNC_FLUSH: 2 };
export const inflateSync = (bytes) => Buffer.from(unzlibSync(bytes));
export const deflateSync = (bytes) => Buffer.from(zlibSync(bytes));
export const inflateRawSync = (bytes) => Buffer.from(inflateRaw(bytes));
export const crc32 = () => {
  throw new Error("This feature needs the sidsource command line tool.");
};
