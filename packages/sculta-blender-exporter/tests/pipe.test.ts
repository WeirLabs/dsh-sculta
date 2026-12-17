import { loadSculta } from "sculta-3d";
import { expect, it } from "vitest";
import { BlendError } from "../src/error.js";
import type { Step } from "../src/input.js";
import { interpret } from "../src/pipe/index.js";

const engine = await loadSculta();

function compare(...sources: readonly string[]) {
  const session = engine.createSession();
  try {
    const steps = sources.map((code): Step => {
      const result = session.eval(code, { strict: true });
      expect(result.ok && !result.boolean_approximate).toBe(true);
      return { kind: "eval", code };
    });
    const { parts } = session.inspect();
    const graph = interpret(steps);
    expect([...graph.keys()].sort()).toEqual(Object.keys(parts).sort());
    return { graph, parts };
  } finally {
    session.free();
  }
}

it.each([
  "[(-1,0,0),(1,0,0)]",
  "[(-1,0,0)] + [(1,0,0)]",
  "[((2*i-1)*d,0,0) for i in range(2)]",
  "[(i,j,0) for (i,j) in [(-1,0),(1,0)]]",
])("keeps both holes, the source sites and the original local tool for %s", (points) => {
  const base = "h=.4; r=.25; d=1\nplate=box(4,2,h)";
  const cut = [
    "# ignored = box(0,0,0)",
    "def bore(rad=r,height=4*rad)=cyl(rad,height)",
    "_hole=bore()",
    "plate=plate # | misleading()",
    `  | cut(_hole,at=${points})`,
    '  | mat("# | fake=box(1,2,3)")',
    "features(plate)",
  ].join("\r\n");
  const {
    graph,
    parts: { plate },
  } = compare(base, cut, "_hole=cyl(.25,2)");
  expect(plate?.genus).toBe(2);
  expect(graph.get("plate")).toMatchObject({
    op: "mat",
    step: 2,
    line: 6,
    args: [
      {
        op: "cut",
        step: 2,
        line: 5,
        kwargs: {
          at: [
            [-1, 0, 0],
            [1, 0, 0],
          ],
        },
        args: [
          { op: "box", step: 1, line: 2, args: plate?.size },
          { op: "cyl", step: 2, line: 2, args: [0.25, 1] },
        ],
      },
      "# | fake=box(1,2,3)",
    ],
  });
});

it("binds macro defaults and named overrides in the caller's evaluation", () => {
  const source = "w=1\ndef block(a=w,b=a*2)=box(a,b,w)\nw=3\np=block()\nq=block(b=5)";
  const { graph, parts } = compare(source);
  for (const key of ["p", "q"]) expect(graph.get(key)?.args).toEqual(parts[key]?.size);
});

it.each([
  "sin(pi/2),5+(-3%2),5+(-3//2)",
  "max(1,2,3),sum([i for i in range(5,0,-2)]),abs(round(-1.5))",
  "sqrt(4)+2*3, len('中文'), 4e-1",
])("matches strict engine arithmetic for %s", (expr) => {
  const {
    graph,
    parts: { result },
  } = compare(`box(${expr})`);
  expect(graph.get("result")?.args).toEqual(result?.size);
});

it("preserves selectors, names, variants and cross-part snapshots", () => {
  const source = [
    "p=box(sx=4,sy=2,sz=1) | bevel(vertical,.1,segs=3)",
    "q=cyl(.3,1,axis=x)",
    "variant=box(1,1,1) | inset(top,.05)",
    "cutout=cut(box(4,2,.4),cyl(.5,1))",
    "section(cutout,0)",
  ].join("\n");
  const { graph } = compare(source);
  expect(graph.get("p")).toMatchObject({
    op: "bevel",
    args: [{ kwargs: { sx: 4, sy: 2, sz: 1 } }, "vertical", 0.1],
    kwargs: { segs: 3 },
  });
  expect(graph.get("q")?.kwargs).toEqual({ axis: "x" });
  expect(graph.get("variant")).toMatchObject({ op: "inset", line: 3, args: [{ op: "box" }, "top", 0.05] });
  expect(graph.get("cutout")).toMatchObject({ op: "cut", args: [{ op: "box" }, { op: "cyl" }] });
});

it("confines a geometry-derived scalar to the part using it", () => {
  const { graph } = compare("p=box(1,1,1)\nq=box(1,1,1,at=(4,0,0))\nd=clearance(p,q)", "r=box(d,1,1)");
  expect(graph.get("r")?.op).toBe("unsupported");
  expect(graph.get("p")?.op).toBe("box");
});

it.each([
  "def f(a=1)=f(a)\np=f()",
  "_l=[i for i in range(1000000000)]",
  "_l=[[j for j in range(1000)] for i in range(1000)]",
  `p=box(${"(".repeat(400)}1${")".repeat(400)},2,3)`,
  `p=box(1,1,1)\n${"p=add(p,p)\n".repeat(25)}`,
  `_s='abc'\n${"_s=_s+_s\n".repeat(25)}`,
])("terminates recursive and over-budget expansions %#", (code) => {
  expect(() => interpret([{ kind: "eval", code }])).toThrowError(expect.objectContaining({ code: "LIMIT" }));
});

it.each([
  "p=box(1/0,1,1)",
  "p=box(1e999,1,1)",
  "p=box(1,1,1",
  "p=load('input.obj')",
  "del('missing')",
  "p=globalThis.process.exit(1)",
  "_l=[i for i in range(0,1,0)]",
])("rejects invalid or external input %#", (code) => {
  expect(() => interpret([{ kind: "eval", code }])).toThrowError(BlendError);
});
