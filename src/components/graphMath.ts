// Small, dependency-free math expression compiler + plotter used by the graph bar.
// Supports: numbers, x/y, + - * / ^, implicit multiplication, parentheses,
// constants (pi, e, tau, phi) and common functions. Equations can be explicit
// (y = f(x), x = g(y)) or implicit (F(x, y) = 0).

export type Eval = (x: number, y: number) => number;

interface Compiled {
  eval: Eval;
  deps: { x: boolean; y: boolean };
}

export interface Equation {
  kind: 'explicitY' | 'explicitX' | 'implicit';
  label: string;
  eval: Eval;
}

export type CompileResult =
  | { ok: true; equation: Equation }
  | { ok: false; error: string };

interface Token { type: 'num' | 'id' | 'op' | 'end'; text: string; value: number }

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  phi: (1 + Math.sqrt(5)) / 2,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan,
  asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  sqrt: Math.sqrt, abs: Math.abs,
  ln: Math.log, log: Math.log10, log10: Math.log10, log2: Math.log2,
  exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round,
  sign: Math.sign, atan2: Math.atan2, pow: Math.pow,
  min: Math.min, max: Math.max, hypot: Math.hypot,
  mod: (a, b) => a % b,
  sec: (v) => 1 / Math.cos(v),
  csc: (v) => 1 / Math.sin(v),
  cot: (v) => 1 / Math.tan(v),
};

const ARITY: Record<string, number> = { atan2: 2, pow: 2, min: 2, max: 2, hypot: 2, mod: 2 };

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i += 1; continue; }
    if (/[0-9.]/.test(c)) {
      const match = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (!match) throw new Error(`Unexpected character "${c}"`);
      tokens.push({ type: 'num', text: match[0], value: Number(match[0]) });
      i += match[0].length;
      continue;
    }
    if (/[A-Za-zπ_]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9π_]/.test(src[j])) j += 1;
      const text = src.slice(i, j).replace(/π/g, 'pi');
      tokens.push({ type: 'id', text, value: 0 });
      i = j;
      continue;
    }
    if ('+-*/^(),='.includes(c)) {
      tokens.push({ type: 'op', text: c, value: 0 });
      i += 1;
      continue;
    }
    throw new Error(`Unexpected character "${c}"`);
  }
  tokens.push({ type: 'end', text: '', value: 0 });
  return tokens;
}

function combine(a: Compiled, b: Compiled, op: (x: number, y: number) => number): Compiled {
  return {
    eval: (x, y) => op(a.eval(x, y), b.eval(x, y)),
    deps: { x: a.deps.x || b.deps.x, y: a.deps.y || b.deps.y },
  };
}

function merge(deps: Compiled[]): Compiled['deps'] {
  return {
    x: deps.some((d) => d.deps.x),
    y: deps.some((d) => d.deps.y),
  };
}

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): Compiled {
    const node = this.expression();
    if (this.peek().type !== 'end') throw new Error(`Unexpected "${this.peek().text}"`);
    return node;
  }

  private peek(): Token { return this.tokens[this.pos]; }
  private take(): Token { return this.tokens[this.pos++]; }
  private isOp(...values: string[]): boolean {
    const t = this.peek();
    return t.type === 'op' && values.includes(t.text);
  }
  private expectOp(value: string): void {
    if (!this.isOp(value)) throw new Error(`Expected "${value}"`);
    this.pos += 1;
  }

  private expression(): Compiled {
    let node = this.term();
    while (this.isOp('+', '-')) {
      const op = this.take().text;
      const rhs = this.term();
      node = combine(node, rhs, op === '+' ? (a, b) => a + b : (a, b) => a - b);
    }
    return node;
  }

  private term(): Compiled {
    let node = this.unary();
    while (true) {
      if (this.isOp('*', '/')) {
        const op = this.take().text;
        const rhs = this.unary();
        node = combine(node, rhs, op === '*' ? (a, b) => a * b : (a, b) => a / b);
        continue;
      }
      // Implicit multiplication: 2x, 3(x+1), 2sin(x), xy, ...
      const next = this.peek();
      if (next.type === 'num' || next.type === 'id' || (next.type === 'op' && next.text === '(')) {
        node = combine(node, this.unary(), (a, b) => a * b);
        continue;
      }
      break;
    }
    return node;
  }

  private unary(): Compiled {
    if (this.isOp('+', '-')) {
      const op = this.take().text;
      const inner = this.unary();
      return op === '-'
        ? { eval: (x, y) => -inner.eval(x, y), deps: inner.deps }
        : inner;
    }
    return this.power();
  }

  private power(): Compiled {
    const base = this.primary();
    if (this.isOp('^')) {
      this.pos += 1;
      const exponent = this.unary(); // right-associative, also allows x^-2
      return combine(base, exponent, (a, b) => Math.pow(a, b));
    }
    return base;
  }

  private primary(): Compiled {
    const token = this.peek();
    if (token.type === 'num') {
      this.pos += 1;
      const value = token.value;
      return { eval: () => value, deps: { x: false, y: false } };
    }
    if (token.type === 'id') {
      this.pos += 1;
      const name = token.text;
      if (this.isOp('(')) {
        this.pos += 1;
        const args: Compiled[] = [];
        if (!this.isOp(')')) {
          args.push(this.expression());
          while (this.isOp(',')) { this.pos += 1; args.push(this.expression()); }
        }
        this.expectOp(')');
        const fn = FUNCTIONS[name];
        if (!fn) throw new Error(`Unknown function "${name}"`);
        const arity = ARITY[name] ?? 1;
        if (args.length !== arity) {
          throw new Error(`"${name}" needs ${arity} argument${arity > 1 ? 's' : ''}`);
        }
        const deps = merge(args);
        if (arity === 1) {
          const a = args[0];
          return { eval: (x, y) => fn(a.eval(x, y)), deps };
        }
        const a = args[0];
        const b = args[1];
        return { eval: (x, y) => fn(a.eval(x, y), b.eval(x, y)), deps };
      }
      if (name === 'x' || name === 'y') {
        return name === 'x'
          ? { eval: (x) => x, deps: { x: true, y: false } }
          : { eval: (_x, y) => y, deps: { x: false, y: true } };
      }
      if (name in CONSTANTS) {
        const value = CONSTANTS[name];
        return { eval: () => value, deps: { x: false, y: false } };
      }
      throw new Error(`Unknown name "${name}"`);
    }
    if (this.isOp('(')) {
      this.pos += 1;
      const inner = this.expression();
      this.expectOp(')');
      return inner;
    }
    throw new Error(token.type === 'end' ? 'Incomplete expression' : `Unexpected "${token.text}"`);
  }
}

function compile(source: string): Compiled | string {
  try {
    return new Parser(tokenize(source)).parse();
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

const ok = (equation: Equation): CompileResult => ({ ok: true, equation });
const err = (error: string): CompileResult => ({ ok: false, error });

const SUPERSCRIPTS: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
  '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-',
};

function normalizeInput(input: string): string {
  let out = '';
  for (const ch of input) {
    if (ch in SUPERSCRIPTS) out += `^${SUPERSCRIPTS[ch]}`;
    else if (ch === '×' || ch === '·') out += '*';
    else if (ch === '÷') out += '/';
    else if (ch === '−' || ch === '–') out += '-';
    else if (ch === '$') continue;
    else out += ch;
  }
  return out
    .replace(/\\left|\\right/g, '')
    .replace(/\\cdot|\\times/g, '*')
    .replace(/\\pi/g, 'pi')
    .replace(/\\(sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|sqrt|abs|ln|log|log10|exp|floor|ceil|round)/g, '$1');
}

export function compileEquation(input: string): CompileResult {
  const text = normalizeInput(input).trim();
  if (!text) return err('Enter an equation, for example y = x^2');

  let depth = 0;
  let eqAt = -1;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (c === '=' && depth === 0) {
      if (eqAt >= 0) return err('Only one "=" is allowed');
      eqAt = i;
    }
  }

  if (eqAt < 0) {
    const compiled = compile(text);
    if (typeof compiled === 'string') return err(compiled);
    if (!compiled.deps.y) return ok({ kind: 'explicitY', label: `y = ${text}`, eval: (x) => compiled.eval(x, 0) });
    return ok({ kind: 'implicit', label: `${text} = 0`, eval: compiled.eval });
  }

  const lhs = text.slice(0, eqAt).trim();
  const rhs = text.slice(eqAt + 1).trim();
  if (!lhs) return err('Missing left side of "="');
  if (!rhs) return err('Missing right side of "="');

  const left = compile(lhs);
  if (typeof left === 'string') return err(`Left side: ${left}`);
  const right = compile(rhs);
  if (typeof right === 'string') return err(`Right side: ${right}`);

  const name = lhs.replace(/\s+/g, '').toLowerCase();
  if ((name === 'y' || /^f\(x\)$/.test(name)) && !right.deps.y) {
    return ok({ kind: 'explicitY', label: `y = ${rhs}`, eval: (x) => right.eval(x, 0) });
  }
  if (name === 'x' && !right.deps.x) {
    return ok({ kind: 'explicitX', label: `x = ${rhs}`, eval: (_x, y) => right.eval(0, y) });
  }

  return ok({
    kind: 'implicit',
    label: text,
    eval: (x, y) => left.eval(x, y) - right.eval(x, y),
  });
}

export interface PlotOptions {
  scale: number;                    // pixels per math unit
  view: { minX: number; minY: number; maxX: number; maxY: number }; // world pixels
}

function round(n: number): string { return Math.round(n * 10) / 10 + ''; }

function plotExplicit(eq: Equation, opts: PlotOptions): string[] {
  const horizontal = eq.kind === 'explicitY';
  const { view, scale } = opts;
  const start = horizontal ? view.minX : view.minY;
  const end = horizontal ? view.maxX : view.maxY;
  const span = Math.max(1, end - start);
  const limit = Math.max(Math.abs(view.minX), Math.abs(view.minY), Math.abs(view.maxX), Math.abs(view.maxY)) + 2000;
  const paths: string[] = [];
  let current = '';

  const flush = () => {
    if (current) paths.push(current);
    current = '';
  };

  for (let p = start; p <= end + 2; p += 2) {
    const math = p / scale;
    const value = horizontal ? eq.eval(math, 0) : eq.eval(0, -math);
    const coord = -value * scale;
    if (!Number.isFinite(coord) || Math.abs(coord) > limit) { flush(); continue; }
    const wx = horizontal ? p : coord;
    const wy = horizontal ? coord : p;
    if (current) {
      const parts = current.split(' ');
      const prev = Number(parts[parts.length - 1]);
      if (Math.abs(coord - prev) > span + 800) flush(); // asymptote / jump
    }
    current += `${current ? 'L' : 'M'}${round(wx)} ${round(wy)}`;
  }
  flush();
  return paths;
}

function plotImplicit(eq: Equation, opts: PlotOptions): string[] {
  const { view, scale } = opts;
  const cell = 10;
  const cols = Math.max(1, Math.ceil((view.maxX - view.minX) / cell));
  const rows = Math.max(1, Math.ceil((view.maxY - view.minY) / cell));
  const grid: number[][] = [];
  const px = (i: number) => view.minX + i * cell;
  const py = (j: number) => view.minY + j * cell;
  const value = (i: number, j: number) => eq.eval(px(i) / scale, -py(j) / scale);

  for (let j = 0; j <= rows; j += 1) {
    const row: number[] = [];
    for (let i = 0; i <= cols; i += 1) row.push(value(i, j));
    grid.push(row);
  }

  const segments: string[] = [];
  const crossing = (v1: number, v2: number, x1: number, y1: number, x2: number, y2: number, out: number[]) => {
    if ((v1 < 0 && v2 >= 0) || (v1 >= 0 && v2 < 0)) {
      const t = v1 / (v1 - v2);
      out.push(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
    }
  };

  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      const tl = grid[j][i];
      const tr = grid[j][i + 1];
      const br = grid[j + 1][i + 1];
      const bl = grid[j + 1][i];
      const x0 = px(i); const x1 = px(i + 1);
      const y0 = py(j); const y1 = py(j + 1);
      const pts: number[] = [];
      crossing(tl, tr, x0, y0, x1, y0, pts);
      crossing(tr, br, x1, y0, x1, y1, pts);
      crossing(br, bl, x1, y1, x0, y1, pts);
      crossing(bl, tl, x0, y1, x0, y0, pts);

      if (pts.length === 4) {
        segments.push(`M${round(pts[0])} ${round(pts[1])}L${round(pts[2])} ${round(pts[3])}`);
      } else if (pts.length === 8) {
        const center = eq.eval((x0 + x1) / 2 / scale, -(y0 + y1) / 2 / scale);
        if ((center >= 0) === (tl >= 0)) {
          segments.push(`M${round(pts[0])} ${round(pts[1])}L${round(pts[2])} ${round(pts[3])}`);
          segments.push(`M${round(pts[4])} ${round(pts[5])}L${round(pts[6])} ${round(pts[7])}`);
        } else {
          segments.push(`M${round(pts[2])} ${round(pts[3])}L${round(pts[4])} ${round(pts[5])}`);
          segments.push(`M${round(pts[6])} ${round(pts[7])}L${round(pts[0])} ${round(pts[1])}`);
        }
      }
    }
  }
  return segments.length ? [segments.join('')] : [];
}

/** Returns SVG path data in world-pixel coordinates. */
export function plotEquation(eq: Equation, opts: PlotOptions): string[] {
  return eq.kind === 'implicit' ? plotImplicit(eq, opts) : plotExplicit(eq, opts);
}
