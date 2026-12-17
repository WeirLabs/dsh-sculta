import { loadSculta } from "sculta-3d";
import { Box3, Mesh, OrthographicCamera, Vector3 } from "three";
import { expect, it } from "vitest";
import { fitModel, frustum, parseScene, release } from "../src/client/geometry.js";
import { loadScene, type Result } from "../src/client/remote.js";
import { choices } from "../src/client/settings.js";
import { onContextLost } from "../src/client/viewport.js";
import type { PreviewPayload } from "../src/preview.js";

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

it("preserves the relative positions of parts sharing a mesh when loading a Sculta assembly", async () => {
  const bytes = assembly();
  const model = await parseScene(bytes);
  const bounds = new Box3().setFromObject(model.scene, true);
  expect(bounds.min.toArray()).toEqual([-2, -0.5, -1]);
  expect(bounds.max.toArray()).toEqual([2, 6, 1]);
  release(model.scene);
});

it.each([0.25, 1, 3])("frames the complete assembly when resetting at aspect ratio %s", async (aspect) => {
  const { scene, bounds } = await parseScene(assembly());
  const camera = new OrthographicCamera();
  camera.zoom = 25;
  fitModel(camera, bounds);
  frustum(camera, bounds.radius, aspect);
  camera.updateMatrixWorld();
  scene.traverse((node) => {
    if (node instanceof Mesh) {
      const vertices = node.geometry.getAttribute("position");
      for (let i = 0; i < vertices.count; i++) {
        const point = new Vector3()
          .fromBufferAttribute(vertices, i)
          .applyMatrix4(node.matrixWorld)
          .project(camera);
        for (const n of point.toArray()) expect(Math.abs(n)).toBeLessThan(1);
      }
    }
  });
  release(scene);
});

it("drops a delayed remote result after a newer revision supersedes it", async () => {
  const pending = Promise.resolve<Result<PreviewPayload>>({ ok: true, value: { glb: assembly() } });
  const controller = new AbortController();
  const request = loadScene(pending, controller.signal);
  controller.abort();
  await expect(request).resolves.toBeUndefined();
});

it("rejects malformed bytes rather than publishing a replacement scene", async () => {
  const request = Promise.resolve({ ok: true, value: { glb: new Uint8Array(16) } } as const);
  const next = loadScene(request, new AbortController().signal);
  await expect(next).rejects.toThrow(TypeError);
});

const status = {
  current: "0.4.8",
  baseline: "0.4.7",
  installed: ["0.4.9", "0.4.8", "0.4.7", "0.4.6"],
  inUse: ["0.4.6"],
  available: ["0.4.10", "0.4.9", "0.4.8", "0.4.7", "0.4.6"],
};
it.each([
  ["0.4.10", ["install", "update"]],
  ["0.4.9", ["switch", "remove"]],
  ["0.4.8", []],
  ["0.4.7", ["switch"]],
  ["0.4.6", ["switch"]],
] as const)("offers only permitted settings actions for version %s", (version, expected) => {
  const actions = choices(status, version);
  expect(actions).toEqual(expected);
});

it("delivers GPU loss only to the current preview instance", () => {
  const canvas = new EventTarget();
  const events: string[] = [];
  const detach = onContextLost(canvas, () => events.push("old"));
  detach();
  onContextLost(canvas, () => events.push("active"));
  canvas.dispatchEvent(new Event("webglcontextlost"));
  expect(events).toEqual(["active"]);
});
