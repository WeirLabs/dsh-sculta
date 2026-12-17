import { loadSculta } from "sculta-3d";
import { Mesh, type Scene } from "three";
import { expect, it, vi } from "vitest";
import { parseScene } from "../src/client/geometry.js";
import { defaults } from "../src/client/selection.js";
import { viewport } from "../src/client/viewport.js";

// Only the GPU boundary is substituted; inspect what Three would draw, including
// the synchronous draws from OrbitControls when a scene is framed.
const frames: string[][] = [];
vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  WebGLRenderer: class {
    render(scene: Scene) {
      const parts: string[] = [];
      scene.traverseVisible((node) => {
        if (!(node instanceof Mesh) || !node.name) return;
        parts.push(`${node.name}:${node.material.wireframe ? "wire" : "solid"}`);
      });
      frames.push(parts);
    }
    getContext() {
      return { isContextLost: () => true };
    }
    clear() {}
    dispose() {}
  },
}));

it("draws the first replacement frame with the saved visibility and wireframe already applied", async ({
  onTestFinished,
}) => {
  const session = (await loadSculta()).createSession();
  onTestFinished(() => session.free());
  session.eval("base=box(1,2,3)\ncover=box(1,1,1,z0=4)");
  const initial = await parseScene(session.exportSceneBytes("glb"));
  session.eval("base=box(3,2,1)");
  const replacement = await parseScene(session.exportSceneBytes("glb"));
  class Canvas extends EventTarget {
    readonly style = {};
    readonly ownerDocument = new EventTarget();
    getRootNode() {
      return this.ownerDocument;
    }
  }
  vi.stubGlobal("document", { createElement: () => new Canvas() });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const view = viewport(document.createElement("canvas"), () => undefined);
  try {
    view.show(initial, undefined, defaults);
    const options = { ...defaults, hidden: new Set(["cover"]), wire: true, active: "base" };
    view.update(options);
    frames.length = 0;
    view.show(replacement, view.snapshot(), options);
    expect(frames[0]).toEqual(["base:wire"]);
  } finally {
    view.dispose();
  }
});
