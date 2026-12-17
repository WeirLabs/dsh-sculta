import { expect, it } from "vitest";
import en from "../locale/en.json";
import zh from "../locale/zh.json";
import { analyze, type Review } from "../src/client/blend.js";
import { capabilities } from "../src/client/blender.js";
import { type Action, blendReview } from "../src/workspace-api.js";

const target = { modelId: "default", revision: 0, path: "old.blend", format: "blend" } as const;
const ticket = "1052a504-d39e-440d-82bc-1c531175e985";
const base = { id: "a".repeat(24), name: "pin", state: "base", operations: [] };
const loss = { ...base, state: "needsBake", loss: { step: 1, line: 1, op: "inset", reason: "unsupported" } };
const analysis = { schemaVersion: 1, fingerprint: "b".repeat(64), unit: "mm", engineVersion: "0.4.7" };
function reply(parts: readonly (typeof base | typeof loss)[], approved = true) {
  return blendReview.parse({
    analysis: { ...analysis, parts },
    blenderVersion: "4.5.18",
    ticket: approved ? ticket : undefined,
  });
}
const signal = new AbortController().signal;
const mixed = reply([base, { ...loss, id: "c".repeat(24) }]);
const ids = mixed.analysis.parts.slice(1).map((p) => p.id);
const review: Review = async () => ({ ok: true, value: mixed });

it("publishes the original selection just once after explicit confirmation", async () => {
  const actions: Action[] = [];
  const plan = await analyze({ ...target, allowBake: ids }, review, signal);
  expect(actions).toEqual([]);
  plan?.confirm?.((a) => actions.push(a));
  plan?.confirm?.((a) => actions.push(a));
  expect(actions).toEqual([{ ...target, action: "export", allowBake: ids, ticket }]);
});
it("uses the first review for a lossless single part without bake permissions", async () => {
  const actions: Action[] = [];
  const plan = await analyze(
    { ...target, part: "pin" },
    async () => ({ ok: true, value: reply([base]) }),
    signal,
  );
  plan?.confirm?.((a) => actions.push(a));
  expect(actions).toEqual([{ ...target, part: "pin", action: "export", ticket }]);
});
it("requires a fresh choice for additional geometry losses even if a ticket arrived", async () => {
  const changed = reply([loss, { ...loss, id: "c".repeat(24) }]);
  const plan = await analyze(
    { ...target, allowBake: ids },
    async () => ({ ok: true, value: changed }),
    signal,
  );
  expect(plan?.losses).toEqual([base.id, ...ids]);
  expect(plan?.confirm).toBeUndefined();
});
it("does not authorize losses by default", async () => {
  const plan = await analyze(target, review, signal);
  expect(plan?.losses).toEqual(ids);
  expect(plan?.confirm).toBeUndefined();
});
it("does not export without a ticket even with a complete selection", async () => {
  const value = reply([base, { ...loss, id: "c".repeat(24) }], false);
  const plan = await analyze({ ...target, allowBake: ids }, async () => ({ ok: true, value }), signal);
  expect(plan?.confirm).toBeUndefined();
});
it("ignores delayed approval after changing targets", async () => {
  const controller = new AbortController();
  const pending = analyze({ ...target, allowBake: ids }, review, controller.signal);
  controller.abort();
  await expect(pending).resolves.toBeUndefined();
});
it("revokes an existing confirmation when the form closes", async () => {
  const controller = new AbortController();
  const plan = await analyze({ ...target, allowBake: ids }, review, controller.signal);
  const actions: Action[] = [];
  controller.abort();
  plan?.confirm?.((a) => actions.push(a));
  expect(actions).toEqual([]);
});
it.each([
  [{ ready: true }, { fbx: true, blend: false }],
  [
    { ready: true, blend: true },
    { fbx: false, blend: true },
  ],
  [
    { ready: true, fbx: true, blend: true },
    { fbx: true, blend: true },
  ],
  [
    { ready: false, fbx: true, blend: true },
    { fbx: false, blend: false },
  ],
] as const)("shows verified Blender capabilities for %o", (status, expected) => {
  expect(capabilities({ ...status, error: null, version: "4.5.18" })).toEqual(expected);
});
it("has matching locale keys for both client languages", () => {
  expect(Object.keys(zh.ui).sort()).toEqual(Object.keys(en.ui).sort());
});
