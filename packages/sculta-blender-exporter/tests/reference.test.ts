import { loadSculta } from "sculta-3d";
import { expect, it, vi } from "vitest";
import type { Step } from "../src/input.js";
import { type Reference, replay } from "../src/reference/index.js";

const engine = await loadSculta();
function bounds(ref: Reference) {
  return ([0, 1, 2] as const).map((axis) => {
    const values = ref.mesh.vertices.map((v) => v[axis]);
    return [Math.min(...values), Math.max(...values)].map((v) => Number(v.toFixed(5)));
  });
}
it.each(["mm", "m", "cm", "um", "in", "ft"] as const)(
  "restores Z-up world coordinates in %s and welds box seams",
  (unit) => {
    const code = 'plate=box(40,30,5,z0=0) | move(2,3,4) | pivot("center")';
    const result = replay(engine, [{ kind: "eval", code, unit }]);
    expect(result).toMatchObject({ unit, version: "0.4.7", parts: [{ name: "plate", volume: 6000 }] });
    expect(result.parts.map(bounds)).toEqual([
      [
        [-18, 22],
        [-12, 18],
        [4, 9],
      ],
    ]);
    expect(result.parts[0]?.mesh.vertices).toHaveLength(8);
    expect(result.parts[0]?.mesh.faces).toHaveLength(12);
  },
);
const assembly = `a=box(1,2,3) | group("one/sub")
b=box(1,2,3) | group("two/sub")
inst(a,at=[(10,20,30),(20,0,0)],group="two/sub",name="pin")`;
it("keeps distinct nodes and full paths even when four nodes share a mesh", () => {
  const { parts } = replay(engine, [{ kind: "eval", code: assembly, unit: "mm" }]);
  expect(new Set(parts.map((v) => v.node))).toHaveLength(4);
  expect(Object.fromEntries(parts.map((v) => [v.name, v.groups]))).toEqual({
    a: ["one", "sub"],
    b: ["two", "sub"],
    pin_0: ["two", "sub"],
    pin_1: ["two", "sub"],
  });
  expect(parts.filter((v) => v.name === "pin_0").map(bounds)).toEqual([
    [
      [9.5, 10.5],
      [19, 21],
      [28.5, 31.5],
    ],
  ]);
});
it("retains a named part path without siblings or instances", () => {
  const result = replay(engine, [{ kind: "eval", code: assembly }], "b");
  expect(result.parts).toMatchObject([{ name: "b", groups: ["two", "sub"], volume: 6 }]);
});
it("applies nonuniform scale before rotation and translation in an instance-only scene", () => {
  const code = '_a=box(1,2,3)\ninst(_a,at=[(10,20,30)],rot=[(0,0,90)],scale=(2,3,4),name="pin.a")';
  const { parts } = replay(engine, [{ kind: "eval", code, unit: "mm" }]);
  expect(parts.map((v) => v.name)).toEqual(["pin.a"]);
  expect(parts.map(bounds)).toEqual([
    [
      [7, 13],
      [19, 21],
      [24, 36],
    ],
  ]);
});
it("keeps the material linear color and alpha from the official GLB", () => {
  const code = 'plate=box(1,2,3) | mat("paint",color=(0.5,0,1,0.75))';
  const { parts } = replay(engine, [{ kind: "eval", code }]);
  expect(parts[0]?.color).toEqual([expect.closeTo(0.21404, 5), 0, 1, 0.75]);
});
it("undo after rollback restores the cut geometry and its unit", () => {
  const steps: readonly Step[] = [
    { kind: "eval", code: "plate=box(4,2,0.4)", unit: "mm" },
    { kind: "tx", action: "checkpoint", tag: "before" },
    { kind: "eval", code: "plate=plate | cut(cyl(0.5,1))", unit: "cm" },
    { kind: "tx", action: "rollback", tag: "before" },
    { kind: "tx", action: "undo" },
  ];
  const result = replay(engine, steps);
  expect(result).toMatchObject({ unit: "cm", parts: [{ volume: expect.closeTo(2.88785548, 6) }] });
  expect(result.parts[0]?.mesh.vertices).toHaveLength(72);
});
it.each(["pin_0", "missing", "constructor"])("never widens scope for %s", (part) => {
  expect(() => replay(engine, [{ kind: "eval", code: assembly }], part)).toThrow(
    expect.objectContaining({ code: "SCOPE" }),
  );
});
it.each(["x=1", "a=box(1,2,3) | cut(box(1,2,3))", 'a=load("private.glb")'])(
  "rejects an invalid or empty strict replay: %s",
  (code) => {
    expect(() => replay(engine, [{ kind: "eval", code }])).toThrow(
      expect.objectContaining({ code: "REPLAY" }),
    );
  },
);
it("does not keep the previous revision on a failed rollback", () => {
  const steps: readonly Step[] = [
    { kind: "eval", code: assembly },
    { kind: "tx", action: "rollback", tag: "missing" },
  ];
  expect(() => replay(engine, steps)).toThrow(expect.objectContaining({ code: "REPLAY" }));
});
it("rejects even an otherwise successful evaluation flagged approximate and frees its session", () => {
  const session = engine.createSession();
  const evaluate = session.eval.bind(session);
  vi.spyOn(session, "eval").mockImplementation((code, options) => ({
    ...evaluate(code, options),
    boolean_approximate: true,
  }));
  const free = vi.spyOn(session, "free");
  using factory = vi.spyOn(engine, "createSession").mockReturnValueOnce(session);
  expect(() => replay(engine, [{ kind: "eval", code: assembly }])).toThrow(
    expect.objectContaining({ code: "REPLAY" }),
  );
  expect(factory).toHaveBeenCalledOnce();
  expect(free).toHaveBeenCalledOnce();
});
