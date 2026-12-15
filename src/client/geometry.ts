import {
  Box3,
  type Group,
  LoadingManager,
  type Material,
  Mesh,
  type Object3D,
  type OrthographicCamera,
  Sphere,
  Texture,
  Vector3,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export function release(group: Group) {
  const materials = new Set<Material>();
  group.traverse((node) => {
    if (node instanceof Mesh) {
      node.geometry.dispose();
      const owned: Material | Material[] = node.material;
      for (const material of Array.isArray(owned) ? owned : [owned]) materials.add(material);
    }
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
    material.dispose();
  }
}

export async function parseScene(bytes: Uint8Array) {
  const manager = new LoadingManager();
  manager.setURLModifier(() => {
    throw new DOMException("External assets are disabled", "SecurityError");
  });
  const glb = bytes.slice().buffer;
  if (new DataView(glb).getUint32(0, true) !== 0x46546c67) throw new TypeError("GLB");
  const { scene } = await new GLTFLoader(manager).parseAsync(glb, "");
  const bounds = new Box3().setFromObject(scene, true).getBoundingSphere(new Sphere());
  if (!Number.isFinite(bounds.radius) || bounds.radius <= 0) {
    release(scene);
    throw new RangeError("GLB bounds");
  }
  const parts = new Map<string, Object3D>();
  // GLTFLoader sanitizes Object3D.name; userData retains the original node name.
  scene.traverse((node) => {
    const { name }: Record<string, unknown> = node.userData;
    if (typeof name === "string") parts.set(name, node);
  });
  return { scene, bounds, parts };
}

export type Model = Awaited<ReturnType<typeof parseScene>>;
export type Display = {
  readonly hidden: ReadonlySet<string>;
  readonly grid: boolean;
  readonly wire: boolean;
};
export function display(model: Model, options: Display) {
  for (const [name, node] of model.parts) node.visible = !options.hidden.has(name);
  model.scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const owned: Material | Material[] = node.material;
    for (const material of Array.isArray(owned) ? owned : [owned])
      if ("wireframe" in material) material.wireframe = options.wire;
  });
}
export function partBounds(model: Model, name: string) {
  const part = model.parts.get(name);
  if (part) return new Box3().setFromObject(part, true).getBoundingSphere(new Sphere());
  return undefined;
}

// Use the shorter viewport dimension so an orbit can't clip an elongated part.
export function frustum(camera: OrthographicCamera, radius: number, aspect: number) {
  const span = radius * 1.13;
  camera.right = span * Math.max(1, aspect);
  camera.left = -camera.right;
  camera.top = span * Math.max(1, 1 / aspect);
  camera.bottom = -camera.top;
  camera.updateProjectionMatrix();
}

export function fitModel(camera: OrthographicCamera, bounds: Sphere) {
  const offset = new Vector3(1, 0.78, 1.45).setLength(bounds.radius * 4);
  camera.position.copy(bounds.center).add(offset);
  camera.lookAt(bounds.center);
  camera.zoom = 1;
  camera.near = bounds.radius * 0.001;
  camera.far = bounds.radius * 12;
  camera.updateProjectionMatrix();
}
