// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

// SID file version 5: chip addresses and stereo placement, and how the SIDs of a score map to them.
// Source of truth: HVSC DOCUMENTS/SID_file_format.txt.

export type SidSide = "L" | "C" | "R";
export const SID_PAN_LAYOUTS = ["standard", "lcr", "center-first", "centered"] as const;
export const SID_PAN_MODES = ["direct", "reverse", "group", "spread"] as const;
export type SidPanLayout = (typeof SID_PAN_LAYOUTS)[number];
export type SidPanMode = (typeof SID_PAN_MODES)[number];

export const SID_V5_MAX_SIDS = 15;
export const SID_V5_PRIMARY = 0xd400;
/** Byte steps between SIDs for address layouts 0 to 6; two steps alternate. */
const STEPS: readonly (readonly number[])[] = [[0x20], [0x40], [0x80], [0x100], [0x20, 0x60], [0x20, 0xe0], [0x100, 0x300]];
export const SID_V5_ADDRESS_LAYOUTS = STEPS.length;

/**
 * The addresses of `count` SIDs, or undefined when the layout is reserved or holds fewer SIDs. `start` is the address
 * of the second SID; without it the layout's own start applies.
 */
export function sidV5Addresses(count: number, layout: number, start?: number): number[] | undefined {
  const steps = STEPS[layout];
  if (!steps || count < 1 || count > SID_V5_MAX_SIDS) return undefined;
  const after = (address: number, step: number): number => {
    const next = address + step;
    return address <= 0xd7e0 && next > 0xd7e0 ? next + 0x600 : next;
  };
  const out = [SID_V5_PRIMARY];
  let step = 0;
  let next = start ?? after(SID_V5_PRIMARY, steps[step++ % steps.length]!);
  while (out.length < count) {
    if (next > 0xdfe0) return undefined;
    out.push(next);
    next = after(next, steps[step++ % steps.length]!);
  }
  return out;
}

/** The side of each of `count` SIDs. */
export function sidV5Panning(count: number, layout: SidPanLayout, mode: SidPanMode): SidSide[] {
  const repeat = (side: SidSide, n: number): SidSide[] => Array<SidSide>(n).fill(side);
  if (count < 2 || layout === "centered") return repeat("C", count);
  const third = Math.floor(count / 3);
  const cycle = (sides: SidSide[], run = 1): SidSide[] => Array.from({ length: count }, (_, i) => sides[Math.floor(i / run) % sides.length]!);
  const pairs = (n: number): SidSide[] => Array.from({ length: n }, (): SidSide[] => ["L", "R"]).flat();
  if (mode === "direct" || mode === "reverse") {
    const direct = layout === "standard" ? cycle(["L", "R"]) : layout === "lcr" ? cycle(["L", "C", "R"]) : [...repeat("C", count - 2 * third), ...pairs(third)];
    if (mode === "direct") return direct;
    const mirrored = direct.map((side): SidSide => (side === "L" ? "R" : side === "R" ? "L" : "C"));
    return layout === "center-first" ? [...mirrored.filter((side) => side !== "C"), ...mirrored.filter((side) => side === "C")] : mirrored;
  }
  if (mode === "group") {
    if (layout === "standard") return cycle(["L", "R"], count === 2 ? 1 : 2);
    if (layout === "lcr") {
      const groups = count > 9 ? [6, count - 6] : [count];
      return groups.flatMap((size) => {
        const side = Math.floor((size + 1) / 3);
        return [...repeat("L", side), ...repeat("C", size - 2 * side), ...repeat("R", side)];
      });
    }
    const out = repeat("C", count - 2 * third);
    let left = third;
    if (third === 1) return [...out, "L", "R"];
    if (third % 2 === 1) {
      out.push(...repeat("L", 3), ...repeat("R", 3));
      left -= 3;
    }
    for (; left > 0; left -= 2) out.push("L", "L", "R", "R");
    return out;
  }
  if (layout === "standard") return [...repeat("L", Math.ceil(count / 2)), ...repeat("R", Math.floor(count / 2))];
  const centre = repeat("C", count - 2 * third);
  return layout === "lcr" ? [...repeat("L", third), ...centre, ...repeat("R", third)] : [...centre, ...repeat("L", third), ...repeat("R", third)];
}

/** What a composer can set for a SID file; everything left out follows from the score. */
export interface SidExportOptions {
  /** Header version. `auto` writes version 2 to 4 for up to three SIDs with one at $D400, and version 5 for more. */
  version?: "auto" | 4 | 5;
  /** Version 5 holds one model for all SIDs. Default: the only model of the score, else the most common one. */
  model?: "6581" | "8580";
  /** Version 5: the stereo placement to write, instead of the closest one to the score. */
  panLayout?: SidPanLayout;
  panMode?: SidPanMode;
  /** Version 5: the address layout (0 to 6) to move the SIDs to. */
  addressLayout?: number;
  /** Fail instead of writing a file that leaves out something the score asks for. */
  strict?: boolean;
}

export interface SidExportNote {
  code: "SID-PAN" | "SID-MODEL" | "SID-ADDRESS" | "SID-TEXT" | "SID-CPU";
  /** True when the file does not hold something that the score asks for. */
  loss: boolean;
  message: string;
}

export interface ExportSid { id: string; address: number; model?: "6581" | "8580"; pan?: string }

export interface SidV5Plan {
  count: number;
  addressLayout: number;
  /** Address of the second SID when it is not the layout's own start. */
  start?: number;
  panLayout: SidPanLayout;
  panMode: SidPanMode;
  model?: "6581" | "8580";
  /** The address of each SID of the score, in the order of the score. */
  addresses: number[];
  notes: SidExportNote[];
}

const hex = (n: number): string => `$${n.toString(16).toUpperCase()}`;
const SIDE_NAMES: Record<SidSide, string> = { L: "left", C: "centre", R: "right" };
const sideOf = (pan: string | undefined): SidSide | undefined => (pan === undefined ? undefined : (pan[0] as SidSide));

interface Layout { layout: number; start?: number; addresses: number[] }

/** Every layout of the format that reaches exactly these addresses, the ones without an own start first. */
function layoutsFor(wanted: readonly number[]): Layout[] {
  if (!wanted.includes(SID_V5_PRIMARY)) return [];
  const set = new Set(wanted);
  const starts: Array<number | undefined> = [undefined, ...wanted.filter((address) => address !== SID_V5_PRIMARY)];
  const out: Layout[] = [];
  for (const start of starts) {
    for (let layout = 0; layout < STEPS.length; layout++) {
      const addresses = sidV5Addresses(wanted.length, layout, start);
      if (addresses?.every((address) => set.has(address))) out.push({ layout, ...(start === undefined ? {} : { start }), addresses });
    }
  }
  return out;
}

/** Gives each SID of the score a place in the file: SIDs with a side first, each at its own address if it fits. */
function place(sids: readonly ExportSid[], addresses: readonly number[], sides: readonly SidSide[]): number[] {
  const slotOf = Array<number>(sids.length).fill(-1);
  const free = new Set(addresses.keys());
  const fits = (sid: ExportSid, slot: number): boolean => sideOf(sid.pan) === sides[slot];
  const fill = (accept: (sid: ExportSid, slot: number) => boolean): void => {
    const take = (choose: (sid: ExportSid) => number | undefined): void => sids.forEach((sid, i) => {
      const slot = slotOf[i]! < 0 ? choose(sid) : undefined;
      if (slot === undefined || !free.has(slot) || !accept(sid, slot)) return;
      slotOf[i] = slot;
      free.delete(slot);
    });
    take((sid) => addresses.indexOf(sid.address));
    take((sid) => [...free].find((slot) => accept(sid, slot)));
  };
  fill(fits);
  fill(() => true);
  return slotOf;
}

/**
 * Maps the SIDs of a score to a version 5 header. The SIDs of a SID file are interchangeable, so a SID may move to
 * another address when that keeps its side; the notes of every voice stay with their SID. The choice depends only on
 * the score and the options: the fewest wrong sides, then the fewest moved SIDs, then the lowest layout number.
 */
export function planSidV5(sids: readonly ExportSid[], options: SidExportOptions = {}, keepAddresses = false): SidV5Plan {
  const notes: SidExportNote[] = [];
  const count = sids.length;
  const wanted = sids.map(({ address }) => address);
  let layouts = options.addressLayout === undefined ? layoutsFor(wanted) : [];
  if (!layouts.length) {
    if (keepAddresses) throw new RangeError(`SID file version 5 has no address layout for ${wanted.map(hex).join(", ")}, and this output cannot move the SIDs`);
    const layout = options.addressLayout ?? 0;
    const addresses = sidV5Addresses(count, layout);
    if (!addresses) throw new RangeError(`SID address layout ${layout} does not hold ${count} SIDs`);
    layouts = [{ layout, addresses }];
  }
  const panLayouts = options.panLayout ? [options.panLayout] : SID_PAN_LAYOUTS;
  const panModes = options.panMode ? [options.panMode] : SID_PAN_MODES;
  let best: { cost: [number, number]; plan: Layout; panLayout: SidPanLayout; panMode: SidPanMode; slots: number[]; sides: SidSide[] } | undefined;
  for (const plan of layouts) {
    for (const panLayout of panLayouts) {
      for (const panMode of panModes) {
        const sides = sidV5Panning(count, panLayout, panMode);
        const slots = keepAddresses ? sids.map(({ address }) => plan.addresses.indexOf(address)) : place(sids, plan.addresses, sides);
        const wrong = sids.filter(({ pan }, i) => pan !== undefined && sideOf(pan) !== sides[slots[i]!]).length;
        const moved = sids.filter(({ address }, i) => address !== plan.addresses[slots[i]!]).length;
        if (!best || wrong < best.cost[0] || (wrong === best.cost[0] && moved < best.cost[1])) best = { cost: [wrong, moved], plan, panLayout, panMode, slots, sides };
      }
    }
  }
  const { plan, panLayout, panMode, slots, sides } = best!;
  const addresses = slots.map((slot) => plan.addresses[slot]!);

  const moves = sids.flatMap((sid, i) => (sid.address === addresses[i] ? [] : [`${sid.id} ${hex(sid.address)} to ${hex(addresses[i]!)}`]));
  if (moves.length) notes.push({ code: "SID-ADDRESS", loss: false, message: `the SID file places SIDs at other addresses: ${moves.join(", ")}` });
  const wrong = sids.flatMap((sid, i) => (sid.pan !== undefined && sideOf(sid.pan) !== sides[slots[i]!] ? [`${sid.id} ${sid.pan} becomes ${SIDE_NAMES[sides[slots[i]!]!]}`] : []));
  if (wrong.length) notes.push({ code: "SID-PAN", loss: true, message: `SID file version 5 has no placement for the sides of this score: ${wrong.join(", ")}; choose another one with --sid-pan` });
  const narrow = sids.filter((sid, i) => sid.pan !== undefined && /[1-4]$/.test(sid.pan) && sideOf(sid.pan) === sides[slots[i]!]);
  if (narrow.length) notes.push({ code: "SID-PAN", loss: true, message: `SID file version 5 knows only left, centre and right, not how far: ${narrow.map(({ id, pan }) => `${id} ${pan}`).join(", ")}` });

  const declared = sids.flatMap(({ model }) => (model ? [model] : []));
  const old = declared.filter((model) => model === "6581").length;
  const model = options.model ?? (old * 2 === declared.length ? declared[0] : old * 2 > declared.length ? "6581" : "8580");
  const changed = sids.filter((sid) => sid.model && sid.model !== model);
  if (changed.length) notes.push({ code: "SID-MODEL", loss: true, message: `SID file version 5 has one model for all SIDs: ${changed.map(({ id, model: from }) => `${id} ${from}`).join(", ")} becomes ${model}; choose it with --sid-model` });
  return { count, addressLayout: plan.layout, ...(plan.start === undefined ? {} : { start: plan.start }), panLayout, panMode, ...(model ? { model } : {}), addresses, notes };
}
