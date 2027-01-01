// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Matches assembler source of a relocatable player against a memory image. The source is "assembled" at a candidate address;
// wherever a build option, parameter or label is not known yet, the bytes of the image decide it (unification, with
// backtracking over the conditional blocks). A match therefore proves that the image holds this player built with the
// options found, and yields the address of every label that the code refers to.

import { OPCODE_INVENTORY, OpcodeAddressingMode as Mode } from "6502-toolkit/opcodeInventory";

type Expr =
  | { op: "num"; value: number }
  | { op: "sym"; name: string }
  | { op: "defined"; name: string }
  | { op: "not" | "neg"; a: Expr }
  | { op: "||" | "&&" | "==" | "!=" | "<" | ">" | "<=" | ">=" | "+" | "-" | "*" | "/" | "%"; a: Expr; b: Expr };

type Operand = "none" | "imm" | "direct" | "x" | "y" | "indx" | "indy";

type Node =
  | { kind: "label"; name: string }
  | { kind: "equ"; name: string; expr: Expr }
  | { kind: "org" }
  | { kind: "byte"; values: Expr[] }
  | { kind: "ins"; mnemonic: string; operand: Operand; expr?: Expr; modified?: boolean }
  /** Continues at the next node when the condition holds, else at `otherwise`. */
  | { kind: "if"; condition: Expr; otherwise: number }
  | { kind: "goto"; target: number };

export interface PlayerTemplate { nodes: Node[] }

function parseExpr(text: string): Expr {
  const tokens = text.match(/\$[0-9a-f]+|\d+|\.DEFINED|[A-Za-z_][\w]*|\|\||&&|==|!=|<=|>=|[-+*/%()<>!]/gi) ?? [];
  let pos = 0;
  const peek = (): string | undefined => tokens[pos];
  const next = (): string => {
    const token = tokens[pos++];
    if (token === undefined) throw new Error(`player source: unexpected end of expression "${text}"`);
    return token;
  };
  const levels: string[][] = [["||"], ["&&"], ["==", "!="], ["<", ">", "<=", ">="], ["+", "-"], ["*", "/", "%"]];
  const binary = (level: number): Expr => {
    if (level === levels.length) return unary();
    let a = binary(level + 1);
    while (peek() !== undefined && levels[level]!.includes(peek()!)) {
      const op = next() as "+";
      a = { op, a, b: binary(level + 1) };
    }
    return a;
  };
  const unary = (): Expr => {
    const token = next();
    if (token === "!") return { op: "not", a: unary() };
    if (token === "-") return { op: "neg", a: unary() };
    if (token === "<") return unary(); // forces zero page; the image decides the addressing mode
    if (token === "(") { const e = binary(0); next(); return e; }
    if (token === ".DEFINED") { next(); const name = next(); next(); return { op: "defined", name }; }
    if (token.startsWith("$")) return { op: "num", value: parseInt(token.slice(1), 16) };
    if (/^\d/.test(token)) return { op: "num", value: Number(token) };
    return { op: "sym", name: token };
  };
  return binary(0);
}

/** End of the parenthesised group that starts at `open`. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  throw new Error(`player source: unbalanced parentheses in "${text}"`);
}

export function parsePlayerTemplate(source: string): PlayerTemplate {
  const nodes: Node[] = [];
  const open: Array<{ test: number; skip?: number }> = [];
  for (const raw of source.split("\n")) {
    let line = raw.split(";")[0]!.trim();
    while (line) {
      let m: RegExpMatchArray | null;
      if (line.startsWith(".IF")) {
        const start = line.indexOf("("), end = closing(line, start);
        open.push({ test: nodes.length });
        nodes.push({ kind: "if", condition: parseExpr(line.slice(start, end + 1)), otherwise: -1 });
        line = line.slice(end + 1).trim();
      } else if (line.startsWith(".ELSE")) {
        const block = open[open.length - 1]!;
        block.skip = nodes.length;
        nodes.push({ kind: "goto", target: -1 });
        (nodes[block.test] as Extract<Node, { kind: "if" }>).otherwise = nodes.length;
        line = line.slice(5).trim();
      } else if (line.startsWith(".ENDIF")) {
        const block = open.pop()!;
        if (block.skip === undefined) (nodes[block.test] as Extract<Node, { kind: "if" }>).otherwise = nodes.length;
        else (nodes[block.skip] as Extract<Node, { kind: "goto" }>).target = nodes.length;
        line = line.slice(6).trim();
      } else if (line.startsWith(".ORG")) {
        nodes.push({ kind: "org" });
        line = "";
      } else if (line.startsWith(".BYTE")) {
        const start = line.indexOf("("), end = closing(line, start);
        nodes.push({ kind: "byte", values: line.slice(start + 1, end).split(",").map(parseExpr) });
        line = line.slice(end + 1).trim();
      } else if ((m = line.match(/^([A-Za-z_]\w*):/))) {
        nodes.push({ kind: "label", name: m[1]! });
        line = line.slice(m[0].length).trim();
      } else if ((m = line.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/))) {
        nodes.push({ kind: "equ", name: m[1]!, expr: parseExpr(m[2]!) });
        line = "";
      } else if ((m = line.match(/^([a-z]{3})\b\s*(.*)$/))) {
        nodes.push(instruction(m[1]!.toUpperCase(), m[2]!.trim()));
        line = "";
      } else {
        // Jump-table and similar lines are all covered above.
        throw new Error(`player source: cannot read "${line}"`);
      }
    }
  }
  if (open.length) throw new Error("player source: .IF without .ENDIF");
  markModified(nodes);
  return { nodes };
}

/**
 * The player stores into the operands of some of its own instructions (`stx label+1`). Such an immediate holds whatever the
 * last run left when a file was saved from a C64 that had played the tune, so it does not have to equal the source.
 */
function markModified(nodes: Node[]): void {
  const targets = new Set<string>();
  for (const node of nodes) {
    if (node.kind !== "ins" || !/^ST[AXY]$/.test(node.mnemonic) || node.expr?.op !== "+") continue;
    if (node.expr.a.op === "sym" && node.expr.b.op === "num" && node.expr.b.value === 1) targets.add(node.expr.a.name);
  }
  nodes.forEach((node, at) => {
    if (node.kind !== "label" || !targets.has(node.name)) return;
    const next = nodes.slice(at + 1).find((n) => n.kind === "ins");
    if (next?.kind === "ins" && next.operand === "imm" && next.expr?.op === "num") next.modified = true;
  });
}

function instruction(mnemonic: string, text: string): Node {
  if (!text) return { kind: "ins", mnemonic, operand: "none" };
  if (text.startsWith("#")) return { kind: "ins", mnemonic, operand: "imm", expr: parseExpr(text.slice(1)) };
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^\((.+)\)\s*,\s*y$/))) return { kind: "ins", mnemonic, operand: "indy", expr: parseExpr(m[1]!) };
  if ((m = text.match(/^\((.+),\s*x\)$/))) return { kind: "ins", mnemonic, operand: "indx", expr: parseExpr(m[1]!) };
  if ((m = text.match(/^(.+),\s*([xy])$/))) return { kind: "ins", mnemonic, operand: m[2] as "x" | "y", expr: parseExpr(m[1]!) };
  return { kind: "ins", mnemonic, operand: "direct", expr: parseExpr(text) };
}

type Encoding = { size: number; relative?: boolean };
const encodings = new Map<string, Map<number, Encoding>>();

/** The opcodes that one mnemonic and operand syntax can assemble to. */
function opcodes(mnemonic: string, operand: Operand): Map<number, Encoding> {
  const key = `${mnemonic} ${operand}`;
  let found = encodings.get(key);
  if (found) return found;
  const modes: Partial<Record<Operand, Array<[string, number]>>> = {
    none: [[Mode.Imp, 1], [Mode.Acc, 1]],
    imm: [[Mode.Imm, 2]],
    direct: [[Mode.Zp, 2], [Mode.Abs, 3], [Mode.Rel, 2]],
    x: [[Mode.ZpX, 2], [Mode.AbsX, 3]],
    y: [[Mode.ZpY, 2], [Mode.AbsY, 3]],
    indx: [[Mode.IndX, 2]],
    indy: [[Mode.IndY, 2]],
  };
  const collect = (syntax: Operand): Map<number, Encoding> => {
    const out = new Map<number, Encoding>();
    for (const [mode, size] of modes[syntax]!) {
      for (const entry of OPCODE_INVENTORY) {
        if (!entry.illegal && entry.mnemonic === mnemonic && entry.mode === mode) out.set(entry.opcode, { size, ...(mode === Mode.Rel ? { relative: true } : {}) });
      }
    }
    return out;
  };
  found = collect(operand);
  // The player indexes LDY with "y": the assembler of GoatTracker then uses the only indexed form, which is X.
  if (!found.size && operand === "y") found = collect("x");
  if (!found.size) throw new Error(`player source: no opcode for ${key}`);
  encodings.set(key, found);
  return found;
}

/** A sum of symbols with factors and a constant, or undefined when the expression is not linear. */
type Linear = { constant: number; terms: Map<string, number> };

const BOOLEAN_DOMAINS: Record<string, number[]> = { NUMCHANNELS: [3, 1, 2], NUMSONGS: [1, 2] };
const DEFAULT_DOMAIN = [0, 1];
const STEP_LIMIT = 3_000_000;

export interface PlayerMatch {
  /** First address of the player and the address after its last byte. */
  start: number;
  end: number;
  /** Build options, parameters and label addresses. */
  symbols: ReadonlyMap<string, number>;
  /**
   * Channel variables and self-modified operands that differ from the source, with the source's value: a ripped image
   * keeps the state of a played tune. Whether that changes what is played is for the caller to check.
   */
  dirtyVariables: ReadonlyArray<{ address: number; value: number }>;
}

class Matcher {
  private readonly values = new Map<string, number>();
  private readonly aliases = new Map<string, Expr>();
  private readonly defined = new Set<string>();
  private readonly pending: Array<{ expr: Expr; value: number; low: boolean }> = [];
  private readonly trail: Array<() => void> = [];
  private readonly dirty: Array<{ address: number; value: number }> = [];
  private variables = false;
  private author = false;
  steps = 0;
  /** The furthest instruction or data address that was tried. */
  reached: number;

  constructor(private readonly nodes: Node[], private readonly memory: Uint8Array, private readonly start: number, private readonly end: number, private readonly accept: (match: PlayerMatch) => boolean) {
    this.reached = start;
    this.bind("base", start);
  }

  /** Fixes symbols before the run, so that the image has to agree with them. */
  preset(symbols: ReadonlyMap<string, number>): void {
    for (const [name, value] of symbols) if (name !== "base") this.bind(name, value);
  }

  private bind(name: string, value: number): void {
    this.values.set(name, value);
    this.trail.push(() => this.values.delete(name));
  }

  private undo(mark: number): void {
    while (this.trail.length > mark) this.trail.pop()!();
  }

  private linear(e: Expr): Linear | undefined {
    switch (e.op) {
      case "num": return { constant: e.value, terms: new Map() };
      case "sym": {
        const value = this.values.get(e.name);
        if (value !== undefined) return { constant: value, terms: new Map() };
        const alias = this.aliases.get(e.name);
        return alias ? this.linear(alias) : { constant: 0, terms: new Map([[e.name, 1]]) };
      }
      case "neg": {
        const a = this.linear(e.a);
        return a && { constant: -a.constant, terms: new Map([...a.terms].map(([k, v]) => [k, -v])) };
      }
      case "+": case "-": case "*": {
        const a = this.linear(e.a), b = this.linear(e.b);
        if (!a || !b) return undefined;
        if (e.op === "*") {
          const [factor, other] = a.terms.size ? [b, a] : [a, b];
          if (factor.terms.size) return undefined;
          return { constant: other.constant * factor.constant, terms: new Map([...other.terms].map(([k, v]) => [k, v * factor.constant])) };
        }
        const sign = e.op === "+" ? 1 : -1;
        const terms = new Map(a.terms);
        for (const [name, factor] of b.terms) {
          const sum = (terms.get(name) ?? 0) + sign * factor;
          if (sum) terms.set(name, sum); else terms.delete(name);
        }
        return { constant: a.constant + sign * b.constant, terms };
      }
      default: {
        const value = this.evaluate(e);
        return value === undefined ? undefined : { constant: value, terms: new Map() };
      }
    }
  }

  private evaluate(e: Expr): number | undefined {
    switch (e.op) {
      case "num": return e.value;
      case "sym": {
        const value = this.values.get(e.name);
        if (value !== undefined) return value;
        const alias = this.aliases.get(e.name);
        return alias && this.evaluate(alias);
      }
      case "defined": return this.defined.has(e.name) ? 1 : 0;
      case "not": { const a = this.evaluate(e.a); return a === undefined ? undefined : a ? 0 : 1; }
      case "neg": { const a = this.evaluate(e.a); return a === undefined ? undefined : -a; }
      case "||": { const a = this.evaluate(e.a), b = this.evaluate(e.b); return a || b ? 1 : a === undefined || b === undefined ? undefined : 0; }
      case "&&": { const a = this.evaluate(e.a), b = this.evaluate(e.b); return a === 0 || b === 0 ? 0 : a === undefined || b === undefined ? undefined : 1; }
      default: {
        const a = this.evaluate(e.a), b = this.evaluate(e.b);
        if (a === undefined || b === undefined) return undefined;
        switch (e.op) {
          case "==": return a === b ? 1 : 0;
          case "!=": return a !== b ? 1 : 0;
          case "<": return a < b ? 1 : 0;
          case ">": return a > b ? 1 : 0;
          case "<=": return a <= b ? 1 : 0;
          case ">=": return a >= b ? 1 : 0;
          case "+": return a + b;
          case "-": return a - b;
          case "*": return a * b;
          case "/": return Math.floor(a / b);
          case "%": return a % b;
        }
      }
    }
  }

  /** The first symbol of a condition that still needs a value. */
  private unknown(e: Expr): string | undefined {
    if (e.op === "sym") {
      if (this.values.has(e.name)) return undefined;
      const alias = this.aliases.get(e.name);
      return alias ? this.unknown(alias) : e.name;
    }
    if (e.op === "num" || e.op === "defined" || this.evaluate(e) !== undefined) return undefined;
    if (!("b" in e)) return "a" in e ? this.unknown(e.a) : undefined;
    return this.unknown(e.a) ?? this.unknown(e.b);
  }

  /** Makes `expr` equal to `value` (or its low byte), binding one symbol when that determines it. */
  private unify(expr: Expr, value: number, low = false): boolean {
    if (expr.op === "%" && this.evaluate(expr.b) === 256) return this.unify(expr.a, value, true);
    const linear = this.linear(expr);
    if (linear && !linear.terms.size) return low ? (linear.constant & 0xff) === value : linear.constant === value;
    if (linear && !low && linear.terms.size === 1) {
      const [name, factor] = linear.terms.entries().next().value!;
      const solved = (value - linear.constant) / factor;
      if (!Number.isInteger(solved) || solved < 0 || solved > 0xffff) return false;
      this.bind(name, solved);
      return true;
    }
    this.pending.push({ expr, value, low });
    this.trail.push(() => this.pending.pop());
    return true;
  }

  private settle(): boolean {
    for (let progress = true; progress;) {
      progress = false;
      for (const { expr, value, low } of this.pending) {
        const linear = this.linear(expr);
        if (!linear) return false;
        if (!linear.terms.size) {
          if ((low ? linear.constant & 0xff : linear.constant) !== value) return false;
        } else if (linear.terms.size === 1 && !low) {
          const [name, factor] = linear.terms.entries().next().value!;
          const solved = (value - linear.constant) / factor;
          if (!Number.isInteger(solved) || solved < 0 || solved > 0xffff) return false;
          this.bind(name, solved);
          progress = true;
        }
      }
    }
    // A constraint that stays open names a label that nothing places.
    return this.pending.every(({ expr }) => !this.linear(expr)!.terms.size);
  }

  run(index: number, pc: number): boolean {
    const { memory, nodes } = this;
    for (;;) {
      if (++this.steps > STEP_LIMIT) return false;
      if (pc > this.reached) this.reached = pc;
      const node = nodes[index];
      if (!node) {
        const mark = this.trail.length;
        const freq = this.values.get("mt_freqtbllo");
        if ((freq === undefined ? this.unify({ op: "sym", name: "mt_freqtbllo" }, pc) : freq === pc) && this.settle()
          && this.accept({ start: this.start, end: pc, symbols: new Map(this.values), dirtyVariables: [...this.dirty] })) return true;
        this.undo(mark);
        return false;
      }
      if (node.kind === "if") {
        const value = this.evaluate(node.condition);
        if (value !== undefined) { index = value ? index + 1 : node.otherwise; continue; }
        const name = this.unknown(node.condition);
        if (name === undefined) return false;
        for (const candidate of BOOLEAN_DOMAINS[name] ?? DEFAULT_DOMAIN) {
          const mark = this.trail.length, dirty = this.dirty.length, { variables, author } = this;
          this.bind(name, candidate);
          if (this.run(index, pc)) return true;
          this.undo(mark);
          this.dirty.length = dirty;
          Object.assign(this, { variables, author });
          if (this.steps > STEP_LIMIT) return false;
        }
        return false;
      }
      if (node.kind === "goto") { index = node.target; continue; }
      if (node.kind === "label") {
        if (!this.defined.has(node.name)) { this.defined.add(node.name); this.trail.push(() => this.defined.delete(node.name)); }
        const bound = this.values.get(node.name);
        if (bound === undefined) this.bind(node.name, pc);
        else if (bound !== pc) return false;
        if (node.name === "mt_chnsongptr") this.variables = true;
        if (node.name === "mt_author") this.author = true;
      } else if (node.kind === "equ") {
        const value = this.evaluate(node.expr);
        if (value !== undefined) { if (!this.values.has(node.name)) this.bind(node.name, value); }
        else { this.aliases.set(node.name, node.expr); this.trail.push(() => this.aliases.delete(node.name)); }
      } else if (node.kind === "byte") {
        if (pc + node.values.length > this.end) return false;
        for (const [i, expr] of node.values.entries()) {
          const byte = memory[pc + i]!;
          if (this.author) continue; // the packer writes the author's name here
          if (this.variables) { if (expr.op === "num" && expr.value !== byte) this.dirty.push({ address: pc + i, value: expr.value }); continue; }
          if (!this.unify(expr, byte, true)) return false;
        }
        pc += node.values.length;
        // The author field is two lines of 16 bytes directly after its label.
        if (this.author && pc - this.values.get("mt_author")! >= 32) this.author = false;
      } else if (node.kind === "ins") {
        const encoding = pc < this.end ? opcodes(node.mnemonic, node.operand).get(memory[pc]!) : undefined;
        if (!encoding || pc + encoding.size > this.end) return false;
        if (node.modified && node.expr?.op === "num") {
          if (memory[pc + 1] !== node.expr.value) this.dirty.push({ address: pc + 1, value: node.expr.value });
        } else if (node.expr) {
          const value = encoding.relative ? (pc + 2 + ((memory[pc + 1]! << 24) >> 24)) & 0xffff : encoding.size === 2 ? memory[pc + 1]! : memory[pc + 1]! | (memory[pc + 2]! << 8);
          if (!this.unify(node.expr, value)) return false;
        }
        pc += encoding.size;
      }
      index++;
    }
  }
}

/**
 * Matches the template against `memory` (a 64 KiB image) with its first byte at `start` and its last before `end`. `accept`
 * sees every way the image can be read with this source, until it returns true.
 */
export function matchPlayer(template: PlayerTemplate, memory: Uint8Array, start: number, end: number, accept: (match: PlayerMatch) => boolean, spent?: (steps: number) => void): boolean {
  const matcher = new Matcher(template.nodes, memory, start, end, accept);
  const matched = matcher.run(0, start);
  spent?.(matcher.steps);
  return matched;
}

/**
 * Assembles the template with every symbol given and compares it with the player in `memory`, which ends at `playerEnd`.
 * Returns the address of the first instruction or data byte that differs. Bytes that the source does not fix are not
 * compared: the channel variables, the author's name and the operands that the player stores into itself.
 */
export function verifyPlayer(template: PlayerTemplate, memory: Uint8Array, start: number, end: number, symbols: ReadonlyMap<string, number>, playerEnd: number): number | undefined {
  const matcher = new Matcher(template.nodes, memory, start, end, (match) => match.end === playerEnd);
  matcher.preset(symbols);
  return matcher.run(0, start) ? undefined : matcher.reached;
}
