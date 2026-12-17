import type { Call, Value } from "./index.js";
import { type Budget, fail, isCall, isList } from "./limits.js";

const unary = new Map<string, (x: number) => number>([
  ["sqrt", Math.sqrt],
  ["abs", Math.abs],
  ["floor", Math.floor],
  ["ceil", Math.ceil],
  ["round", (x) => Math.sign(x) * Math.round(Math.abs(x))],
  ["sin", Math.sin],
  ["cos", Math.cos],
  ["tan", Math.tan],
  ["asin", Math.asin],
  ["acos", Math.acos],
  ["atan", Math.atan],
  ["deg", (x) => (x * 180) / Math.PI],
  ["rad", (x) => (x * Math.PI) / 180],
]);
const binary = new Map<string, (x: number, y: number) => number>([
  ["+", (x, y) => x + y],
  ["-", (x, y) => x - y],
  ["*", (x, y) => x * y],
  ["/", (x, y) => x / y],
  ["//", (x, y) => Math.floor(x / y)],
  ["%", (x, y) => x - Math.floor(x / y) * y],
  ["atan2", Math.atan2],
  ["pow", Math.pow],
]);

export const opaqueNumbers = new Set(["opaque", "rand", "clearance", "section", "features", "facts"]);
export function compute(call: Call, budget: Budget): Value {
  const { op, args } = call;
  const [a, b, c] = args;
  const num = (v: Value | undefined) => (typeof v === "number" ? v : fail(call, "expected number"));
  const finite = (n: number) => (Number.isFinite(n) ? n : fail(call, "non-finite arithmetic"));
  // A geometry query can return a scalar, but we have no geometry here. Keep
  // the dependency opaque instead of inventing a number or an extra part.
  if (args.some((v) => isCall(v) && opaqueNumbers.has(v.op))) {
    const scalar = unary.has(op) || binary.has(op) || ["clamp", "min", "max", "sum", "len"].includes(op);
    return { ...call, op: scalar ? "opaque" : "unsupported" };
  }
  if (op === "+" && isList(a) && isList(b)) {
    budget.spend(call, a.length + b.length);
    return [...a, ...b];
  }
  if (op === "+" && (typeof a === "string" || typeof b === "string")) {
    if ((typeof a !== "string" && typeof a !== "number") || (typeof b !== "string" && typeof b !== "number"))
      fail(call, "invalid concatenation");
    budget.spend(call, String(a).length + String(b).length);
    return String(a) + String(b);
  }
  if ((op === "+" || op === "-") && args.length === 1) return op === "-" ? -num(a) : num(a);
  const one = unary.get(op);
  if (one) return finite(one(num(a)));
  const two = binary.get(op);
  if (two) return finite(two(num(a), num(b)));
  switch (op) {
    case "max":
    case "min":
      return args.map(num).reduce((x, y) => (op === "max" ? Math.max(x, y) : Math.min(x, y)), num(a));
    case "clamp":
      return Math.min(num(c), Math.max(num(b), num(a)));
    case "len":
      if (isList(a)) return a.length;
      if (typeof a !== "string") fail(call, "expected list or string");
      budget.spend(call, a.length);
      return Array.from(a).length;
    case "sum":
      if (!isList(a)) fail(call, "expected list");
      budget.spend(call, a.length);
      return finite(a.reduce<number>((sum, v) => sum + num(v), 0));
    case "range": {
      const start = b === undefined ? 0 : num(a);
      const stop = num(b ?? a);
      const stride = num(c ?? 1);
      if (!stride || args.length > 3 || ![start, stop, stride].every(Number.isSafeInteger))
        fail(call, "invalid range");
      const count = Math.max(0, Math.ceil((stop - start) / stride));
      if (count > 10000) fail(call, "range limit exceeded", "LIMIT");
      budget.spend(call, count);
      return Array.from({ length: count }, (_, i) => start + i * stride);
    }
    default:
      return call;
  }
}
