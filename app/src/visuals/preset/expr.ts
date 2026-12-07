// The small calculator of visual presets: an expression such as "0.5 + sin(time*2)*vu" is
// read once (parsed into a tree of closures) and then run every frame against a scope of
// named numbers. It can only calculate: numbers, the names it is given, arithmetic,
// comparisons and a fixed list of math functions. No strings, no loops, no assignment, no
// access to anything outside the scope, and it never uses eval.

export type Scope = Record<string, number>;
export type Fn = (s: Scope) => number;

export class ExprError extends Error {
  constructor(message: string, public expr: string, public pos: number) {
    super(`${message} (at ${pos + 1} in "${expr}")`);
  }
}

const FUNCS: Record<string, { n: number | [number, number]; f: (...a: number[]) => number }> = {
  sin: { n: 1, f: Math.sin },
  cos: { n: 1, f: Math.cos },
  tan: { n: 1, f: Math.tan },
  asin: { n: 1, f: Math.asin },
  acos: { n: 1, f: Math.acos },
  atan: { n: 1, f: Math.atan },
  atan2: { n: 2, f: Math.atan2 },
  sqrt: { n: 1, f: Math.sqrt },
  cbrt: { n: 1, f: Math.cbrt },
  abs: { n: 1, f: Math.abs },
  floor: { n: 1, f: Math.floor },
  ceil: { n: 1, f: Math.ceil },
  round: { n: 1, f: Math.round },
  sign: { n: 1, f: Math.sign },
  exp: { n: 1, f: Math.exp },
  log: { n: 1, f: Math.log },
  pow: { n: 2, f: Math.pow },
  min: { n: [2, 8], f: Math.min },
  max: { n: [2, 8], f: Math.max },
  /** remainder that is never negative: mod(-1, 4) = 3 */
  mod: { n: 2, f: (a, b) => (b === 0 ? 0 : ((a % b) + b) % b) },
  fract: { n: 1, f: (a) => a - Math.floor(a) },
  clamp: { n: 3, f: (a, lo, hi) => Math.min(hi, Math.max(lo, a)) },
  mix: { n: 3, f: (a, b, t) => a + (b - a) * t },
  step: { n: 2, f: (edge, a) => (a < edge ? 0 : 1) },
  /** a random number 0..1 (a new one every time it is worked out) */
  rand: { n: 0, f: () => Math.random() },
  smoothstep: { n: 3, f: (e0, e1, a) => { const t = Math.min(1, Math.max(0, (a - e0) / (e1 - e0 || 1))); return t * t * (3 - 2 * t); } },
};

const CONSTS: Record<string, number> = { pi: Math.PI, tau: Math.PI * 2 };

// (own names only: "constructor" or "__proto__" must not find something on Object.prototype)
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export const FUNCTION_NAMES = [...Object.keys(FUNCS), "if"];

type Tok = { t: "num" | "id" | "op"; v: string; p: number };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
    if (num) { out.push({ t: "num", v: num[0], p: i }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) { out.push({ t: "id", v: id[0], p: i }); i += id[0].length; continue; }
    const op = /^(<=|>=|==|!=|&&|\|\||[-+*/%()<>!,?:])/.exec(src.slice(i));
    if (op) { out.push({ t: "op", v: op[0], p: i }); i += op[0].length; continue; }
    throw new ExprError(`unexpected "${c}"`, src, i);
  }
  return out;
}

/**
 * Compiles `src` into a function of a scope. `names` lists the names the expression may use
 * (anything else is an error when it is read, not when it runs). A plain number is accepted
 * too and becomes a constant.
 */
export function compile(src: string | number, names: Iterable<string>): Fn {
  if (typeof src === "number") {
    if (!Number.isFinite(src)) throw new ExprError("not a finite number", String(src), 0);
    return () => src;
  }
  if (typeof src !== "string") throw new ExprError("expected a number or an expression", String(src), 0);
  if (src.length > 1000) throw new ExprError("expression too long (over 1000 characters)", src.slice(0, 40) + "…", 0);
  const allowed = new Set(names);
  const toks = tokenize(src);
  let k = 0;
  let depth = 0;
  const peek = () => toks[k];
  const end = () => (toks.length ? toks[toks.length - 1].p + toks[toks.length - 1].v.length : 0);
  const fail = (msg: string, t?: Tok): never => { throw new ExprError(msg, src, t ? t.p : end()); };
  const eat = (v: string) => {
    const t = peek();
    if (!t || t.v !== v || t.t !== "op") fail(`expected "${v}"`, t);
    k++;
  };

  // precedence climbing: ?: < || < && < comparison < + - < * / % < unary
  const ternary = (): Fn => {
    const c = or();
    if (peek()?.v === "?") {
      k++;
      const a = ternary();
      eat(":");
      const b = ternary();
      return (s) => (c(s) ? a(s) : b(s));
    }
    return c;
  };
  const or = (): Fn => {
    let a = and();
    while (peek()?.v === "||") { k++; const l = a, r = and(); a = (s) => (l(s) || r(s) ? 1 : 0); }
    return a;
  };
  const and = (): Fn => {
    let a = cmp();
    while (peek()?.v === "&&") { k++; const l = a, r = cmp(); a = (s) => (l(s) && r(s) ? 1 : 0); }
    return a;
  };
  const cmp = (): Fn => {
    let a = add();
    for (;;) {
      const op = peek()?.v;
      if (op !== "<" && op !== ">" && op !== "<=" && op !== ">=" && op !== "==" && op !== "!=") return a;
      k++;
      const l = a, r = add();
      a =
        op === "<" ? (s) => (l(s) < r(s) ? 1 : 0)
        : op === ">" ? (s) => (l(s) > r(s) ? 1 : 0)
        : op === "<=" ? (s) => (l(s) <= r(s) ? 1 : 0)
        : op === ">=" ? (s) => (l(s) >= r(s) ? 1 : 0)
        : op === "==" ? (s) => (l(s) === r(s) ? 1 : 0)
        : (s) => (l(s) !== r(s) ? 1 : 0);
    }
  };
  const add = (): Fn => {
    let a = mul();
    for (;;) {
      const op = peek()?.v;
      if (op !== "+" && op !== "-") return a;
      k++;
      const l = a, r = mul();
      a = op === "+" ? (s) => l(s) + r(s) : (s) => l(s) - r(s);
    }
  };
  const mul = (): Fn => {
    let a = unary();
    for (;;) {
      const op = peek()?.v;
      if (op !== "*" && op !== "/" && op !== "%") return a;
      k++;
      const l = a, r = unary();
      a = op === "*" ? (s) => l(s) * r(s) : op === "/" ? (s) => { const d = r(s); return d === 0 ? 0 : l(s) / d; } : (s) => { const d = r(s); return d === 0 ? 0 : l(s) % d; };
    }
  };
  const unary = (): Fn => {
    const op = peek()?.v;
    if (peek()?.t === "op" && (op === "-" || op === "+" || op === "!")) {
      k++;
      const a = unary();
      return op === "-" ? (s) => -a(s) : op === "!" ? (s) => (a(s) ? 0 : 1) : a;
    }
    return atom();
  };
  const atom = (): Fn => {
    const t = peek();
    if (!t) return fail("unexpected end");
    if (t.t === "num") {
      k++;
      const v = Number(t.v);
      return () => v;
    }
    if (t.t === "op" && t.v === "(") {
      if (++depth > 64) fail("too deeply nested", t);
      k++;
      const a = ternary();
      eat(")");
      depth--;
      return a;
    }
    if (t.t === "id") {
      k++;
      if (peek()?.v === "(") {
        k++;
        const args: Fn[] = [];
        if (peek()?.v !== ")") {
          for (;;) {
            args.push(ternary());
            if (peek()?.v === ",") { k++; continue; }
            break;
          }
        }
        eat(")");
        if (t.v === "if") {
          if (args.length !== 3) fail("if needs 3 values: if(condition, then, else)", t);
          const [c, a, b] = args;
          return (s) => (c(s) ? a(s) : b(s));
        }
        const fn = has(FUNCS, t.v) ? FUNCS[t.v] : undefined;
        if (!fn) fail(`unknown function "${t.v}"`, t);
        const [lo, hi] = typeof fn!.n === "number" ? [fn!.n, fn!.n] : fn!.n;
        if (args.length < lo || args.length > hi) fail(hi === 0 ? `${t.v} takes no values: ${t.v}()` : `${t.v} needs ${lo === hi ? lo : `${lo} to ${hi}`} value${hi > 1 ? "s" : ""}`, t);
        const f = fn!.f;
        if (args.length === 0) return () => f();
        if (args.length === 1) { const [a] = args; return (s) => f(a(s)); }
        if (args.length === 2) { const [a, b] = args; return (s) => f(a(s), b(s)); }
        if (args.length === 3) { const [a, b, c] = args; return (s) => f(a(s), b(s), c(s)); }
        return (s) => f(...args.map((a) => a(s)));
      }
      if (has(CONSTS, t.v)) { const v = CONSTS[t.v]; return () => v; }
      if (!allowed.has(t.v)) fail(`unknown name "${t.v}"`, t);
      const name = t.v;
      return (s) => (has(s, name) ? s[name] : 0);
    }
    return fail(`unexpected "${t.v}"`, t);
  };

  if (!toks.length) fail("empty expression");
  const fn = ternary();
  if (k < toks.length) fail(`unexpected "${toks[k].v}"`, toks[k]);
  // a result that is not a finite number (0/0 was already 0) counts as 0, so one bad value
  // cannot poison a whole frame
  return (s) => { const v = fn(s); return Number.isFinite(v) ? v : 0; };
}
