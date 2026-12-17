import {
  DirectionalLight,
  GridHelper,
  HemisphereLight,
  OrthographicCamera,
  Scene,
  type Sphere,
  type Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { type Display, display, fitModel, frustum, type Model, partBounds, release } from "./geometry.js";
import { type Events, gestures } from "./gestures.js";
import { highlights } from "./highlight.js";
import { pick } from "./picking.js";

export function onContextLost(target: EventTarget, lost: () => void) {
  target.addEventListener("webglcontextlost", lost, { once: true });
  return () => target.removeEventListener("webglcontextlost", lost);
}
export type Pose = {
  readonly radius: number;
  readonly position: Vector3;
  readonly target: Vector3;
  readonly zoom: number;
};
export function viewport(canvas: HTMLCanvasElement, lost: () => void, events?: Events) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new Scene();
  const camera = new OrthographicCamera();
  const controls = new OrbitControls(camera, canvas);
  controls.minZoom = 0.01;
  controls.maxZoom = 100;
  const key = new DirectionalLight(0xfff3e6, 1.95);
  key.position.set(4, 8, 6);
  const rim = new DirectionalLight(0xb9d8ff, 1.65);
  rim.position.set(-3, 2, -5);
  const grid = new GridHelper(4, 20, 0x7186a1, 0x8995a6);
  grid.visible = false;
  grid.material.transparent = true;
  grid.material.opacity = 0.45;
  scene.add(grid, key, rim, new HemisphereLight(0xc2d5fa, 0x687894, 1.1));
  let model: Model | undefined;
  let marks: ReturnType<typeof highlights> | undefined;
  let displayState: Display | undefined;
  let hovered: string | undefined;
  let radius = 1;
  let aspect = 1;
  const draw = () => renderer.render(scene, camera);
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    aspect = w / h;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    frustum(camera, radius, aspect);
    draw();
  };
  const frame = (bounds: Sphere, pose?: Pose) => {
    radius = pose?.radius ?? bounds.radius;
    fitModel(camera, bounds);
    controls.target.copy(pose?.target ?? bounds.center);
    if (pose) {
      camera.position.copy(pose.position);
      camera.zoom = pose.zoom;
    }
    // Orthographic clipping is independent of zoom. Include surrounding geometry on focus.
    const depth = (model?.bounds.radius ?? radius) * 4 + camera.position.distanceTo(controls.target);
    camera.near = -depth;
    camera.far = depth;
    frustum(camera, radius, aspect);
    controls.update();
    draw();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  const input =
    events &&
    gestures(canvas, (point) => model && pick(model.owners, camera, point), {
      pick: events.pick,
      hover(name) {
        hovered = name;
        if (marks) {
          marks.update(displayState?.active, name, displayState?.wire ?? false);
          draw();
        }
        events.hover(name);
      },
    });
  const navigate = () => {
    input?.reset();
    draw();
  };
  controls.addEventListener("change", navigate);
  const clear = () => {
    marks?.dispose();
    marks = undefined;
    displayState = undefined;
    input?.reset();
    if (model) {
      scene.remove(model.scene);
      release(model.scene);
      model = undefined;
    }
    grid.visible = false;
    renderer.clear();
  };
  const unsubscribe = onContextLost(canvas, () => {
    clear();
    input?.dispose();
    lost();
  });
  const applyDisplay = (next: Model, options: Display) => {
    display(next, options);
    displayState = options;
    if (
      hovered &&
      (!next.parts.get(hovered)?.visible ||
        next.ancestors.get(hovered)?.some((key) => !next.parts.get(key)?.visible))
    )
      input?.clearHover();
    marks?.update(options.active, hovered, options.wire);
    grid.visible = options.grid;
  };
  return {
    clear,
    reset() {
      input?.reset();
      if (model) frame(model.bounds);
    },
    focus(name: string) {
      input?.reset();
      const bounds = model && partBounds(model, name);
      if (bounds) frame(bounds);
    },
    snapshot() {
      if (model)
        return {
          radius,
          position: camera.position.clone(),
          target: controls.target.clone(),
          zoom: camera.zoom,
        };
      return undefined;
    },
    zoom(factor: number) {
      camera.zoom = Math.max(controls.minZoom, Math.min(controls.maxZoom, camera.zoom * factor));
      camera.updateProjectionMatrix();
      navigate();
    },
    show(next: Model, pose: Pose | undefined, options: Display) {
      clear();
      model = next;
      marks = highlights(next.owners);
      scene.add(model.scene);
      grid.scale.setScalar(model.bounds.radius);
      grid.position.copy(model.bounds.center);
      grid.position.y = 0;
      // controls.update() can draw synchronously, so prepare all layers first.
      applyDisplay(next, options);
      frame(model.bounds, pose);
    },
    update(options: Display) {
      if (!model) return;
      applyDisplay(model, options);
      draw();
    },
    dispose() {
      observer.disconnect();
      unsubscribe();
      clear();
      input?.dispose();
      controls.removeEventListener("change", navigate);
      controls.dispose();
      grid.dispose();
      renderer.dispose();
      if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
    },
  };
}
