import { expect, it } from "vitest";
import { arrive, type Frame, forRequest, inspectPart, isHidden } from "../src/client/inspection.js";
import { defaults } from "../src/client/selection.js";

const frame: Frame = {
  modelId: "one",
  history: false,
  revision: 1,
  unit: "mm",
  names: new Map(["case", "A", "B", "C"].map((name) => [name, name])),
  groups: new Set(["case"]),
  ambiguous: new Set(),
  ancestors: new Map([["A", ["case"]]]),
  statistics: new Map([["A", { name: "A", faces: 6 }]]),
};
const initial = arrive(undefined, frame, { ...defaults, hidden: new Set(["C"]) });
const selected = { frame, options: inspectPart(initial, { kind: "select", name: "A" }) };
const isolated = { frame, options: inspectPart(selected, { kind: "isolate" }) };

it("leaves manual visibility untouched on entering isolation", () => {
  const view = inspectPart(selected, { kind: "isolate" });
  expect(view).toMatchObject({ active: "A", isolated: true, hidden: new Set(["C"]) });
});

it("transfers isolation to a manually visible part selected via the list", () => {
  const view = inspectPart(isolated, { kind: "select", name: "B" });
  expect(view).toMatchObject({ active: "B", isolated: true, hidden: new Set(["C"]) });
});

it.each(["case", "C", "unknown"])("doesn't select a group, manually hidden or missing target %s", (name) => {
  expect(inspectPart(isolated, { kind: "select", name })).toEqual(isolated.options);
});

it.each([
  ["isolate", "A", ["C"]],
  ["clear", undefined, ["C"]],
  ["restore", "A", []],
] as const)("exits isolation with the right visibility and selection for %s", (kind, active, hidden) => {
  const view = inspectPart(isolated, { kind });
  expect(view).toMatchObject({ active, isolated: false, hidden: new Set(hidden) });
});

it.each(["case", "A", "B"])("exits isolation on hiding %s and clears only a hidden selection", (name) => {
  const view = inspectPart(isolated, { kind: "toggle", name });
  expect(view).toMatchObject({
    active: name === "B" ? "A" : undefined,
    isolated: false,
    hidden: new Set(["C", name]),
  });
});

it("unhides both the focused target and its group, not unrelated parts", () => {
  const hidden = arrive(undefined, frame, { ...defaults, hidden: new Set(["case", "A", "C"]) });
  const view = inspectPart(hidden, { kind: "focus", name: "A" });
  expect(view.active).toBe("A");
  expect(isHidden(frame, view, "A")).toBe(false);
  expect(isHidden(frame, view, "C")).toBe(true);
});

it("keeps a surviving selection with new diagnostics but drops isolation on refresh", () => {
  const next = arrive(
    isolated,
    {
      ...frame,
      revision: 2,
      names: new Map(frame.names).set("D", "D"),
      statistics: new Map([["A", { name: "A", faces: 34 }]]),
    },
    defaults,
  );
  expect(next.frame.statistics.get("A")?.faces).toBe(34);
  expect(next.options).toMatchObject({ active: "A", isolated: false, hidden: new Set(["C"]) });
});

it.each([
  { names: new Map([["B", "B"]]) },
  { groups: new Set(["A"]) },
  { ambiguous: new Set(["A"]) },
  { ancestors: new Map([["A", ["C"]]]) },
])("forgets a removed, non-selectable or hidden part on a new frame %j", (changes) => {
  const next = arrive(isolated, { ...frame, revision: 2, ...changes }, defaults);
  expect(next.options).toMatchObject({ active: undefined, isolated: false });
});

it.each([{ modelId: "other" }, { history: true, revision: 0 }])(
  "starts a distinct view %j without the old selection",
  (target) => {
    const next = arrive(isolated, { ...frame, ...target }, defaults);
    expect(next.options).toMatchObject({ active: undefined, isolated: false, hidden: new Set() });
  },
);

it("returns to live visibility even if the same part was hidden only in history", () => {
  const history = { ...isolated, frame: { ...frame, history: true } };
  const next = arrive(history, frame, { ...defaults, hidden: new Set(["B"]), wire: true });
  expect(next.options).toEqual({
    active: undefined,
    isolated: false,
    wire: true,
    grid: false,
    hidden: new Set(["B"]),
  });
});

it("does not hide a new mesh that reuses an old group name", () => {
  const old = arrive(undefined, frame, { ...defaults, hidden: new Set(["case", "B"]) });
  const next = arrive(old, { ...frame, revision: 2, groups: new Set(), ancestors: new Map() }, defaults);
  expect(next.options.hidden).toEqual(new Set(["B"]));
});

it("never transfers a hidden duplicate group suffix to a different branch", () => {
  const groups = new Set(["case", "case (2)"]);
  const duplicate = {
    ...frame,
    groups,
    ambiguous: groups,
    names: new Map(frame.names).set("case (2)", "case"),
  };
  const old = arrive(undefined, duplicate, { ...defaults, hidden: new Set(["case (2)"]) });
  const reordered = { ...duplicate, revision: 2, ancestors: new Map([["A", ["case (2)"]]]) };
  const next = arrive(old, reordered, defaults);
  expect(isHidden(next.frame, next.options, "A")).toBe(false);
});

it("keeps the committed frame if a parsed update is superseded and its successor fails", () => {
  const second = { ...frame, revision: 2, statistics: new Map([["A", { name: "A", faces: 34 }]]) };
  const queued = { request: second, frame: second, saved: defaults };
  const third = { ...frame, revision: 3 };
  // r2 never reached the renderer; the failed r3 has no new candidate.
  const visible = forRequest(isolated, third, queued);
  expect(visible).toBe(isolated);
});

it("ignores an earlier attempt at the same revision after a retry", () => {
  const attempted = { ...frame, revision: 2 };
  const queued = { request: attempted, frame: attempted, saved: defaults };
  expect(forRequest(selected, { ...attempted }, queued)).toBe(selected);
});

it("advances the inspector together with the current parsed replacement", () => {
  const next = { ...frame, revision: 2 };
  const visible = forRequest(isolated, next, { request: next, frame: next, saved: defaults });
  expect(visible?.frame).toBe(next);
});
