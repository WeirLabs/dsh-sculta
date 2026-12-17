import { loadSculta } from "sculta-3d";
import { expect, it } from "vitest";
import { BlendError, unreachable } from "../src/error.js";
import type { Step } from "../src/input.js";
import { evaluateHistory } from "../src/pipe/history.js";
import { interpret } from "../src/pipe/index.js";
import { references } from "../src/reference/index.js";

const engine = await loadSculta();
const undo = { kind: "tx", action: "undo" } as const;
const reset = { kind: "tx", action: "reset" } as const;
const checkpoint = { kind: "tx", action: "checkpoint", tag: "base" } as const;
const rollback = { kind: "tx", action: "rollback", tag: "base" } as const;
const pipe = (code: string): Step => ({ kind: "eval", code });

const history: readonly Step[] = [
  { kind: "eval", code: "h=1\nplate=box(4,2,h)", unit: "mm" },
  checkpoint,
  pipe('units("cm")\nh=.4\n_hole=cyl(.25,2)\nplate=plate|cut(_hole)'),
  undo,
  { kind: "eval", unit: "in", code: "h=.5\nplate=box(4,2,h)\ndrill=cyl(.25,1)\nplate=plate|cut(drill)" },
  pipe('del("drill")\n_hole=cyl(.5,2)'),
  rollback,
  undo,
  pipe("proof=box(h,1,1)"),
  pipe('del("plate")'),
  undo,
  reset,
  pipe("plate=box(7,3,2)"),
  pipe('checkpoint("fresh")\nplate=box(8,3,2)'),
  { kind: "tx", action: "rollback" },
  pipe("undo()"),
  pipe("width=8"),
  pipe("width=9"),
  pipe("width=9\nfeatures(plate)"),
  undo,
  pipe("proof=box(width,1,1)"),
  { kind: "eval", code: "features(proof)", unit: "ft" },
  undo,
  pipe('checkpoint(tag="backup")\nplate=box(3,1,2)'),
  pipe('units(unit="um")\ndel(name="proof")'),
  pipe('rollback(tag="backup")'),
  pipe("undo()\nwidth=5"),
  undo,
  pipe("restored=box(width,1,1)"),
];

it.each(history.map((_, i) => i + 1))(
  "matches engine members, units and operation shape at prefix %i",
  (count) => {
    const steps = history.slice(0, count);
    const input = structuredClone(steps);
    const session = engine.createSession();
    try {
      for (const step of steps) {
        switch (step.kind) {
          case "tx":
            session.tx(step.action, step.tag);
            break;
          case "eval": {
            const result = session.eval(step.code, { strict: true, ...(step.unit && { unit: step.unit }) });
            expect(result.ok && !result.boolean_approximate).toBe(true);
            break;
          }
          default:
            unreachable(step);
        }
      }
      const expected = session.inspect().parts;
      const { parts, unit } = evaluateHistory(steps);
      expect(steps).toEqual(input);
      expect([...parts.keys()].sort()).toEqual(Object.keys(expected).sort());
      for (const [name, info] of Object.entries(expected)) {
        expect(unit).toBe(session.features(name).unit);
        const graph = parts.get(name);
        if (name === "drill") expect(graph).toMatchObject({ op: "cyl", args: [0.25, 1] });
        else if (info.genus === 1) {
          const length = count === 3 ? 2 : 1;
          expect(graph).toMatchObject({
            op: "cut",
            args: [
              { op: "box", args: info.size },
              { op: "cyl", args: [0.25, length] },
            ],
          });
        } else expect(graph).toMatchObject({ op: "box", args: info.size });
      }
    } finally {
      session.free();
    }
  },
);

it("retains a prototype snapshot and expands exactly the official instance names", () => {
  const sources = [
    'p=box(1,1,1)|group("main")',
    'inst(proto=p,at=[(1,0,0),(2,0,0)],rot=[(0,0,20),(0,0,30)],scale=[(1,1,2),(2,1,1)],group="case/sub",name="bolt")',
    'p=box(3,2,1)\ninst(p,at=(1,2,3),scale=2,name="cap")',
    'group("other",["p"])',
  ];
  const session = engine.createSession();
  try {
    for (const code of sources) expect(session.eval(code, { strict: true }).ok).toBe(true);
    const reference = references(session.exportSceneBytes("glb"));
    const graph = interpret(sources.map(pipe));
    expect([...graph.keys()].sort()).toEqual(reference.parts.map((p) => p.name).sort());
    expect(graph.get("bolt_1")).toMatchObject({
      op: "inst",
      step: 2,
      args: [{ op: "group", args: [{ op: "box", args: [1, 1, 1] }, "main"] }],
      kwargs: { at: [2, 0, 0], rot: [0, 0, 30], scale: [2, 1, 1] },
    });
    expect(graph.get("cap")).toMatchObject({
      op: "inst",
      args: [{ op: "box", args: [3, 2, 1] }],
      kwargs: { at: [1, 2, 3], rot: [0, 0, 0], scale: [2, 2, 2] },
    });
  } finally {
    session.free();
  }
});

it("deletes and restores entire instance sets, including a local prototype", () => {
  const steps = [pipe("_pin=cyl(.3,.7)\ninst(_pin,at=[(1,0,0),(2,0,0)])"), pipe('del("pin")'), undo];
  const graph = interpret(steps);
  expect([...graph.keys()]).toEqual(["pin_0", "pin_1"]);
});

it.each([
  [pipe("_tool=box(1,1,1)"), pipe("plate=_tool")],
  [pipe("dims=[1,2,3]"), pipe("plate=box(1,1,1,at=dims)")],
  [pipe("h=1"), reset, pipe("plate=box(h,1,1)")],
  [pipe("plate=box(1,1,1)"), checkpoint, reset, rollback],
  [pipe("plate=box(1,1,1)"), reset, undo],
])("fails closed for an expired binding or transaction %#", (...steps: Step[]) => {
  expect(() => interpret(steps)).toThrowError(BlendError);
});
