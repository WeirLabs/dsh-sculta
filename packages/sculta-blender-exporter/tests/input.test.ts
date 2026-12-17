import { expect, it } from "vitest";
import { parseRequest } from "../src/input.js";
import { analysisSchema, planSchema, reportSchema } from "../src/plan.js";

const source = {
  schemaVersion: 1,
  engineVersion: "0.4.7",
  steps: [
    { kind: "eval", code: 'plate=box(4,2,1) # load("unused")', unit: "mm" },
    { kind: "tx", action: "checkpoint", tag: "v1" },
  ],
};
it("accepts versioned histories without changing units or target", () => {
  const target = { source, part: "plate" };
  expect(parseRequest(JSON.parse(JSON.stringify(target)))).toEqual(target);
});
it.each([
  { source, blender: "path" },
  { source, part: "" },
  { source: { ...source, schemaVersion: 2 } },
  { source: { ...source, script: "path" } },
  { source: { ...source, allowBake: ["a"] } },
  { source: { ...source, steps: [{ kind: "tx", action: "undo", tag: "x" }] } },
  { source: { ...source, steps: [{ kind: "tx", action: "rollback", tag: " " }] } },
  { source: { ...source, steps: [{ kind: "eval", code: "a=box(1,2,3)", path: "other" }] } },
  { source: new Uint8Array([103, 108, 84, 70]) },
  { source: 'a=load("asset.obj")' },
  { source: "x".repeat(65537) },
])("rejects invalid or privileged input %#", (request) => {
  expect(() => parseRequest(request)).toThrow(expect.objectContaining({ code: "INPUT" }));
});
const info = { schemaVersion: 1, fingerprint: "a".repeat(64), unit: "m", engineVersion: "0.4.7" };
const member = { name: "plate", id: "1".repeat(24) };
const mesh = {
  vertices: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ],
  faces: [[0, 1, 2]],
};
const valid = {
  ...member,
  groups: [],
  base: mesh,
  reference: mesh,
  color: [1, 1, 1, 1],
  modifiers: [],
  transforms: [],
};
it("keeps expected analysis distinct from validated output", () => {
  const analysis = {
    ...info,
    parts: [
      {
        ...member,
        state: "needsBake",
        operations: [],
        loss: { op: "inset", step: 1, line: 1, reason: "topology" },
      },
    ],
  };
  const parsed = analysisSchema.parse(analysis);
  expect(reportSchema.safeParse({ ...parsed, blenderVersion: "4.5.18" }).success).toBe(false);
});
it("can pass a mesh through the plan boundary", () => {
  const plan = { ...info, parts: [valid] };
  expect(planSchema.parse(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
});
it.each([
  { path: "x" },
  { base: { ...mesh, faces: [[0, 1, 3]] } },
  { color: [1, 1, NaN, 1] },
  { modifiers: [{ op: "script" }] },
  { modifiers: [{ op: "array", count: 300, step: [0, 0, 1] }] },
])("rejects invalid geometry or capabilities %#", (partial) => {
  expect(planSchema.safeParse({ ...info, parts: [{ ...valid, ...partial }] }).success).toBe(false);
});
