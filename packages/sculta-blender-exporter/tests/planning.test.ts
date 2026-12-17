import { loadSculta } from "sculta-3d";
import { expect, it } from "vitest";
import { planWithEngine, preview, requireConsent, withDeviations } from "../src/core.js";
import { analyze, BakeRequired, exportBlend, type Step } from "../src/index.js";

const engine = await loadSculta();
const version = "0.4.7";
const flange = "plate=box(4,2,0.4)|cut(cyl(0.5,1))";
const mixed = `${flange}\npin=cyl(0.3,0.7)\ncap=box(4,2,1)|inset(top,0.2,depth=0.1)`;
const plan = planWithEngine(engine, version, { source: mixed });
const history = (steps: readonly Step[]) => ({ schemaVersion: 1, engineVersion: version, steps }) as const;
it("separates input, evaluated geometry and the original operand", () => {
  const [part] = planWithEngine(engine, version, { source: flange }).parts;
  expect(part?.base.vertices).toHaveLength(8);
  expect(part?.base.faces.map((f) => f.length)).toEqual([4, 4, 4, 4, 4, 4]);
  expect(part?.reference.vertices).toHaveLength(72);
  const [mod] = part?.modifiers ?? [];
  if (!mod || !("tool" in mod)) throw new TypeError();
  expect(mod.tool.vertices).toHaveLength(64);
  expect(new Set(mod.tool.vertices.map((p) => p[2]))).toEqual(new Set([-0.5, 0.5]));
});
it("binds macro-expanded tools to the original scalar and step", () => {
  const source = history([
    { kind: "eval", code: 'units("mm")\nh=0.4\nx=1\nplate=box(4,2,h)' },
    {
      kind: "eval",
      code: "def bore(r=0.25)=cyl(r,1)\n_hole=bore()\nplate=plate|cut(_hole,at=[((2*i-1)*x,0,0) for i in range(2)])",
    },
    { kind: "eval", code: "_hole=cyl(0.25,2)\nx=3" },
  ]);
  const [part] = planWithEngine(engine, version, { source }).parts;
  expect(part?.origin).toMatchObject({ step: 2, line: 3 });
  expect(part?.modifiers.map((m) => ("tool" in m ? m.tool.vertices[0] : null))).toEqual([
    [-0.75, 0, -0.5],
    [1.25, 0, -0.5],
  ]);
});
it("keeps control and output placement on the correct sides of a cut", () => {
  const source =
    "a=box(4,2,1,z0=0)|move(2,0,0)|cut(cyl(0.2,3,at=(1,0,0)))|scale(1,2,1)|rot(0,0,90)|move(3,1,0)";
  const [p] = planWithEngine(engine, version, { source }).parts;
  expect(p?.transforms).toMatchObject([{ scale: [1, 2, 1] }, { rot: [0, 0, 90] }, { at: [3, 1, 0] }]);
  expect(p?.base.vertices[0]).toEqual([0, -1, 0]);
});
it("keeps a uniform scale after a live cut", () => {
  const source = `${flange}|scale(2)`;
  const [part] = planWithEngine(engine, version, { source }).parts;
  expect(part).toMatchObject({ modifiers: [{ op: "cut" }], transforms: [{ scale: [2, 2, 2] }] });
});
it("keeps an independent stack and world placement for every instance", () => {
  const source = `${flange}\ninst(plate,at=[(10,0,0),(20,0,0)],group="case/frame",name="bolt")`;
  const { parts } = planWithEngine(engine, version, { source });
  expect(new Set(parts.map((p) => p.id)).size).toBe(3);
  expect(parts.find((p) => p.name === "bolt_1")).toMatchObject({
    groups: ["case", "frame"],
    transforms: [{ at: [20, 0, 0] }],
    modifiers: [{ op: "cut" }],
  });
});
it.each([
  "array(1,(5,0,0))",
  "pattern_linear(1,(5,0,0))",
  "radial(1,3)",
  "radial(4,0)",
  "pattern_radial(4,-3)",
  "solidify(-.1)",
  "solidify(.1,offset=2)",
])("limits the loss to the affected part for %s", (operation) => {
  const source = `${flange}\nq=box(1,1,1)|${operation}`;
  const { parts } = preview(planWithEngine(engine, version, { source }));
  expect(parts).toMatchObject([
    { name: "plate", state: "editable", operations: ["cut"] },
    { name: "q", state: "needsBake", operations: [], loss: { op: operation.split("(")[0], line: 2 } },
  ]);
});
it("previews mixed results offline in an isolated worker", async () => {
  const output = await analyze({ source: mixed });
  expect(output.parts).toMatchObject([
    { name: "cap", state: "needsBake", loss: { op: "inset", line: 3 } },
    { name: "pin", state: "base" },
    { name: "plate", state: "editable", operations: ["cut"] },
  ]);
});
it("stops the worker on cancellation", async () => {
  const c = new AbortController();
  const task = analyze({ source: mixed }, c.signal);
  c.abort();
  await expect(task).rejects.toMatchObject({ name: "AbortError" });
});
it("rejects unavailable engine histories instead of using the current version", async () => {
  const source = { ...history([{ kind: "eval", code: flange }]), engineVersion: "0.4.6" };
  await expect(analyze({ source })).rejects.toMatchObject({ code: "VERSION" });
});
it("demands explicit consent before even looking for Blender", async () => {
  await expect(exportBlend({ source: mixed }, { blender: "absent" })).rejects.toBeInstanceOf(BakeRequired);
});
it("does not expand a prior allowance to later mismatches", () => {
  const [a] = plan.parts.filter((p) => p.loss);
  const [b] = plan.parts.filter((p) => p.modifiers.length);
  if (!a || !b) throw new TypeError();
  const changed = withDeviations(plan, [b.id], "blender-build");
  expect(() => requireConsent(changed, [a.id])).toThrow(BakeRequired);
  expect(
    preview(changed)
      .parts.filter((p) => p.state === "needsBake")
      .map((p) => p.name),
  ).toEqual(["cap", "plate"]);
});
it("rejects a stale geometry-mismatch key after a Blender change", () => {
  const single = planWithEngine(engine, version, { source: flange });
  const [p] = single.parts;
  if (!p) throw new TypeError();
  const old = withDeviations(single, [p.id], "old");
  const changed = withDeviations(single, [p.id], "new");
  expect(() =>
    requireConsent(
      changed,
      old.parts.map((p) => p.id),
    ),
  ).toThrow(expect.objectContaining({ code: "INPUT" }));
});
it("refuses to downgrade a base mesh verification failure", () => {
  const [base] = plan.parts.filter((p) => p.name === "pin");
  if (!base) throw new TypeError();
  expect(() => withDeviations(plan, [base.id], "build")).toThrow(expect.objectContaining({ code: "VERIFY" }));
});
it.each(["duplicate", "unrelated", "other scope", "unknown"] as const)("rejects %s IDs", (mode) => {
  const [cap] = plan.parts;
  if (!cap) throw new TypeError();
  const bad = {
    duplicate: [cap.id, cap.id],
    unrelated: plan.parts.map((p) => p.id),
    "other scope": planWithEngine(engine, version, { source: mixed, part: "cap" }).parts.map((p) => p.id),
    unknown: ["f".repeat(24)],
  };
  expect(() => requireConsent(plan, bad[mode])).toThrow(expect.objectContaining({ code: "INPUT" }));
});
