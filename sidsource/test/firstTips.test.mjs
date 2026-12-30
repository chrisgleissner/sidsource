import test from "#test/runner";
import assert from "#test/assert";
import { readFileSync } from "node:fs";
import YAML from "yaml";
import { createLibsidplayfpEngine } from "../src/engine/libsidplayfp.js";
import { exportGoatTracker } from "../src/interchange/goattrackerExport.js";
import { importGoatTracker } from "../src/interchange/goattrackerImport.js";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceToPrg, compileSidSourceToSid } from "../src/sidSourceCompiler.js";
import { findAudioPlayer } from "../src/play/local.js";

const tips = readFileSync(new URL("../../site/src/index.html", import.meta.url), "utf8");
const tune = ({ groove = "[A5, A5, A5, A5]", adsr = "[0, 4, 10, 4]", cutoff, model, speed = 1 } = {}) => `sidsource: 1.8
title: Sound check
tempo: 125.31
speed: ${speed}
${model ? `sids: [{id: sid1, address: "$D400", model: "${model}"}]` : ""}
instruments:
  lead:
    waveform: sawtooth
    adsr: ${adsr}
    ${cutoff ? `filtertable: [{cutoff: ${cutoff}, type: lowpass}]` : ""}
voices:
  - id: 1
    instrument: lead
    patterns: {a: {length: 1, groove: ${groove}}}
timeline: [{bars: 1, layers: {v1: a}}]
`;
const compile = (source) => compileSidSourceToPrg(parseSidSource(source));

test("flow rests and sharps use the spellings shown on the page", () => {
  const groove = /<code>(\[C4, "-", E4, "-"\])<\/code>/.exec(tips)?.[1];
  assert.ok(groove);
  assert.throws(() => compile(tune({ groove: groove.replaceAll('"-"', "-") })));
  assert.ok(compile(tune({ groove })).prg.length);
  const sharp = /Write <code>(C#4)<\/code>/.exec(tips)?.[1];
  assert.ok(sharp);
  assert.throws(() => compile(tune({ groove: "[C #4]" })));
  assert.ok(compile(tune({ groove: `[${sharp}, "-", "-", "-"]` })).prg.length);
});

test("the sustain setting on the page keeps the note sounding", async () => {
  const fixed = /adsr: (\[0, 0, 8, 0\])/.exec(tips)?.[1];
  assert.ok(fixed);
  const engine = createLibsidplayfpEngine({ emulation: "residfp" });
  const energy = async (adsr) => {
    const doc = parseSidSource(tune({ adsr }));
    const { samples } = await engine.render({ sid: compileSidSourceToSid(doc, compileSidSourceToPrg(doc).prg).sid, seconds: 0.4, sampleRate: 8000 });
    return samples.slice(800).reduce((sum, sample, i, rest) => sum + Math.abs(sample - (rest[i - 1] ?? sample)), 0);
  };
  assert.ok(await energy(fixed) > 20 * await energy("[0, 0, 0, 0]"));
});

test("the filter tip matches the lint finding and names model for a cutoff in Hz", () => {
  assert.match(tips, /<code>FILTER-MUTED<\/code>/);
  assert.match(tips, /<code>model<\/code> in <code>sids<\/code>/);
  const lint = (cutoff) => compile(tune({ cutoff, model: "8580" })).lint.map(({ code }) => code);
  assert.ok(lint("150Hz").includes("FILTER-MUTED"));
  assert.ok(!lint("4kHz").includes("FILTER-MUTED"));
  assert.throws(() => compile(tune({ cutoff: "900Hz" })), /declare sids\[\]\.model/);
  assert.notDeepEqual(compile(tune({ cutoff: "900Hz", model: "6581" })).prg, compile(tune({ cutoff: "900Hz", model: "8580" })).prg);
});

test("a GoatTracker file needs the documented multiplier to keep its duration", () => {
  const flag = /Start GoatTracker with <code>-S([0-9])<\/code>/.exec(tips)?.[1];
  assert.ok(flag);
  const exported = exportGoatTracker(parseSidSource(tune({ speed: 2 })));
  const ordinary = compile(importGoatTracker(exported.bytes).yaml).durationSeconds;
  const fixed = compile(importGoatTracker(exported.bytes, { speed: Number(flag) }).yaml).durationSeconds;
  assert.equal(exported.multiplier, 2);
  assert.ok(Math.abs(ordinary - 2 * fixed) < 0.05, `${ordinary} vs ${fixed}`);
});

test("four voices need a second SID and Linux reports a missing player", () => {
  assert.match(tips, /Add another chip in <code>sids<\/code>, up to ten/);
  assert.match(tips, /install <code>aplay<\/code>/);
  const doc = YAML.parse(tune());
  doc.voices.push({ ...doc.voices[0], id: 4 });
  doc.timeline[0].layers.v4 = "a";
  assert.throws(() => compileSidSourceToPrg(parseSidSource(doc)), /voice|SID/i);
  doc.sids = [{ id: "sid1", address: "$D400" }, { id: "sid2", address: "$D420" }];
  assert.ok(compileSidSourceToPrg(parseSidSource(doc)).prg.length);
  assert.throws(() => findAudioPlayer(undefined, { env: { PATH: "" }, platform: "linux" }), /install aplay/);
});
