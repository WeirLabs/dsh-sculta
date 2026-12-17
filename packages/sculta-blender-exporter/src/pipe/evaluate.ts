import { unreachable } from "../error.js";
import { compute } from "./arithmetic.js";
import type { Value } from "./index.js";
import { type Budget, fail, isList } from "./limits.js";
import type { Expr, Macro } from "./parser.js";

const symbols = new Set([
  "x",
  "y",
  "z",
  "vertical",
  "top_rim",
  "bottom_rim",
  "outer_rim",
  "sharp",
  "seam",
  "all",
  "top",
  "bottom",
  "sides",
  "left",
  "right",
  "front",
  "back",
  "min",
  "max",
  "center",
  "side",
]);

type Scope = ReadonlyMap<string, Value>;

export class Evaluator {
  readonly macros = new Map<string, Macro>();
  readonly locals = new Map<string, Value>();
  private readonly active = new Set<string>();

  constructor(
    private readonly budget: Budget,
    private readonly lookup: (name: string) => Value | undefined,
  ) {}

  value(expr: Expr, scope: Scope = new Map(), depth = 0): Value {
    const budget = this.budget;
    budget.spend(expr);
    budget.depth(expr, depth);
    const evaluate = (child: Expr) => this.value(child, scope, depth + 1);
    switch (expr.kind) {
      case "literal":
        return expr.value;
      case "ref": {
        const name = expr.name;
        const value = scope.get(name) ?? this.locals.get(name) ?? this.lookup(name);
        if (value !== undefined) return value;
        if (name === "pi" || name === "PI") return Math.PI;
        if (name === "true" || name === "True") return true;
        if (name === "false" || name === "False") return false;
        if (symbols.has(name)) return name;
        return fail(expr, "unbound identifier", "REPLAY");
      }
      case "list":
        return expr.items.map(evaluate);
      case "each": {
        const values = evaluate(expr.iterable);
        if (!isList(values)) fail(expr, "expected bounded iterable");
        budget.spend(expr, scope.size + values.length * expr.names.length);
        const inner = new Map(scope);
        return values.map((item) => {
          const items = expr.names.length === 1 ? [item] : item;
          if (!isList(items) || items.length !== expr.names.length) fail(expr, "tuple arity mismatch");
          for (const [i, name] of expr.names.entries())
            inner.set(name, items[i] ?? fail(expr, "missing value"));
          return this.value(expr.body, inner, depth + 1);
        });
      }
      case "call": {
        const { step, line, op } = expr;
        const args = expr.args.map(evaluate);
        const kwargs = new Map<string, Value>();
        for (const [key, value] of expr.kwargs) kwargs.set(key, evaluate(value));
        const macro = this.macros.get(op);
        if (!macro) return compute({ step, line, op, args, kwargs: Object.fromEntries(kwargs) }, budget);
        if (this.active.has(op)) fail(expr, "recursive macro", "LIMIT");
        this.active.add(op);
        budget.spend(expr, scope.size + macro.params.length);
        const inner = new Map(scope);
        if (args.length > macro.params.length) fail(expr, "extra macro argument");
        for (const [i, { name, fallback }] of macro.params.entries()) {
          const value = args[i] ?? kwargs.get(name) ?? (fallback && this.value(fallback, inner, depth + 1));
          if (value === undefined) fail(expr, "missing macro argument");
          if (args[i] === undefined) kwargs.delete(name);
          inner.set(name, value);
        }
        if (kwargs.size) fail(expr, "unknown macro argument");
        const result = this.value(macro.body, inner, depth + 1);
        this.active.delete(op);
        return result;
      }
      default:
        return unreachable(expr);
    }
  }
}
