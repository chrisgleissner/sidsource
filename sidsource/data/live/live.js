// Page of `sidsource live`: starts the sound after a click and shows what the command reports.
const element = (id) => document.getElementById(id);
const socket = new Worker("socket.js");
let context, starting;

async function start(rate) {
  context = new AudioContext({ sampleRate: rate, latencyHint: "interactive" });
  await context.audioWorklet.addModule("worklet.js");
  const node = new AudioWorkletNode(context, "sidsource-live", { numberOfInputs: 0, outputChannelCount: [2] });
  node.connect(context.destination);
  await context.resume();
  // The samples go from the socket's thread to the audio thread, past this one.
  const { port1, port2 } = new MessageChannel();
  node.port.postMessage({ port: port1 }, [port1]);
  socket.postMessage({ type: "start", port: port2, delay: (context.baseLatency || 0) + (context.outputLatency || 0) }, [port2]);
  element("start").hidden = true;
  element("bar").hidden = false;
  element("state").textContent = "Keep this page open and save the score to hear a change.";
}

function ended(text) {
  context?.close();
  element("start").hidden = element("bar").hidden = true;
  element("state").textContent = text;
}

let rate = 44100;
socket.onmessage = ({ data }) => {
  if (data.type === "status") {
    if (data.rate) rate = data.rate;
    if (data.title) document.title = `${data.title} - sidsource live`;
    if (data.title) element("title").textContent = data.title;
    if (data.bar) element("bar").textContent = `${data.bar}.${data.beat}`;
    element("error").hidden = !data.error;
    element("error").textContent = data.error ? `${data.error}${data.keptPlaying ? "\nThe last valid version keeps playing." : ""}` : "";
  } else if (data.type === "replaced") ended("The sound moved to another tab. Reload this page to bring it back.");
  else ended("The command has ended.");
};

element("start").addEventListener("click", () => {
  starting ??= start(rate).catch((error) => {
    starting = undefined;
    element("state").textContent = `The sound cannot start: ${error.message}`;
  });
});
