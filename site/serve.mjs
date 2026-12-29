// A static server for the built page under /sidsource/, the path it has on GitHub Pages: `npm run serve:site`.
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("dist", import.meta.url));
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".webm": "video/webm", ".mp4": "video/mp4", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
  ".pdf": "application/pdf", ".ttf": "font/ttf", ".yaml": "text/yaml; charset=utf-8",
};

const port = Number(process.env.PORT ?? 4173);
createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  // The audio tap of the tests and of measure.mjs is not part of the page. It needs a real address: WebKit loads no
  // worklet from a blob, and Chromium does not let Playwright answer for one.
  const tap = path === "/sidsource/probe-tap.js";
  const file = tap ? join(root, "../test/tap.js") : normalize(join(root, path.replace(/^\/sidsource\//, ""), path.endsWith("/") ? "index.html" : ""));
  let size;
  try {
    if (!tap && (!path.startsWith("/sidsource/") || !file.startsWith(root + sep))) throw new Error("outside");
    const stat = statSync(file);
    if (!stat.isFile()) throw new Error("not a file");
    size = stat.size;
  } catch {
    response.writeHead(404).end("Not found");
    return;
  }
  const headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "accept-ranges": "bytes" };
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
  if (range) {
    const from = Number(range[1]);
    const to = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
    response.writeHead(206, { ...headers, "content-range": `bytes ${from}-${to}/${size}`, "content-length": to - from + 1 });
    createReadStream(file, { start: from, end: to }).pipe(response);
  } else {
    response.writeHead(200, { ...headers, "content-length": size });
    createReadStream(file).pipe(response);
  }
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}/sidsource/`));
