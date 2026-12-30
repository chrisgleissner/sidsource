// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The page that plays the sound of `sidsource live` where no program of the system plays a stream. A server on 127.0.0.1
// serves four files of this package and one WebSocket. The address holds a random token, and requests that name another
// host or come from another origin are refused, so no other page in the browser can read or disturb the session.

import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { performance } from "node:perf_hooks";
import { spawn } from "node:child_process";
import { SidSourceOperationError } from "../../cliCore.js";
import type { LiveOutput } from "./output.js";

const FILES: Record<string, [file: string, type: string]> = {
  "": ["index.html", "text/html; charset=utf-8"],
  "live.js": ["live.js", "text/javascript; charset=utf-8"],
  "socket.js": ["socket.js", "text/javascript; charset=utf-8"],
  "worklet.js": ["worklet.js", "text/javascript; charset=utf-8"],
};
const HEADERS = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store", "cross-origin-resource-policy": "same-origin",
};
/** The largest message that the page sends is a short JSON text. */
const MAX_MESSAGE = 4096;
/** The longest request head, and the time a request may take. */
const MAX_HEAD = 16_384, REQUEST_MS = 10_000;
/** Longest time for which the position is estimated from the last report. */
const REPORT_MS = 60;

export interface PageOutput extends LiveOutput { readonly url: string }

/** One unmasked WebSocket message to the page. */
function frame(opcode: number, data: Uint8Array): Buffer {
  const { length } = data;
  const head = length < 126 ? Buffer.from([0x80 | opcode, length])
    : length < 65_536 ? Buffer.from([0x80 | opcode, 126, length >> 8, length & 0xff])
      : Buffer.from([0x80 | opcode, 127, 0, 0, 0, 0, length >>> 24, (length >> 16) & 0xff, (length >> 8) & 0xff, length & 0xff]);
  return Buffer.concat([head, data]);
}

/** Reads the masked, unfragmented messages of a browser; anything else ends the connection. */
function reader(onText: (text: string) => void, onClose: () => void): (data: Buffer) => void {
  let buffer = Buffer.alloc(0);
  return (data) => {
    buffer = Buffer.concat([buffer, data]);
    while (buffer.length >= 2) {
      const opcode = buffer[0]! & 15;
      let length = buffer[1]! & 127, at = 2;
      if (!(buffer[0]! & 0x80) || !(buffer[1]! & 0x80) || length === 127) return onClose();
      if (length === 126) {
        if (buffer.length < 4) return;
        length = buffer.readUInt16BE(2);
        at = 4;
      }
      if (length > MAX_MESSAGE) return onClose();
      if (buffer.length < at + 4 + length) return;
      const mask = buffer.subarray(at, at + 4);
      const body = Buffer.from(buffer.subarray(at + 4, at + 4 + length));
      for (let i = 0; i < length; i++) body[i] = body[i]! ^ mask[i & 3]!;
      buffer = buffer.subarray(at + 4 + length);
      if (opcode === 8) return onClose();
      if (opcode === 1) onText(body.toString("utf8"));
    }
  };
}

export async function openPageOutput(sampleRate: number, port = 0): Promise<PageOutput> {
  const token = randomBytes(16).toString("hex");
  let origin = "";
  let socket: Socket | undefined;
  let playing = false, sent = 0, played = 0, reportedAt = 0, underruns = 0, deviceDelay = 0;
  let status = '{"type":"status"}';
  let fail!: (error: unknown) => void;
  const failed = new Promise<never>((_, reject) => { fail = reject; });
  failed.catch(() => {});

  const connections = new Set<Socket>();
  const answer = (next: Socket, code: string, body: string | Uint8Array = "", type = "text/plain") => {
    const head = Object.entries({ ...HEADERS, "content-type": type, "content-length": String(Buffer.byteLength(body)), connection: "close" });
    next.end(Buffer.concat([Buffer.from(`HTTP/1.1 ${code}\r\n${head.map(([name, value]) => `${name}: ${value}\r\n`).join("")}\r\n`), Buffer.from(body)]));
  };

  /** Answers one request without a body. `rest` is what followed it. */
  const serve = (next: Socket, head: string, rest: Buffer) => {
    const [first = "", ...fields] = head.split("\r\n");
    const [, method, target] = /^([A-Z]+) (\S+) HTTP\/1\.1$/.exec(first) ?? [];
    const headers = new Map<string, string>();
    for (const field of fields) {
      const at = field.indexOf(":");
      const name = field.slice(0, at).toLowerCase();
      if (at < 1 || headers.has(name)) return answer(next, "400 Bad Request");
      headers.set(name, field.slice(at + 1).trim());
    }
    if (!method || !target) return answer(next, "400 Bad Request");
    const from = headers.get("origin");
    if (headers.get("host") !== origin.slice("http://".length) || (from !== undefined && from !== origin) || !target.startsWith(`/${token}/`)) {
      return answer(next, "403 Forbidden", "Forbidden\n");
    }
    const path = target.slice(token.length + 2);
    const key = headers.get("sec-websocket-key");
    if (headers.get("upgrade")?.toLowerCase() === "websocket") {
      // A browser always names the origin of the page that opens a WebSocket.
      if (path !== "sound" || from === undefined || key === undefined || method !== "GET") return answer(next, "403 Forbidden", "Forbidden\n");
      return listen(next, key, rest);
    }
    const known = Object.prototype.hasOwnProperty.call(FILES, path) ? FILES[path] : undefined;
    if (!known) return answer(next, "404 Not Found", "Not found\n");
    if (method !== "GET") return answer(next, "405 Method Not Allowed");
    answer(next, "200 OK", readFileSync(new URL(`../../../data/live/${known[0]}`, import.meta.url)), known[1]);
  };

  // The server is written on plain sockets, because Bun does not deliver what is written to the socket of an HTTP upgrade.
  const server = createServer((next) => {
    connections.add(next);
    next.on("close", () => connections.delete(next));
    next.on("error", () => {});
    next.setTimeout(REQUEST_MS, () => next.destroy());
    let head = Buffer.alloc(0);
    const collect = (data: Buffer) => {
      head = Buffer.concat([head, data]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0 && head.length <= MAX_HEAD) return;
      next.off("data", collect);
      if (end < 0) return answer(next, "431 Request Header Fields Too Large");
      serve(next, head.toString("latin1", 0, end), head.subarray(end + 4));
    };
    next.on("data", collect);
  });

  /** Makes the connection the WebSocket that has the sound. */
  const listen = (next: Socket, key: string, rest: Buffer) => {
    next.setTimeout(0);
    const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    next.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    next.setNoDelay(true);
    // The page that was opened last has the sound.
    socket?.end(frame(1, Buffer.from('{"type":"replaced"}')));
    socket = next;
    playing = false;
    const leave = () => {
      next.destroy();
      if (socket === next) { socket = undefined; playing = false; }
    };
    const read = reader((text) => {
      if (socket !== next) return;
      let message: { type?: unknown; samples?: unknown; underruns?: unknown; delay?: unknown };
      try { message = JSON.parse(text) as typeof message; } catch { return leave(); }
      if (message.type === "start") {
        playing = true;
        sent = played = 0;
        reportedAt = performance.now();
      } else if (message.type === "played" && typeof message.samples === "number") {
        played = message.samples;
        reportedAt = performance.now();
        if (message.underruns === 1) underruns++;
        if (typeof message.delay === "number" && message.delay >= 0 && message.delay < 5) deviceDelay = message.delay;
      }
    }, leave);
    next.on("data", read);
    next.on("close", leave);
    next.write(frame(1, Buffer.from(status)));
    if (rest.length) read(rest);
  };
  server.on("error", (error) => fail(error));
  await new Promise<void>((done, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => reject(new SidSourceOperationError("engine_unavailable", `cannot serve the page on 127.0.0.1${port ? `:${port}` : ""}: ${error.code ?? error.message}`)));
    server.listen(port, "127.0.0.1", done);
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `${origin}/${token}/`, detail: "the browser", sampleRate, failed,
    get deviceDelay() { return deviceDelay; },
    get underruns() { return underruns; },
    pending() {
      if (!playing) return undefined;
      return Math.max(0, sent - played - Math.min(REPORT_MS, performance.now() - reportedAt) / 1000 * sampleRate);
    },
    write(samples) {
      sent += samples.length;
      socket?.write(frame(2, new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)));
    },
    show(next) {
      status = JSON.stringify({ type: "status", ...next });
      socket?.write(frame(1, Buffer.from(status)));
    },
    async close() {
      socket?.end(frame(1, Buffer.from('{"type":"ended"}')));
      socket = undefined;
      const closed = new Promise<void>((done) => server.close(() => done()));
      // The last message leaves before the connections are cut.
      setTimeout(() => { for (const next of connections) next.destroy(); }, 50);
      await closed;
    },
  };
}

/** Opens `url` in the default browser. The caller prints the address too, for a system without one. */
export function openBrowser(url: string, platform: NodeJS.Platform = process.platform): void {
  const [command, args] = platform === "darwin" ? ["open", [url]] as const
    : platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]] as const
      : ["xdg-open", [url]] as const;
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}
