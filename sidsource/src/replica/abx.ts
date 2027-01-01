// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// A blind listening test as one HTML file: for each excerpt the listener hears A (original), B (replica) and X (one of
// the two, drawn at random) and says which one X is. Somebody who cannot tell them apart is right half of the time.

export interface AbxExcerpt { label: string; original: Int16Array; replica: Int16Array }

export function wavBytes(samples: Int16Array, rate: number): Buffer {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write("RIFF", 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => wav.writeInt16LE(v, 44 + 2 * i));
  return wav;
}

const EXCERPT_SECONDS = 4;
/** An excerpt whose difference is this far below that of the strongest one is left out: 1/10 is 20 dB. */
const LEAST_SHARE = 0.1;

/**
 * Start times of the excerpts of a test, at most four. `preferred` are the starts in the order they are wanted; without
 * them the whole length is looked through, the largest difference first. An excerpt is taken only when the two sounds
 * differ there by at least a tenth, in RMS, of what they differ in the strongest candidate, so that no question is about
 * two sounds that are all but equal while others are not. Excerpts overlap by half at most.
 */
export function chooseExcerpts(a: Int16Array, b: Int16Array, rate: number, preferred: number[]): number[] {
  const last = Math.max(0, Math.min(a.length, b.length) / rate - EXCERPT_SECONDS);
  const level = (start: number) => {
    const from = Math.round(start * rate), to = Math.min(a.length, b.length, from + EXCERPT_SECONDS * rate);
    let sum = 0;
    for (let i = from; i < to; i++) sum += (a[i]! - b[i]!) ** 2;
    return Math.sqrt(sum / Math.max(1, to - from));
  };
  const starts = preferred.length ? preferred : Array.from({ length: Math.floor(last) + 1 }, (_, i) => i);
  const measured = starts.map((start) => ({ start: Math.max(0, Math.min(last, start)) })).map(({ start }) => ({ start, level: level(start) }));
  const floor = LEAST_SHARE * Math.max(...measured.map((m) => m.level));
  if (!preferred.length) measured.sort((x, y) => y.level - x.level);
  const chosen: number[] = [];
  for (const m of measured) {
    if (chosen.length < 4 && m.level >= floor && chosen.every((start) => Math.abs(start - m.start) >= EXCERPT_SECONDS / 2)) chosen.push(m.start);
  }
  return chosen;
}

/** Probability of at least `right` correct answers in `trials` by guessing. */
export function guessingProbability(right: number, trials: number): number {
  if (trials > 1022) {
    // Normalize coefficients relative to the largest one. Starting at 2^-trials can
    // underflow before reaching any non-negligible probability in a pooled study.
    const middle = Math.floor(trials / 2);
    let mass = 0, tail = 0, coefficient = 1;
    for (let k = middle; k >= 0; k -= 1) {
      const mirror = trials - k;
      mass += mirror === k ? coefficient : 2 * coefficient;
      if (k >= right) tail += coefficient;
      if (mirror !== k && mirror >= right) tail += coefficient;
      coefficient *= k / (trials - k + 1);
    }
    return Math.min(1, tail / mass);
  }
  let term = 0.5 ** trials, sum = 0;
  for (let k = 0; k <= trials; k += 1) {
    if (k >= right) sum += term;
    term = (term * (trials - k)) / (k + 1);
  }
  return Math.min(1, sum);
}

export interface AbxSavedResult {
  listener: string;
  pair: string;
  result: { trials: number; right: number; answers: Array<{ excerpt: string; right: boolean }> };
}

export interface AbxEvaluation {
  listeners: number;
  trials: number;
  right: number;
  probabilityByGuessing: number | null;
  perListener: Array<{ listener: string; trials: number; right: number; probabilityByGuessing: number }>;
  perPair: Array<{ pair: string; listeners: number; trials: number; right: number; probabilityByGuessing: number }>;
}

/** Pool independent randomized X decisions across listeners and report the exact one-sided binomial tail. */
export function evaluateAbxResults(entries: AbxSavedResult[]): AbxEvaluation {
  const ids = new Set<string>(), listenerCounts = new Map<string, { trials: number; right: number }>(), pairCounts = new Map<string, { listeners: Set<string>; trials: number; right: number }>();
  let trials = 0, right = 0;
  for (const { listener, pair, result } of entries) {
    const id = JSON.stringify([pair, listener]);
    if (typeof listener !== "string" || !listener.trim() || typeof pair !== "string" || !pair.trim() || ids.has(id)) throw new Error(`listener and pair ids must be nonempty and unique: ${listener} / ${pair}`);
    ids.add(id);
    const { trials: count, right: correct, answers } = result ?? {};
    if (!Number.isSafeInteger(count) || count < 1 || !Array.isArray(answers) || answers.length !== count ||
      !Number.isSafeInteger(correct) || correct < 0 || correct > count || answers.some((answer) => typeof answer?.right !== "boolean" || typeof answer?.excerpt !== "string")) {
      throw new Error(`invalid saved ABX result for ${listener}`);
    }
    const counted = answers.filter((answer) => answer.right).length;
    if (counted !== correct) throw new Error(`saved right-answer count does not match answers for ${listener}`);
    const listenerTotal = listenerCounts.get(listener) ?? { trials: 0, right: 0 };
    listenerTotal.trials += count; listenerTotal.right += correct; listenerCounts.set(listener, listenerTotal);
    const pairTotal = pairCounts.get(pair) ?? { listeners: new Set<string>(), trials: 0, right: 0 };
    pairTotal.listeners.add(listener); pairTotal.trials += count; pairTotal.right += correct; pairCounts.set(pair, pairTotal);
    trials += count;
    right += correct;
  }
  return {
    listeners: listenerCounts.size, trials, right, probabilityByGuessing: trials ? guessingProbability(right, trials) : null,
    perListener: [...listenerCounts].map(([listener, total]) => ({ listener, ...total, probabilityByGuessing: guessingProbability(total.right, total.trials) })),
    perPair: [...pairCounts].map(([pair, total]) => ({ pair, listeners: total.listeners.size, trials: total.trials, right: total.right, probabilityByGuessing: guessingProbability(total.right, total.trials) })),
  };
}

export function abxPage(excerpts: AbxExcerpt[], rate: number, trials = 16): string {
  const data = excerpts.map(({ label, original, replica }) => ({ label, a: wavBytes(original, rate).toString("base64"), b: wavBytes(replica, rate).toString("base64") }));
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Listening test</title>
<style>
:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem}
button{font:inherit;padding:.6rem 1.2rem;margin:.2rem;min-width:4.5rem}button.on{outline:3px solid Highlight}progress{width:100%}td{padding-right:1.5rem}
</style></head><body>
<h1>Listening test</h1>
<p>Play A, B and X as often as you like; they stay in step, so you can switch while they play. X is either A or B. Say which. Guess when you are not sure. Use headphones.</p>
<progress id="p" max="${trials}" value="0"></progress><p id="where"></p>
<p><button id="a">A</button><button id="b">B</button><button id="x">X</button><button id="stop">Stop</button></p>
<p><button id="isA">X is A</button><button id="isB">X is B</button></p>
<div id="end" hidden><h2>Result</h2><p id="verdict"></p><table id="t"></table><button id="save">Save result</button></div>
<script>
const DATA=${JSON.stringify(data).replace(/</g, "\\u003c")},TRIALS=${trials};
const el=(id)=>document.getElementById(id);let context,loading,buffers=[],sources=[],gains=[],trial=0,truth,answers=[],playRequest=0;
const order=Array.from({length:TRIALS},(_,i)=>i%DATA.length);for(let i=order.length-1;i>0;i--){const j=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);[order[i],order[j]]=[order[j],order[i]]}
const coin=()=>crypto.getRandomValues(new Uint8Array(1))[0]&1;
async function load(){context=new AudioContext();for(const d of DATA){const get=async(s)=>context.decodeAudioData(Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer);buffers.push([await get(d.a),await get(d.b)])}}
function stop(){playRequest++;sources.forEach(s=>{try{s.stop()}catch{}});sources=[];["a","b","x"].forEach(k=>el(k).classList.remove("on"))}
async function play(k){const request=++playRequest;await(loading??=load());if(request!==playRequest)return;if(!sources.length){const pair=buffers[order[trial]];gains=[];sources=pair.map(b=>{const s=context.createBufferSource(),g=context.createGain();s.buffer=b;s.loop=true;g.gain.value=0;s.connect(g).connect(context.destination);gains.push(g);return s});const at=context.currentTime+.05;sources.forEach(s=>s.start(at))}
const which=k==="a"?0:k==="b"?1:truth;gains.forEach((g,i)=>g.gain.setTargetAtTime(i===which?1:0,context.currentTime,.004));["a","b","x"].forEach(n=>el(n).classList.toggle("on",n===k))}
function next(){stop();if(trial>=TRIALS)return finish();truth=coin();el("p").value=trial;el("where").textContent="Question "+(trial+1)+" of "+TRIALS}
function answer(n){answers.push({excerpt:DATA[order[trial]].label,right:n===truth});trial+=1;next()}
function chance(r,n){let t=.5**n,s=0;for(let k=0;k<=n;k++){if(k>=r)s+=t;t=t*(n-k)/(k+1)}return Math.min(1,s)}
let result;function finish(){el("p").value=TRIALS;["a","b","x","stop","isA","isB"].forEach(k=>el(k).disabled=true);const right=answers.filter(a=>a.right).length,p=chance(right,TRIALS);result={trials:TRIALS,right,probabilityByGuessing:p,answers};
el("verdict").textContent=right+" of "+TRIALS+" right. "+(p<.05?"This listener hears a difference (a guesser does this well "+(100*p).toFixed(1)+" % of the time).":"No evidence of a difference: a guesser does this well "+(100*p).toFixed(0)+" % of the time.");
const by={};for(const a of answers){by[a.excerpt]??=[0,0];by[a.excerpt][0]+=a.right;by[a.excerpt][1]++}el("t").innerHTML="";for(const [k,[r,n]] of Object.entries(by)){const row=el("t").insertRow();row.insertCell().textContent=k;row.insertCell().textContent=r+" of "+n}el("end").hidden=false}
el("save").onclick=()=>{const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([JSON.stringify(result)],{type:"application/json"}));a.download="listening-result.json";a.click()};
for(const k of ["a","b","x"])el(k).onclick=()=>play(k);el("stop").onclick=stop;el("isA").onclick=()=>answer(0);el("isB").onclick=()=>answer(1);next();
</script></body></html>
`;
}
