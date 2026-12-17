import {
  Box3,
  type BufferGeometry,
  type Group,
  LoadingManager,
  type Material,
  Mesh,
  type OrthographicCamera,
  Sphere,
  Texture,
  Vector3,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { ownership } from "./ownership.js";

export function release(group: Group) {
  const materials = new Set<Material>();
  const geometries = new Set<BufferGeometry>();
  group.traverse((node) => {
    if (node instanceof Mesh) {
      geometries.add(node.geometry);
      const owned: Material | Material[] = node.material;
      for (const material of Array.isArray(owned) ? owned : [owned]) materials.add(material);
    }
  });
  for (const geometry of geometries) geometry.dispose();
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
  const gltf = await new GLTFLoader(manager).parseAsync(glb, "");
  const { scene } = gltf;
  const bounds = new Box3().setFromObject(scene, true).getBoundingSphere(new Sphere());
  if (!Number.isFinite(bounds.radius) || bounds.radius <= 0) {
    release(scene);
    throw new RangeError("GLB bounds");
  }
  return { scene, bounds, ...ownership(gltf) };
}

export type Model = Awaited<ReturnType<typeof parseScene>>;
export type Display = {
  readonly hidden: ReadonlySet<string>;
  readonly grid: boolean;
  readonly wire: boolean;
  readonly active?: string | undefined;
  readonly isolated?: boolean;
};
export function display(model: Model, options: Display) {
  const active = options.isolated ? options.active : undefined;
  const path = active && model.ancestors.get(active);
  for (const [name, node] of model.parts) {
    node.visible = !options.hidden.has(name) && (!path || active === name || path.includes(name));
  }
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
