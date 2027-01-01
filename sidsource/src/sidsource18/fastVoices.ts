// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// SIDSource 1.8 compile, scores with `player.steady_writes` that do not fit at 1 MHz with the code of `flattenVoices`: every
// voice has its own code for the calls between its events. The code keeps what it needs in its own operands: the place in the
// wavetable and in the pulse table, what a pulse step adds, and the values of the registers, which the next call sends from
// there. A wavetable step takes about 80 cycles instead of 330 and a step of a pulse sweep about 50 instead of 150. In a call
// with an event of the voice the usual code reads the commands, and the code here then looks up what they have changed.
// The registers that reach the SID are the same in every call.

/** What the code needs to know about the tables of the score. */
export interface FastVoicesPlan {
  voices: number;
  /** The modes of the wavetable steps (`wt_mode`); empty without a wavetable. */
  modes: ReadonlySet<number>;
  /** The contents of the wavetable steps are in a dictionary, with or without the length of a step. */
  dictionary?: "timed" | "untimed";
  /** Column prefixes whose steps lie on several pages. */
  paged: ReadonlySet<string>;
  /** The pulse tables: whether steps set or add, wrap, have fractions, and are in a dictionary. */
  pulse?: { sets: boolean; adds: boolean; wraps: boolean; fraction: boolean; dictionary: boolean; keepsWidth: boolean };
}

const BEGIN = "; fast voices\n", EVENTS = "; fast events\n", END = "; fast end\n";
const REGISTERS = 25;
/** Wavetable modes: a pitch of its own, the pitch of the last call, and an addition to it. */
const ABSOLUTE = 2, RAW = 3, HOLD = 4, ADD = 5;
/** `dec` and `lda` with an absolute address: a voice whose wavetable stands reads its counter instead of counting. */
const COUNTS = "$CE", STANDS = "$AD";
/** Stands for the code that gives the control register of a voice whose wavetable stands; it depends on the score. */
const HELD = "  ; held control ";
/** Per voice: the instrument, and the first steps of its wavetable and pulse table. */
const VARIABLES = ["fv_inst", "fv_ws", "fv_ps"];

/** The operand from which the player sends a register of a voice. */
export const sentOperand = (register: number): string => `fv_r${register}+1`;
const operand = (voice: number, register: number): string => sentOperand(Math.floor(voice / 3) * REGISTERS + 7 * (voice % 3) + register);

/** How many kinds of steps the code has to tell apart: a pitch relative to the note, one for each other mode. */
const kindsOf = (modes: ReadonlySet<number>): number => new Set([...modes].map((mode) => Math.max(1, mode))).size;

/** The code of all voices, for `useFastVoices`. It is added before the columns of the instruments are compacted. */
export function fastVoicesCode(plan: FastVoicesPlan): string {
  const { modes, pulse, dictionary, paged } = plan, wave = modes.size > 0, adds = modes.has(ADD);
  const contents = dictionary ? "wd" : "wt", index = dictionary ? "x" : "y";
  const calls = (v: number): string => {
    const next = `fv_n${v + 1}`, freq = (low: string, high: string): string => `${low}  sta ${operand(v, 0)}\n${high}  sta ${operand(v, 1)}\n`;
    const own = `fv_wl${v}:\n  lda ${contents}_raw_pal_lo,${index}\n`, ownHigh = `fv_wh${v}:\n  lda ${contents}_raw_pal_hi,${index}\n`;
    const relative = [0, 1].some((mode) => modes.has(mode));
    const table = `  tay\n${freq("  lda ftlo,y\n", "  lda fthi,y\n")}`;
    // The modes in the order of their tests. The last one needs no test.
    const kinds: Array<{ test: string; code: string }> = [
      ...(modes.has(RAW) ? [{ test: `  cmp #${RAW}\n  bne fv_wa${v}\n`, code: freq(own, ownHigh) }] : []),
      ...(modes.has(ABSOLUTE) ? [{ test: `  cmp #${ABSOLUTE}\n  bne fv_wb${v}\n`, code: `fv_wt${v}:\n  lda ${contents}_note,${index}\n${table}` }] : []),
      ...(relative ? [{ test: `  cmp #${ABSOLUTE}\n  bcs fv_wc${v}\n`, code: `fv_wn${v}:\n  lda ${contents}_note,${index}\n  clc\n  adc v_note+${v}\n${table}` }] : []),
      ...(adds ? [{ test: `  cmp #${ADD}\n  bne fv_j${v}\n`, code: `fv_al${v}:\n  lda ${contents}_raw_pal_lo,${index}\n  sta fv_ql${v}+1\nfv_ah${v}:\n  lda ${contents}_raw_pal_hi,${index}\n  sta fv_qh${v}+1\n  lda #0\n  sta fv_x${v}+1\n` }] : []),
    ];
    const holds = modes.has(HOLD), several = kindsOf(modes) > 1;
    const step = !wave ? "" : `fv_b${v}:
  dec v_wtleft+${v}
  bne fv_j${v}
fv_s${v}:
  ldy #0
fv_c${v}:
  cpy #0
  bcs fv_l${v}
  iny
fv_g${v}:
  sty fv_s${v}+1
${adds ? `  lda #fv_q${v}-fv_x${v}-2\n  sta fv_x${v}+1\n` : ""}${dictionary ? `fv_wm${v}:\n  ldx wt_number,y\n` : ""}fv_wf${v}:
  lda ${dictionary === "timed" ? "wd_frames,x" : "wt_frames,y"}
  sta v_wtleft+${v}
fv_wr${v}:
  lda ${contents}_ctrl,${index}
  sta ${operand(v, 4)}
fv_we${v}:
${several ? `fv_wk${v}:\n  lda ${contents}_mode,${index}\n` : ""}${kinds.map(({ test, code }, i) => {
      const last = i === kinds.length - 1;
      return `${last && !holds ? "" : test}${code}${last ? "" : `  jmp fv_j${v}\n`}${last ? "" : `${/fv_w[abc]\d+/.exec(test)![0]}:\n`}`;
    }).join("")}${kinds.length && holds && !adds ? `${/fv_w[abc]\d+/.exec(kinds[kinds.length - 1]!.test)![0]}:\n` : ""}`;
    const add = !adds ? "" : `  clc
fv_x${v}:
  bcc fv_q${v}
  lda ${operand(v, 0)}
fv_ql${v}:
  adc #0
  sta ${operand(v, 0)}
  lda ${operand(v, 1)}
fv_qh${v}:
  adc #0
  sta ${operand(v, 1)}
fv_q${v}:
`;
    const loop = wave ? `fv_l${v}:\n  ldy #0\n  jmp fv_g${v}\n` : "";
    if (!pulse) return `fv_n${v}:\n  dec v_wait+${v}\n  beq fv_e${v}\n${step}fv_j${v}:\n${add}  jmp ${next}\nfv_e${v}:\n  jmp fv_v${v}\n${loop}`;
    const offset = (label: string): string => `  lda #${label}-fv_t${v}-2\n  sta fv_t${v}+1\n`, column = (name: string): string => `  lda pt_${name},${pulse.dictionary ? "x" : "y"}\n`;
    const both = pulse.sets && pulse.adds;
    const at = (label: string, name: string): string => paged.has("pt") && !pulse.dictionary ? `fv_${label}${v}:\n${column(name)}` : column(name);
    return `fv_n${v}:
  dec v_wait+${v}
  beq fv_e${v}
${step}fv_j${v}:
${add}fv_o${v}:
  jmp ${next}
fv_e${v}:
  jmp fv_v${v}
${loop}${pulse.adds ? `fv_h${v}:
  ldx ${operand(v, 2)}
fv_w${v}:
  ldy #0
  jsr fv_edge
  stx ${operand(v, 2)}
  sta ${operand(v, 3)}
  jmp ${next}
` : ""}fv_m${v}:
  lda #$FF
  cmp #$FF
  beq fv_i${v}
  tay
  jmp fv_u${v}
fv_i${v}:
  lda #<${next}
  sta fv_o${v}+1
  lda #>${next}
  sta fv_o${v}+2
  jmp ${next}
fv_k${v}:
  ldy #0
fv_z${v}:
  cpy #0
  bcs fv_m${v}
  iny
fv_u${v}:
  sty fv_k${v}+1
${pulse.dictionary ? `fv_pn${v}:\n  ldx pt_number,y\n` : ""}${at("pf", "frames")}  sta v_ptleft+${v}
fv_ux${v}:
${both ? `${at("pa", "add")}  beq fv_d${v}\n` : ""}${pulse.adds ? `${both ? offset(`fv_a${v}`) : ""}${at("pl", "lo")}  sta fv_f${v}+1
${at("ph", "hi")}  sta fv_f${v}+9
${pulse.fraction ? `${at("pr", "frac")}  sta fv_ff${v}+1\n` : ""}${pulse.wraps ? `${at("pw", "wrap")}  sta fv_w${v}+1\n` : ""}  jmp fv_a${v}
` : ""}${both ? `fv_d${v}:\n` : ""}${pulse.sets ? `${at("sl", "lo")}  sta ${operand(v, 2)}
${at("sh", "hi")}  sta ${operand(v, 3)}
${pulse.fraction ? `${at("sr", "frac")}  sta fv_fr${v}+1\n` : ""}${both ? offset(next) : ""}  jmp ${next}
` : ""}fv_p${v}:
  dec v_ptleft+${v}
  beq fv_k${v}
${both ? `fv_t${v}:\n  bne fv_a${v}\n` : ""}${pulse.adds ? `fv_a${v}:
  clc
${pulse.fraction ? `fv_fr${v}:
  lda #0
fv_ff${v}:
  adc #0
  sta fv_fr${v}+1
` : ""}  lda ${operand(v, 2)}
fv_f${v}:
  adc #0
  sta ${operand(v, 2)}
  lda ${operand(v, 3)}
  adc #0
  beq fv_h${v}
  cmp #$0F
  bcs fv_h${v}
  sta ${operand(v, 3)}
` : ""}`;
  };

  const event = (v: number): string => {
    const next = `fv_n${v + 1}`, copy = (register: number): string => `sid_copy+${Math.floor(v / 3) * REGISTERS + 7 * (v % 3) + register}`;
    const move = (from: string, to: string): string => `  lda ${from}\n  sta ${to}\n`, several = kindsOf(modes) > 1;
    const number = (label: string): string => dictionary ? `${label}${v}:\n  ldx wt_number,y\n` : "";
    const frames = (label: string): string => `${label}${v}:\n  lda ${dictionary === "timed" ? "wd_frames,x" : "wt_frames,y"}\n`;
    const control = (label: string): string => `${label}${v}:\n  lda ${contents}_ctrl,${index}\n`, sendControl = `  sta ${operand(v, 4)}\n  sta ${copy(4)}\n`;
    const stand = `  lda #${STANDS}\n  sta fv_b${v}\n  sta v_wtleft+${v}\n`, noAdd = adds ? `  lda #fv_q${v}-fv_x${v}-2\n  sta fv_x${v}+1\n` : "";
    const plain = `  ldy v_note+${v}\n${move("ftlo,y", operand(v, 0))}${move("fthi,y", operand(v, 1))}  jmp fv_j${v}\n`;
    const target = (label: string): string => `  lda #<${label}\n  sta fv_o${v}+1\n  lda #>${label}\n  sta fv_o${v}+2\n`;
    // A step that ends in front of this call: the next one starts behind the commands, unless they start the table again.
    const before = !wave ? "" : `  ldy #0
  lda fv_b${v}
  cmp #${STANDS}
  beq fv_ea${v}
  dec v_wtleft+${v}
  bne fv_ec${v}
  iny
  sty v_wtleft+${v}
  bne fv_ec${v}
fv_ea${v}:
  lda #0
  sta v_wtleft+${v}
fv_ec${v}:
  sty fv_over
  lda #$FF
  sta v_wtpos+${v}
`;
    const behind = !wave ? "" : `  lda fv_over
  beq fv_ed${v}
  lda v_wtpos+${v}
  bpl fv_ed${v}
  ldy fv_s${v}+1
  cpy fv_c${v}+1
  bcs fv_ee${v}
  iny
  bne fv_ef${v}
fv_ee${v}:
  ldy fv_l${v}+1
fv_ef${v}:
  sty fv_s${v}+1
  lda v_wtleft+${v}
  beq fv_ed${v}
${number("fv_qm")}${frames("fv_qf")}  sta v_wtleft+${v}
fv_ed${v}:
`;
    const waveContents: Array<readonly [string, string]> = [
      ...(dictionary === "timed" ? [["fv_wf", "wd_frames"], ["fv_qf", "wd_frames"]] as const : []),
      ...["fv_wr", "fv_qc", "fv_qd"].map((label) => [label, `${contents}_ctrl`] as const),
      ...(several ? [["fv_wk", `${contents}_mode`] as const] : []),
      ...(modes.has(RAW) ? [["fv_wl", `${contents}_raw_pal_lo`], ["fv_wh", `${contents}_raw_pal_hi`]] as const : []),
      ...(modes.has(ABSOLUTE) ? [["fv_wt", `${contents}_note`] as const] : []),
      ...(modes.has(0) || modes.has(1) ? [["fv_wn", `${contents}_note`] as const] : []),
      ...(adds ? [["fv_al", `${contents}_raw_pal_lo`], ["fv_ah", `${contents}_raw_pal_hi`]] as const : []),
    ];
    // The number of a step, or the step itself, lies on the page of the steps; its contents can have pages of their own.
    const steps: Array<readonly [string, string]> = [...(dictionary ? ["fv_wm", "fv_qm", "fv_qn"].map((label) => [label, "wt_number"] as const) : []),
      ...(dictionary === "timed" ? [] : ["fv_wf", "fv_qf"].map((label) => [label, "wt_frames"] as const)), ...(dictionary ? [] : waveContents)];
    const pulseSteps: Array<readonly [string, string]> = !pulse ? [] : pulse.dictionary ? [["fv_pn", "pt_number"], ["fv_px", "pt_number"]]
      : [["fv_pf", "pt_frames"], ...(pulse.sets && pulse.adds ? [["fv_pa", "pt_add"] as const] : []),
        ...(pulse.adds ? [["fv_pl", "pt_lo"], ["fv_ph", "pt_hi"], ...(pulse.fraction ? [["fv_pr", "pt_frac"] as const] : []), ...(pulse.wraps ? [["fv_pw", "pt_wrap"] as const] : [])] as const : []),
        ...(pulse.sets ? [["fv_sl", "pt_lo"], ["fv_sh", "pt_hi"], ...(pulse.fraction ? [["fv_sr", "pt_frac"] as const] : [])] as const : [])];
    const page = (prefix: string, labels: ReadonlyArray<readonly [string, string]>): string => !paged.has(prefix) ? "" : `  lda i_${prefix}pg,y
  cmp fv_${prefix}pg+${v}
  beq fv_s${prefix}${v}
  sta fv_${prefix}pg+${v}
  tax
${labels.map(([label, column], i) => `${i ? "  txa\n" : ""}  clc\n  adc #>${column}\n  sta ${label}${v}+2\n`).join("")}fv_s${prefix}${v}:
`;
    // The bounds of the tables only change with the instrument, and a table that goes on keeps its place. The sums stay
    // below 256, so they leave no carry, and the subtraction of 0 behind them takes 1 away.
    const bounds = `${wave ? `  lda fv_s${v}+1
  sec
  sbc fv_ws+${v}
  clc
  adc i_wtst,y
  sta fv_s${v}+1
  lda i_wtst,y
  sta fv_ws+${v}
  clc
  adc i_wtlp,y
  sta fv_l${v}+1
  lda fv_ws+${v}
  clc
  adc i_wtlen,y
  clc
  sbc #0
  sta fv_c${v}+1
${page("wt", steps)}${dictionary ? page("wd", waveContents) : ""}` : ""}${pulse ? `  lda fv_k${v}+1
  sec
  sbc fv_ps+${v}
  clc
  adc i_ptst,y
  sta fv_k${v}+1
  lda i_ptst,y
  sta fv_ps+${v}
  clc
  adc i_ptlen,y
  clc
  sbc #0
  sta fv_z${v}+1
  lda i_ptlp,y
  cmp #$FF
  beq fv_eh${v}
  clc
  adc fv_ps+${v}
fv_eh${v}:
  sta fv_m${v}+1
${page("pt", pulseSteps)}${target(`fv_br${v}`)}` : ""}`;
    const width = `${move(`v_pwlo+${v}`, operand(v, 2))}${move(`v_pwhi+${v}`, operand(v, 3))}`;
    // `pt_start` leaves $FF as the place of a table that starts.
    const pulses = !pulse ? width : `  ldx v_ptpos+${v}
  inx
  bne fv_ei${v}
${width}  lda v_ptleft+${v}
  beq fv_ej${v}
  lda #<fv_bs${v}
  ldy #>fv_bs${v}
  bne fv_ek${v}
fv_ei${v}:
  lda v_ptleft+${v}
  bne fv_el${v}
fv_ej${v}:
  lda #<${next}
  ldy #>${next}
fv_ek${v}:
  sta fv_o${v}+1
  sty fv_o${v}+2
fv_el${v}:
`;
    const waves = !wave ? `  lda v_ctrl+${v}\n${sendControl}${plain}` : `  ldy v_inst+${v}
  lda i_wtlen,y
  beq fv_en${v}
${noAdd}  ldy fv_s${v}+1
${number("fv_qn")}  lda v_wtleft+${v}
  beq fv_eg${v}
  lda #${COUNTS}
  sta fv_b${v}
${control("fv_qc")}${sendControl}  jmp fv_we${v}
fv_eg${v}:
  sta fv_ea${v}+1
${stand}${control("fv_qd")}${HELD}${v}
  sta v_ctrl+${v}
${sendControl}  jmp fv_we${v}
fv_en${v}:
${noAdd}  lda v_wtleft+${v}
  sta fv_ea${v}+1
${stand}  lda v_ctrl+${v}
${sendControl}${plain}`;
    return `fv_v${v}:
  ldx #${v}
${move(operand(v, 4), `v_ctrl+${v}`)}${pulse ? `${pulse.keepsWidth ? `${move(operand(v, 2), `v_pwlo+${v}`)}${move(operand(v, 3), `v_pwhi+${v}`)}` : ""}  lda #0\n  sta v_ptpos+${v}\n` : ""}${before}  jsr v_seq
${behind}  ldy v_inst+${v}
  cpy fv_inst+${v}
  beq fv_eo${v}
  sty fv_inst+${v}
${bounds}fv_eo${v}:
${wave ? `  lda v_wtpos+${v}
  bne fv_ep${v}
  lda fv_ws+${v}
  sta fv_s${v}+1
fv_ep${v}:
` : ""}${move(`v_ad+${v}`, copy(5))}${move(`v_sr+${v}`, copy(6))}${pulses}${waves}${!pulse ? "" : `fv_bs${v}:
${target(`fv_p${v}`)}  ldy fv_ps+${v}
  jmp fv_u${v}
fv_br${v}:
${target(`fv_p${v}`)}  dec v_ptleft+${v}
  bne fv_bt${v}
  jmp fv_k${v}
fv_bt${v}:
  ldy fv_k${v}+1
${pulse.dictionary ? `fv_px${v}:\n  ldx pt_number,y\n` : ""}  jmp fv_ux${v}
`}`;
  };
  const list = Array.from({ length: plan.voices }, (_, v) => v);
  // The high byte is in A, the low byte in X, and Y is not 0 for a table that wraps.
  const edge = !pulse?.adds ? "" : `fv_edge:
${pulse.wraps ? "  cpy #0\n  beq fv_clamp\n  and #$0F\n  rts\nfv_clamp:\n" : ""}  cmp #0
  bmi fv_least
  beq fv_low
  cmp #$0F
  bne fv_most
  cpx #$FE
  bcc fv_edge_done
fv_most:
  lda #$0F
  ldx #$FE
fv_edge_done:
  rts
fv_least:
  lda #0
  ldx #1
  rts
fv_low:
  cpx #0
  bne fv_edge_done
  inx
  rts
`;
  return `${BEGIN}${list.map(calls).join("")}fv_n${plan.voices}:\n${EVENTS}${list.map(event).join("")}${edge}${END}`;
}

/** The code of `fastVoicesCode` in `asm`, without it. */
export function withoutFastVoices(asm: string): { code: string; fast: string } {
  const from = asm.indexOf(BEGIN), to = asm.indexOf(END);
  return { code: asm.slice(0, from) + asm.slice(to + END.length), fast: asm.slice(from + BEGIN.length, to) };
}

/** The pitch of a note without a tuning or an effect behind it. */
const PITCH = /\nvr_table_note:\n {2}tay\n {2}lda ftlo,y\n {2}sta f_lo\n {2}lda fthi,y\n {2}sta f_hi\n {2}jmp vr_write\n/;
const PLAIN = /\n(?:vr_plain_note:\n)? {2}lda tmp\n {2}tay\n {2}lda ftlo,y\n {2}sta f_lo\n {2}lda fthi,y\n {2}sta f_hi\nvr_vib:\nvr_write:\n(?:vr_held:\n| {2}jsr pt_tick\n| {2}ldy v_copy,x\n)/;
/** The control register of a voice whose wavetable stands. */
const HELD_CONTROL = /\n((?: {2}and [^\n]+\n)(?: {2}(?:sta|lda|and|ora) [^\n]+\n)*) {2}jmp vr_wt_ctrl\n/;

/** Puts the code of the voices into the player that `flattenVoices` has made. Undefined for a player it left as it was, or whose code is not known. */
export function useFastVoices(asm: string, fast: string, voices: number): string | undefined {
  const last = `fl_next${voices - 1}:\n`, wave = fast.includes(HELD), pulse = fast.includes("v_ptleft"), held = HELD_CONTROL.exec(asm)?.[1];
  if (!asm.includes(last) || !PLAIN.test(asm) || (wave && (!held || !PITCH.test(asm)))) return undefined;
  const [calls, events] = fast.replace(new RegExp(`${HELD}(\\d+)\\n`, "g"), (_, voice: string) => held!.replace(/,x$/gm, `+${voice}`)).split(EVENTS) as [string, string];
  const cut = (code: string | undefined, from: string, to: string, by = "\n"): string | undefined => {
    const start = code?.indexOf(from) ?? -1, end = code?.indexOf(to, start) ?? -1;
    return !code || start < 0 || end < 0 || code.indexOf(from, start + 1) >= 0 ? undefined : code.slice(0, start) + by + code.slice(end);
  };
  // The first call starts from registers of 0, whatever `player.init` and `player.start` have written.
  let code = cut(asm, "\nfl_started:\n", last, `\n  jsr fv_zero\nfl_started:\n${calls}`)?.replace(last, "");
  // What the usual code did behind the commands of a voice is not needed any more.
  code = cut(code, "\nvoice:\n", "\nv_seq:\n");
  code = cut(code, "  jmp v_regs\n", "\nnote_on:\n", "  rts\n");
  code = cut(code, "\nv_regs:\n", "\nglobals:\n");
  if (pulse) code = cut(cut(code, "\npt_keep:\n", "\npt_start:\n"), "\npt_tick:\n", "\nwt_clock:");
  const all = (line: (voice: number) => string): string => Array.from({ length: voices }, (_, voice) => line(voice)).join("");
  const reset = `  jsr fv_zero\n${wave ? all((v) => `  sta fv_ea${v}+1\n`) : ""}${calls.includes("fv_fr0:") ? all((v) => `  sta fv_fr${v}+1\n`) : ""}${wave ? `  lda #${STANDS}\n${all((v) => `  sta fv_b${v}\n`)}` : ""}`;
  const start = "\nini_state:\n", end = "\nchip_index: .res 1\n";
  if (!code || code.split(start).length !== 2 || code.split(end).length !== 2) return undefined;
  const variables = [...VARIABLES, ...["wt", "wd", "pt"].filter((prefix) => events.includes(`fv_${prefix}pg+0`)).map((prefix) => `fv_${prefix}pg`)];
  return code.replace(start, () => `${start}${reset}`)
    .replace(end, () => `\n${events}fv_zero:\n  lda #0\n${all((v) => [0, 1, 2, 3, 4].map((register) => `  sta ${operand(v, register)}\n`).join(""))}  rts\n${variables.map((name) => `${name}: .byte ${new Array<string>(voices).fill(name.endsWith("s") ? "0" : "$FF").join(",")}\n`).join("")}fv_over: .byte 0${end}`)
    // The records of a score with many instruments reuse the slot of a voice, whose number stays the same.
    .replace("\nc_instf:\n", () => "\nc_instf:\n  lda #$FF\n  sta fv_inst,x\n");
}
