import { Box3, BoxGeometry, Group, LineSegments, Mesh, MeshBasicMaterial } from "three";
import { expect, it, vi } from "vitest";
import { highlights } from "../src/client/highlight.js";

function fixture() {
  const a = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ color: 0xabcdef }));
  const b = a.clone();
  a.position.set(3, 1, -4);
  new Group().add(a, b).updateMatrixWorld();
  const marks = highlights(
    new Map([
      [a, "A"],
      [b, "B"],
    ]),
  );
  return { a, b, marks };
}

it("adds a depth-tested outline only to the selected instance, preserving shared material and focus bounds", () => {
  const { a, b, marks } = fixture();
  const bounds = new Box3().setFromObject(a, true);
  marks.update("A", "A", false);
  expect(a.children).toHaveLength(2);
  expect(a.children.some((node) => node instanceof LineSegments && node.material.depthTest)).toBe(true);
  expect(b.children).toHaveLength(0);
  expect(a.material).toBe(b.material);
  expect(b.material.color.getHex()).toBe(0xabcdef);
  expect(new Box3().setFromObject(a, true)).toEqual(bounds);
  marks.dispose();
});

it("provides lighter hover feedback while preserving a different selection", () => {
  const { a, b, marks } = fixture();
  marks.update("A", "B", false);
  const [selected] = a.children;
  const [hover] = b.children;
  expect(b.children).toHaveLength(1);
  expect(
    selected instanceof Mesh &&
      hover instanceof Mesh &&
      hover.material.depthTest &&
      hover.material.opacity < selected.material.opacity,
  ).toBe(true);
  marks.dispose();
});

it("restores translucent tint when switching from wireframe to solid", () => {
  const { a, marks } = fixture();
  marks.update("A", undefined, true);
  marks.update("A", undefined, false);
  const [surface] = a.children;
  expect(surface instanceof Mesh && !surface.material.wireframe && surface.material.opacity < 1).toBe(true);
  marks.dispose();
});

it("releases only local marker resources on selection changes and disposal", () => {
  const { a, b, marks } = fixture();
  const source = vi.fn();
  a.geometry.addEventListener("dispose", source);
  a.material.addEventListener("dispose", source);
  marks.update("A", undefined, false);
  const released = vi.fn();
  for (const child of a.children) {
    if (child instanceof Mesh || child instanceof LineSegments)
      child.material.addEventListener("dispose", released);
    if (child instanceof LineSegments) child.geometry.addEventListener("dispose", released);
  }
  marks.update("B", undefined, true);
  marks.dispose();
  expect(released).toHaveBeenCalledTimes(3);
  expect(source).not.toHaveBeenCalled();
  expect([...a.children, ...b.children]).toHaveLength(0);
});
