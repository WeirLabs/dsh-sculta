import { expect, it } from "vitest";
import { type Change, run } from "../src/engine/index.js";
import { findModel, snapshot } from "../src/models.js";
import { projection } from "../src/projection.js";

function step(revision: number, change: Change, empty = false) {
  const callId = `old-${revision}`;
  return [
    { type: "tool/call", data: { name: `sculta_${change.kind}`, callId, arguments: JSON.stringify(change) } },
    {
      type: "tool/result",
      data: {
        message: { toolCallId: callId },
        meta: { sculta: { revision, change, version: "0.4.7", empty } },
      },
    },
  ];
}
const log = [
  ...step(1, { kind: "tx", action: "checkpoint", tag: "initial" }, true),
  ...step(2, { kind: "eval", code: "base=box(4,2,1)", unit: "mm" }),
  { type: "tool/call", data: { name: "sculta_eval", callId: "bad", arguments: "{}" } },
  { type: "tool/result", data: { message: { toolCallId: "bad", isError: true } } },
  ...step(3, { kind: "eval", code: "cap=box(1,1,1,z0=2)" }),
];
const fork = log.reduce(projection.apply, projection.init());
const undone = step(4, { kind: "tx", action: "undo" }).reduce(projection.apply, fork);
const reset = step(5, { kind: "tx", action: "reset" }, true).reduce(projection.apply, undone);
it.each([
  [fork, 3, 2],
  [undone, 4, 1],
] as const)("replays v0.1.2 geometry and units from a committed prefix", async (state, revision, parts) => {
  expect(state.models).toHaveLength(1);
  const model = findModel(state.models, "default");
  const result = await run(
    import.meta.resolve("sculta-3d"),
    { history: snapshot(model, revision).history, command: { kind: "inspect", action: "scene" } },
    new AbortController().signal,
  );
  expect(model.view).toMatchObject({ revision, version: "0.4.7", empty: false });
  expect(result.summary).toContain(`parts=${parts} unit=mm`);
  expect(result.summary).toContain("size=[4.00,2.00,1.00]");
});
it("releases the old engine after reset without modifying the fork", () => {
  const model = findModel(reset.models, "default");
  expect(model.view).toMatchObject({ revision: 5, version: null, empty: true });
  expect(snapshot(model, 5).history).toHaveLength(0);
  expect(snapshot(findModel(fork.models, "default"), 3).history).toHaveLength(3);
});
