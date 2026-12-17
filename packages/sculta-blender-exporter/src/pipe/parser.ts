import { type Budget, fail, type Site } from "./limits.js";
import { identifier, tokenize } from "./tokens.js";

type Param = { readonly name: string; readonly fallback: Expr | undefined };
export type Macro = { readonly params: readonly Param[]; readonly body: Expr };
export type Statement =
  | { readonly kind: "define"; readonly name: string; readonly macro: Macro }
  | { readonly kind: "evaluate"; readonly name: string | undefined; readonly expr: Expr };
export type Expr = Site &
  (
    | { readonly kind: "literal"; readonly value: number | string }
    | { readonly kind: "ref"; readonly name: string }
    | { readonly kind: "list"; readonly items: readonly Expr[] }
    | {
        readonly kind: "each";
        readonly names: readonly string[];
        readonly iterable: Expr;
        readonly body: Expr;
      }
    | {
        readonly kind: "call";
        readonly op: string;
        readonly args: readonly Expr[];
        readonly kwargs: ReadonlyMap<string, Expr>;
      }
  );

const power = new Map([
  ["|", 1],
  ["+", 2],
  ["-", 2],
  ["*", 3],
  ["/", 3],
  ["//", 3],
  ["%", 3],
]);

export function* parse(code: string, step: number, budget: Budget): Generator<Statement> {
  const tokens = tokenize(code, step, budget);
  let index = 0;
  const end = { step, line: tokens.at(-1)?.line ?? 1, text: "" };
  const peek = () => tokens[index] ?? end;
  function take(text: string) {
    if (peek().text !== text) return false;
    index++;
    return true;
  }
  function expect(text: string) {
    if (!take(text)) fail(peek(), `expected ${text}`);
  }
  function name() {
    const token = peek();
    if (!identifier.test(token.text)) fail(token, "expected name");
    index++;
    return token.text;
  }
  function assignment() {
    if (tokens[index + 1]?.text !== "=") return undefined;
    const key = name();
    expect("=");
    return key;
  }
  function call(depth: number, left?: Expr): Expr {
    const { line } = peek();
    const op = name();
    if (["load", "import", "load_scene", "load_solid"].includes(op))
      fail({ step, line }, "external resource");
    expect("(");
    const args: Expr[] = left ? [left] : [];
    const kwargs = new Map<string, Expr>();
    while (!take(")")) {
      const key = assignment();
      const value = expression(depth + 1);
      if (key === undefined) args.push(value);
      else if (kwargs.has(key)) fail(value, "duplicate argument");
      else kwargs.set(key, value);
      if (peek().text !== ")") expect(",");
    }
    return { kind: "call", step, line, op, args, kwargs };
  }
  function sequence(depth: number): Expr {
    const { line } = peek();
    const close = take("(") ? ")" : "]";
    if (close === "]") expect("[");
    const items: Expr[] = [];
    while (!take(close)) {
      const body = expression(depth + 1);
      if (!items.length && close === ")" && take(")")) return body;
      if (!items.length && close === "]" && take("for")) {
        const tuple = take("(");
        const names = [name()];
        while (take(",") && peek().text !== ")") names.push(name());
        if (tuple) expect(")");
        expect("in");
        const iterable = expression(depth + 1);
        expect("]");
        return { kind: "each", step, line, body, names, iterable };
      }
      items.push(body);
      if (peek().text !== close) expect(",");
    }
    return { kind: "list", step, line, items };
  }
  function atom(depth: number): Expr {
    const { line, text } = peek();
    if (take("-") || take("+")) {
      const arg = expression(depth + 1, 4);
      return { kind: "call", op: text, step, line, args: [arg], kwargs: new Map() };
    }
    if (text === "(" || text === "[") return sequence(depth);
    if (identifier.test(text)) {
      if (tokens[index + 1]?.text === "(") return call(depth);
      return { kind: "ref", step, line, name: name() };
    }
    if (!/^[.\d"']/.test(text)) fail(peek(), "expected expression");
    index++;
    const value = /^["']/.test(text) ? text.slice(1, -1) : Number(text);
    if (typeof value === "number" && !Number.isFinite(value)) fail({ step, line }, "invalid number");
    return { kind: "literal", step, line, value };
  }
  function expression(depth: number, min = 1): Expr {
    budget.depth(peek(), depth);
    let left = atom(depth);
    while (true) {
      const { line, text } = peek();
      const rank = power.get(text);
      if (!rank || rank < min) return left;
      index++;
      if (text === "|") left = call(depth, left);
      else {
        const right = expression(depth + 1, rank + 1);
        left = { kind: "call", op: text, step, line, args: [left, right], kwargs: new Map() };
      }
    }
  }
  while (index < tokens.length) {
    if (take(";") || take("\n")) continue;
    if (take("def")) {
      const key = name();
      expect("(");
      const params: Param[] = [];
      while (!take(")")) {
        params.push({ name: name(), fallback: take("=") ? expression(0) : undefined });
        if (peek().text !== ")") expect(",");
      }
      expect("=");
      yield { kind: "define", name: key, macro: { params, body: expression(0) } };
    } else {
      yield { kind: "evaluate", name: assignment(), expr: expression(0) };
    }
    if (index < tokens.length && !take(";") && !take("\n")) fail(peek(), "expected statement boundary");
  }
}
