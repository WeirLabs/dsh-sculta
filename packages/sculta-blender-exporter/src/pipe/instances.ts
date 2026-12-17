import type { Call, Value } from "./index.js";
import { type Budget, fail, isCall, isList } from "./limits.js";

export function instances(call: Call, source: string | undefined, budget: Budget) {
  const { proto: named } = call.kwargs;
  const proto = named ?? call.args[0];
  if (!isCall(proto)) fail(call, "unknown prototype", "REPLAY");
  const { name: requested, at: placement, rot: rotation, scale: sizing } = call.kwargs;
  const name = requested ?? (source?.replace(/^_+/, "") || "inst");
  if (typeof name !== "string" || !name) fail(call, "unknown instance name", "REPLAY");
  const at = placement ?? call.args[1];
  const points = isList(at) && isList(at[0]) ? at : [at];
  if (!points.length) fail(call, "missing instance points");
  budget.spend(call, (1 + name.length) * points.length);

  function vector(value: Value | undefined, i: number, scale = false): readonly number[] {
    const list = isList(value) && (isList(value[0]) || value.length !== 3);
    const item = list ? value[value.length === 1 ? 0 : i] : value;
    if (scale && typeof item === "number") return [item, item, item];
    if (!isList(item) || item.length !== 3 || !item.every((v) => typeof v === "number")) {
      return fail(call, "invalid instance transform", "REPLAY");
    }
    return item;
  }

  const copies = new Map<string, Call>();
  for (const [i, point] of points.entries()) {
    const key = points.length === 1 ? name : `${name}_${i}`;
    const rot = vector(rotation ?? call.args[2] ?? [0, 0, 0], i);
    const scale = vector(sizing ?? call.args[3] ?? 1, i, true);
    copies.set(key, { ...call, op: "inst", args: [proto], kwargs: { at: vector(point, i), rot, scale } });
  }
  return { name, copies };
}
