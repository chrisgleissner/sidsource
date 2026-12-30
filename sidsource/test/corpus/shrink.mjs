// Reduces a failing definition: tries smaller definitions in a fixed order and keeps each one that still fails.

/** Every definition that is one step smaller. */
export function* smaller(spec) {
  const copy = (change) => { const next = structuredClone(spec); return change(next) === false ? undefined : next; };
  if (spec.subtunes?.length) yield copy((s) => { delete s.subtunes; });
  if (spec.sids > 1) yield copy((s) => { s.sids = 1; s.voices.length = 3; s.loops.length = 3; });
  if (spec.multiplier !== 1) yield copy((s) => { s.multiplier = 1; });
  if (spec.tempo !== 6) yield copy((s) => { s.tempo = 6; });
  const silent = spec.patterns.length - 1;
  for (let v = 0; v < spec.voices.length; v++) {
    const list = spec.voices[v];
    if (list.length === 1 && list[0].p === silent) continue;
    yield copy((s) => { s.voices[v] = [{ p: silent }]; s.loops[v] = 0; });
    if (list.length > 1) {
      for (let at = 0; at < list.length; at++) yield copy((s) => { s.voices[v].splice(at, 1); s.loops[v] = Math.min(s.loops[v], s.voices[v].length - 1); });
    }
    if (spec.loops[v]) yield copy((s) => { s.loops[v] = 0; });
    for (let at = 0; at < list.length; at++) if (list[at].t) yield copy((s) => { delete s.voices[v][at].t; });
  }
  const length = spec.patterns[0].length;
  for (const rows of [Math.ceil(length / 2), length - 1]) if (rows >= 1 && rows < length) yield copy((s) => { s.patterns = s.patterns.map((p) => p.slice(0, rows)); });
  // Patterns that no order list names are removed, the others renumbered.
  const used = new Set([spec, ...(spec.subtunes ?? [])].flatMap((s) => s.voices.flat().map((e) => e.p)));
  for (let p = 0; p < silent; p++) {
    if (used.has(p)) continue;
    yield copy((s) => {
      s.patterns.splice(p, 1);
      for (const e of [s, ...(s.subtunes ?? [])].flatMap((t) => t.voices.flat())) if (e.p > p) e.p--;
    });
  }
  for (let p = 0; p < silent; p++) {
    for (const [at, cell] of spec.patterns[p].entries()) {
      if (!Object.keys(cell).length) continue;
      yield copy((s) => { s.patterns[p][at] = {}; });
      if (cell.fx) yield copy((s) => { delete s.patterns[p][at].fx; });
      if (cell.tie) yield copy((s) => { delete s.patterns[p][at].tie; });
    }
  }
  for (let i = spec.instruments.length - 1; i > 0; i--) {
    yield copy((s) => {
      s.instruments.splice(i, 1);
      for (const cell of s.patterns.flat()) if (cell.i !== undefined && cell.i >= i) cell.i = cell.i === i ? 0 : cell.i - 1;
    });
  }
  for (const [i, ins] of spec.instruments.entries()) {
    for (const name of ["vibrato", "pulse", "filter", "waveLoop", "pulseLoop", "filterLoop"]) {
      if (ins[name] !== undefined) yield copy((s) => { delete s.instruments[i][name]; });
    }
    if (!ins.hardRestart) yield copy((s) => { s.instruments[i].hardRestart = true; });
    for (const [table, loop] of [["wave", "waveLoop"], ["pulse", "pulseLoop"], ["filter", "filterLoop"]]) {
      for (let at = 0; at < (ins[table]?.length ?? 0); at++) {
        if (ins[table].length === 1) break;
        yield copy((s) => { s.instruments[i][table].splice(at, 1); delete s.instruments[i][loop]; });
      }
    }
  }
}

/**
 * The smallest definition found for which `fails` still returns true, trying at most `budget` definitions. A candidate
 * for which `fails` throws is not a reproduction.
 */
export async function shrink(spec, fails, budget = 400) {
  let current = spec, tried = 0;
  for (let changed = true; changed && tried < budget;) {
    changed = false;
    for (const next of smaller(current)) {
      if (!next) continue;
      if (++tried > budget) break;
      if (await Promise.resolve(fails(next)).catch(() => false)) {
        current = next;
        changed = true;
        break;
      }
    }
  }
  return { spec: current, tried };
}
