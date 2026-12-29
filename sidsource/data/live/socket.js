// Receives the sound of `sidsource live` in a thread of its own, which a hidden tab does not slow down.
const address = new URL("sound", self.location.href);
address.protocol = "ws:";
const socket = new WebSocket(address);
socket.binaryType = "arraybuffer";
let port;
let over = false;

socket.onmessage = ({ data }) => {
  if (typeof data !== "string") return port?.postMessage(data, [data]);
  const message = JSON.parse(data);
  if (message.type === "replaced" || message.type === "ended") over = true;
  self.postMessage(message);
};
socket.onclose = () => { if (!over) self.postMessage({ type: "ended" }); };

self.onmessage = ({ data }) => {
  port = data.port;
  port.onmessage = ({ data: played }) => socket.send(JSON.stringify({ type: "played", delay: data.delay, ...played }));
  socket.send(JSON.stringify({ type: "start" }));
};
