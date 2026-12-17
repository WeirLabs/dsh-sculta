import { type Material, type Mesh, type OrthographicCamera, Raycaster, Vector2 } from "three";

type Bounds = Pick<DOMRect, "left" | "top" | "width" | "height">;
export function coordinates(rect: Bounds, point: Pick<PointerEvent, "clientX" | "clientY">) {
  const x = (point.clientX - rect.left) / rect.width;
  const y = (point.clientY - rect.top) / rect.height;
  if (x >= 0 && x <= 1 && y >= 0 && y <= 1) return new Vector2(x * 2 - 1, 1 - y * 2);
  return undefined;
}

export function pick(owners: ReadonlyMap<Mesh, string>, camera: OrthographicCamera, point: Vector2) {
  camera.updateMatrixWorld();
  const ray = new Raycaster();
  ray.setFromCamera(point, camera);
  // setFromCamera starts at camera depth zero. Focus can put visible occluders behind that plane.
  ray.ray.origin.addScaledVector(ray.ray.direction, camera.near);
  ray.far = camera.far - camera.near;
  const visible: Mesh[] = [];
  for (const mesh of owners.keys()) {
    if (!mesh.visible || !mesh.layers.test(camera.layers)) continue;
    let parent = mesh.parent;
    while (parent?.visible) parent = parent.parent;
    if (!parent) visible.push(mesh);
  }
  for (const hit of ray.intersectObjects<Mesh>(visible, false)) {
    const material: Material | Material[] = hit.object.material;
    const surface = Array.isArray(material) ? material[hit.face?.materialIndex ?? 0] : material;
    if (surface?.visible && (!surface.transparent || surface.opacity > 0)) return owners.get(hit.object);
  }
  return undefined;
}
