import { loadSculta } from "sculta-3d";
import { Mesh } from "three";
import { expect, it } from "vitest";
import { display, parseScene, partBounds, release } from "../src/client/geometry.js";
import { loadScene, type Result } from "../src/client/remote.js";
import { defaults, retainParts, selected, toggle } from "../src/client/selection.js";
import type { PreviewPayload } from "../src/preview.js";

const a = {
  modelId: "a",
  name: "Desk",
  revision: 6,
  empty: false,
  version: "0.4.7",
  busy: false,
  error: null,
  parts: ["base"],
};
const b = { ...a, modelId: "b", name: "Car" };
const history = { revision: 2, version: "0.4.6", empty: false, action: "eval" };

it("keeps the chosen model when the other model moves ahead", () => {
  const models = [{ ...a, revision: 7 }, b];
  const next = selected(models, { id: "b", index: 1 });
  expect(next.model).toBe(b);
});
it("pins the inspected revision while the live model advances", () => {
  const next = selected([a, b], { id: "a", index: 0, history });
  expect(next.view).toBe(history);
  expect(next.model?.revision).toBe(6);
});
it("returns to the latest revision when history is dismissed", () => {
  const next = selected([a, b], { id: "a", index: 0 });
  expect(next.view).toBe(a);
});
it("selects the surviving neighbor without inheriting deleted history", () => {
  const next = selected([a], { id: "b", index: 1, history });
  expect(next.view).toBe(a);
  expect(next.index).toBe(0);
});
it("clears the viewport after the last model disappears", () => {
  const next = selected([], { id: "a", index: 0, history });
  expect(next.view).toBeUndefined();
});
it.each([
  { id: "b", index: 1 },
  { id: "a", index: 0, history },
])("keeps a delayed action error off a different selection $id", async (selection) => {
  const pending = Promise.resolve({ modelId: a.modelId, revision: a.revision, error: "conflict" });
  const current = selected([a, b], selection, await pending);
  expect(current.feedback).toBeUndefined();
});
it("keeps a delayed action failure available on its original historical revision", async () => {
  const pending = Promise.resolve({ modelId: a.modelId, revision: history.revision, error: "conflict" });
  const current = selected([a, b], { id: "a", index: 0, history }, await pending);
  expect(current.feedback?.error).toBe("conflict");
});
it("discards hidden names removed by an edit and shows new parts", () => {
  const next = retainParts(toggle(toggle(defaults, "base"), "old"), ["base", "new"]);
  expect([...next.hidden]).toEqual(["base"]);
});
const engine = await loadSculta();
function assembly() {
  const session = engine.createSession();
  try {
    session.eval("base = box(4,2,1)");
    session.eval("pin = box(1,1,1,z0=5)");
    return session.exportSceneBytes("glb");
  } finally {
    session.free();
  }
}
it("focuses the transformed instance instead of its source geometry", async () => {
  const model = await parseScene(assembly());
  try {
    const bounds = partBounds(model, "pin");
    expect(bounds?.center.toArray()).toEqual([0, 5.5, 0]);
    expect(bounds?.radius).toBeCloseTo(Math.sqrt(3) / 2);
  } finally {
    release(model.scene);
  }
});
it("hides just one instance and keeps material changes inside its model", async () => {
  const one = await parseScene(assembly());
  const two = await parseScene(assembly());
  try {
    display(one, { ...toggle(defaults, "pin"), wire: true });
    expect(one.parts.get("pin")?.visible).toBe(false);
    expect(one.parts.get("base")?.visible).toBe(true);
    for (const [model, wireframe] of [
      [one, true],
      [two, false],
    ] as const) {
      const node = model.parts.get("base");
      expect(node instanceof Mesh && node.material.wireframe).toBe(wireframe);
    }
  } finally {
    release(one.scene);
    release(two.scene);
  }
});
it("restores every shared mesh instance after all are hidden", async () => {
  const model = await parseScene(assembly());
  try {
    display(model, toggle(toggle(defaults, "base"), "pin"));
    display(model, defaults);
    expect([...model.parts.values()].map((part) => part.visible)).toEqual([true, true]);
  } finally {
    release(model.scene);
  }
});
it.each(["success", "failure"] as const)(
  "drops a late %s after another model loads at equal revision",
  async (outcome) => {
    const response: Result<PreviewPayload> =
      outcome === "success"
        ? { ok: true, value: { glb: assembly() } }
        : { ok: false, error: new RangeError("old") };
    const previous = new AbortController();
    const nextRequest = loadScene(
      Promise.resolve({ ok: true, value: { glb: assembly() } }),
      new AbortController().signal,
    );
    const old = loadScene(
      nextRequest.then(() => response),
      previous.signal,
    );
    previous.abort();
    const next = await nextRequest;
    try {
      await expect(old).resolves.toBeUndefined();
      expect(next?.parts.has("pin")).toBe(true);
    } finally {
      if (next) release(next.scene);
    }
  },
);
