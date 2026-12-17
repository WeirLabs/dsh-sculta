import { loadSculta } from "sculta-3d";
import { Mesh } from "three";
import { expect, it } from "vitest";
import { display, parseScene, release } from "../src/client/geometry.js";

const engine = await loadSculta();
async function assembly() {
  const session = engine.createSession();
  try {
    session.setUnit("mm");
    session.eval("base = box(4,2,1)");
    session.eval('inst(base, at=[(10,0,0),(20,0,0)], group="case/sub", name="pin")');
    return parseScene(session.exportSceneBytes("glb"));
  } finally {
    session.free();
  }
}

it("indexes real Sculta instances by node even when they share geometry", async ({ onTestFinished }) => {
  const model = await assembly();
  onTestFinished(() => release(model.scene));
  expect(new Set([...model.owners.keys()].map((mesh) => mesh.geometry)).size).toBe(1);
  expect([...model.owners.values()]).toEqual(["base", "pin_0", "pin_1"]);
  expect(model.ancestors.get("pin_1")).toEqual(["case", "sub"]);
  expect([...model.groups]).toEqual(["case", "sub"]);
  expect(model.unit).toBe("mm");
});

it("retains both group levels but filters siblings during isolation", async ({ onTestFinished }) => {
  const model = await assembly();
  onTestFinished(() => release(model.scene));
  display(model, { hidden: new Set(), grid: true, wire: false, active: "pin_1", isolated: true });
  expect([...model.parts].filter(([, part]) => part.visible).map(([key]) => key)).toEqual([
    "case",
    "sub",
    "pin_1",
  ]);
});

// Two primitives per mesh, two nodes sharing the same mesh. Use a real binary GLB
// to cover GLTFLoader's internal primitive groups, cloning and name sanitization.
function sample(names: readonly string[], unit: string) {
  const vertices = new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]);
  const byteLength = vertices.byteLength;
  const json = JSON.stringify({
    asset: { version: "2.0", extras: { sculta_unit: unit } },
    scenes: [{ nodes: names.map((_, i) => i) }],
    nodes: names.map((name, i) => ({ name, mesh: 0, translation: [3 * i, 0, 0] })),
    meshes: [{ primitives: [0, 1].map((material) => ({ attributes: { POSITION: 0 }, material })) }],
    materials: [{ name: "a" }, { name: "b" }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-1, -1, 0], max: [1, 1, 0] },
    ],
    bufferViews: [{ buffer: 0, byteLength }],
    buffers: [{ byteLength }],
  });
  const text = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4));
  const bytes = new Uint8Array(28 + text.length + byteLength);
  new Uint32Array(bytes.buffer, 0, 5).set([0x46546c67, 2, bytes.length, text.length, 0x4e4f534a]);
  bytes.set(text, 20);
  new Uint32Array(bytes.buffer, 20 + text.length, 2).set([byteLength, 0x004e4942]);
  bytes.set(new Uint8Array(vertices.buffer), 28 + text.length);
  return bytes;
}

it("maps both material primitives to each original name despite sanitized collisions", async ({
  onTestFinished,
}) => {
  const model = await parseScene(sample(["a.b", "ab"], "ft"));
  onTestFinished(() => release(model.scene));
  expect([...model.owners.values()]).toEqual(["a.b", "a.b", "ab", "ab"]);
  expect([...model.owners.keys()].every((mesh) => mesh instanceof Mesh)).toBe(true);
  expect(model.groups.size).toBe(0);
  expect(model.ambiguous.size).toBe(0);
  expect(model.unit).toBe("ft");
});

it("reserves literal suffixes and flags every duplicate without guessing unknown units", async ({
  onTestFinished,
}) => {
  const model = await parseScene(sample(["a", "a", "a (2)"], "yd"));
  onTestFinished(() => release(model.scene));
  expect([...model.parts.keys()]).toEqual(["a", "a (3)", "a (2)"]);
  expect([...model.ambiguous]).toEqual(["a", "a (3)"]);
  expect(model.names.get("a (3)")).toBe("a");
  expect(model.unit).toBeUndefined();
});
